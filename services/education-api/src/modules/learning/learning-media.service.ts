import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma.service';
import { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { LearningScopeService } from './learning-scope.service';
import { LearningMediaStorage } from './learning-media.storage';
import { MAX_LEARNING_MEDIA_BYTES } from './learning-media.constants';
import { courseMediaKey, newMediaId, type MediaCategory } from './learning-media.keys';
import { matchesDeclaredFormat, SIGNATURE_BYTES } from './learning-media.signature';
import { ProgressionService } from './progression.service';

/** An upload URL lives 5 minutes; a pending asset with no object after this long can never complete. */
const PENDING_UPLOAD_GRACE_MS = 10 * 60 * 1000;

const accepted = new Map<string, { mime: string; category: MediaCategory }>([
  ['.mp4', { mime: 'video/mp4', category: 'videos' }], ['.webm', { mime: 'video/webm', category: 'videos' }], ['.mov', { mime: 'video/quicktime', category: 'videos' }],
  ['.pdf', { mime: 'application/pdf', category: 'documents' }],
  ['.docx', { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', category: 'documents' }],
  ['.pptx', { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', category: 'documents' }],
  ['.png', { mime: 'image/png', category: 'images' }], ['.jpg', { mime: 'image/jpeg', category: 'images' }], ['.jpeg', { mime: 'image/jpeg', category: 'images' }], ['.webp', { mime: 'image/webp', category: 'images' }],
  ['.mp3', { mime: 'audio/mpeg', category: 'audio' }],
]);

export type CreateLearningMediaUpload = { filename: string; contentType: string; sizeBytes: number };

@Injectable()
export class LearningMediaService {
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService, private readonly storage: LearningMediaStorage, private readonly progression?: ProgressionService) {}

  /** Authors are System Administrators (global courses) or holders of `learning.course.author` (their own school's courses). */
  private assertAuthor(user: AuthenticatedUser): { admin: boolean; orgs: string[] } {
    const admin = user.status === 'active' && this.scope.isSystemAdministrator(user);
    const orgs = this.scope.authoringOrganizationIds(user);
    if (!admin && !orgs.length) throw new NotFoundException('Learning media was not found.');
    return { admin, orgs };
  }

  private async authorAsset(user: AuthenticatedUser, mediaId: string, states: string[] = ['ready']) {
    const author = this.assertAuthor(user);
    const rows = await this.prisma.$queryRaw<Array<{ id: string; course_id: string; organization_id: string | null; object_key: string; original_filename: string; mime_type: string; size_bytes: number; status: string; created_at: Date; archived_at: Date | null }>>`
      SELECT m.id,m.course_id,c.organization_id,COALESCE(src.object_key,m.object_key) AS object_key,
        m.original_filename,m.mime_type,m.size_bytes::int AS size_bytes,m.status,m.created_at,m.archived_at
      FROM public.learning_media_assets m JOIN public.learning_courses c ON c.id=m.course_id
      LEFT JOIN public.learning_media_assets src ON src.id=m.source_asset_id
      WHERE m.id=${mediaId}::uuid AND ((c.organization_id IS NULL AND ${author.admin}) OR c.organization_id = ANY(${author.orgs}::uuid[])) AND m.status=ANY(${states}::text[])`;
    if (!rows[0]) throw new NotFoundException('Learning media was not found.');
    return rows[0];
  }

  async createUpload(user: AuthenticatedUser, courseId: string, input: CreateLearningMediaUpload) {
    const author = this.assertAuthor(user);
    const courses = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM public.learning_courses WHERE id=${courseId}::uuid AND ((organization_id IS NULL AND ${author.admin}) OR organization_id = ANY(${author.orgs}::uuid[])) AND status<>'archived'`;
    if (!courses[0]) throw new NotFoundException('Course was not found.');
    const filename = input.filename.trim();
    if (!filename || filename.length > 240 || filename.includes('/') || filename.includes('\\') || /[\u0000-\u001f\u007f]/.test(filename)) {
      throw new BadRequestException('Filename is invalid.');
    }
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > MAX_LEARNING_MEDIA_BYTES) {
      throw new BadRequestException(`File size must be between 1 byte and ${MAX_LEARNING_MEDIA_BYTES} bytes.`);
    }
    const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
    const type = accepted.get(extension);
    if (!type || input.contentType.toLowerCase() !== type.mime) throw new BadRequestException('File extension and content type are not supported.');
    const id = newMediaId();
    const objectKey = courseMediaKey(courseId, type.category, id, extension);
    const upload = await this.storage.createUpload(objectKey, id, type.mime, input.sizeBytes);
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
        INSERT INTO public.learning_media_assets(id,course_id,object_key,original_filename,mime_type,size_bytes,status,created_by)
        VALUES(${id}::uuid,${courseId}::uuid,${objectKey},${filename},${type.mime},${input.sizeBytes},'pending',${user.vistaUserId}::uuid)
        RETURNING id,course_id,original_filename,mime_type,size_bytes::int AS size_bytes,status,created_at`;
    } catch (error) {
      // The table's learning_media_assets_mime_type CHECK lists the allowed MIME types. A type the API accepts but the
      // deployed database does not yet list (MP3 until its migration is applied) must fail clearly, not as a 500.
      if (JSON.stringify((error as { meta?: unknown })?.meta ?? '').includes('learning_media_assets_mime_type')) {
        throw new ServiceUnavailableException(`${type.mime} uploads are not enabled in this environment yet: the Learning Media database migration for this file type has not been applied.`);
      }
      throw error;
    }
    return { media: rows[0], upload };
  }

  async completeUpload(user: AuthenticatedUser, mediaId: string) {
    const asset = await this.authorAsset(user, mediaId, ['pending']);
    const owners = await this.prisma.$queryRaw<Array<{ created_by: string }>>`
      SELECT created_by FROM public.learning_media_assets WHERE id=${mediaId}::uuid`;
    if (owners[0]?.created_by !== user.vistaUserId) throw new NotFoundException('Learning media was not found.');
    const head = await this.storage.head(asset.object_key);
    if (!head) {
      // The signed upload expired without an object: stop offering this asset for completion.
      if (Date.now() - new Date(asset.created_at).getTime() > PENDING_UPLOAD_GRACE_MS) {
        await this.prisma.$executeRaw`UPDATE public.learning_media_assets SET status='failed' WHERE id=${asset.id}::uuid AND status='pending'`;
        throw new BadRequestException('The upload window expired before the file arrived. Upload the file again.');
      }
      throw new BadRequestException('The uploaded file is not present in Learning Media storage.');
    }
    if (head.contentLength !== asset.size_bytes || head.contentType !== asset.mime_type || head.mediaId !== asset.id) {
      await this.prisma.$executeRaw`UPDATE public.learning_media_assets SET status='failed' WHERE id=${asset.id}::uuid AND status='pending'`;
      throw new BadRequestException('Uploaded object metadata does not match the authorized file.');
    }
    // The declared type and extension are client-controlled: also require the file to start like that format.
    const prefix = await this.storage.readPrefix(asset.object_key, SIGNATURE_BYTES);
    if (!prefix || !matchesDeclaredFormat(asset.mime_type, prefix)) {
      await this.prisma.$executeRaw`UPDATE public.learning_media_assets SET status='failed' WHERE id=${asset.id}::uuid AND status='pending'`;
      throw new BadRequestException('The uploaded file content does not match its declared type.');
    }
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      UPDATE public.learning_media_assets SET status='ready' WHERE id=${asset.id}::uuid AND status='pending'
      RETURNING id,course_id,original_filename,mime_type,size_bytes::int AS size_bytes,status,created_at`;
    if (!rows[0]) throw new ConflictException('Upload is no longer pending.');
    return rows[0];
  }

  async failUpload(user: AuthenticatedUser, mediaId: string) {
    const asset = await this.authorAsset(user, mediaId, ['pending']);
    const rows = await this.prisma.$queryRaw<Array<{ created_by: string }>>`SELECT created_by FROM public.learning_media_assets WHERE id=${asset.id}::uuid`;
    if (rows[0]?.created_by !== user.vistaUserId) throw new NotFoundException('Learning media was not found.');
    await this.prisma.$executeRaw`UPDATE public.learning_media_assets SET status='failed' WHERE id=${asset.id}::uuid AND status='pending'`;
    return { id: asset.id, status: 'failed' };
  }

  async list(user: AuthenticatedUser, courseId: string, search = '', kind = '', archived = false) {
    const author = this.assertAuthor(user);
    if (search.length > 120) throw new BadRequestException('Search text is too long.');
    if (kind && !['video', 'document', 'image', 'audio'].includes(kind)) throw new BadRequestException('Media type filter is invalid.');
    const courses = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM public.learning_courses WHERE id=${courseId}::uuid AND ((organization_id IS NULL AND ${author.admin}) OR organization_id = ANY(${author.orgs}::uuid[]))`;
    if (!courses[0]) throw new NotFoundException('Course was not found.');
    const mimePrefix = kind === 'video' ? 'video/%' : kind === 'image' ? 'image/%' : kind === 'audio' ? 'audio/%' : '';
    return this.prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT id,course_id,original_filename,mime_type,size_bytes::int AS size_bytes,status,created_at,archived_at,archive_reason FROM public.learning_media_assets
      WHERE course_id=${courseId}::uuid AND status='ready' AND ((${archived} AND archived_at IS NOT NULL) OR (NOT ${archived} AND archived_at IS NULL))
        AND (${search}='' OR original_filename ILIKE ${`%${search}%`})
        AND (${kind}='' OR (${kind}='document' AND mime_type NOT LIKE 'video/%' AND mime_type NOT LIKE 'image/%' AND mime_type NOT LIKE 'audio/%') OR mime_type LIKE ${mimePrefix})
      ORDER BY created_at DESC LIMIT 200`;
  }

  async authorUrl(user: AuthenticatedUser, mediaId: string) {
    const asset = await this.authorAsset(user, mediaId);
    return { url: await this.storage.createDownload(asset.object_key, asset.original_filename, asset.mime_type), filename: asset.original_filename, mimeType: asset.mime_type, expiresIn: 900 };
  }

  async activityUrl(user: AuthenticatedUser, activityId: string, mediaId: string) {
    const isAdmin = this.scope.isSystemAdministrator(user);
    const activities = await this.prisma.$queryRaw<Array<{ id: string; type: string; course_id: string; lesson_id: string; classroom_id: string | null; media_id: string; object_key: string; original_filename: string; mime_type: string }>>`
      SELECT a.id,a.type,l.course_id,l.id AS lesson_id,cl.id AS classroom_id,m.id AS media_id,
        COALESCE(src.object_key,m.object_key) AS object_key,m.original_filename,m.mime_type
      FROM public.learning_activities a JOIN public.learning_sections s ON s.id=a.section_id
      JOIN public.learning_lessons l ON l.id=s.lesson_id
      JOIN public.learning_media_assets m ON m.id=${mediaId}::uuid AND m.course_id=l.course_id AND m.status='ready' AND m.archived_at IS NULL
      LEFT JOIN public.learning_media_assets src ON src.id=m.source_asset_id
      LEFT JOIN public.learning_course_offerings o ON o.course_id=l.course_id AND o.status='active'
      LEFT JOIN public.learning_classrooms cl ON cl.offering_id=o.id AND cl.status='active'
      LEFT JOIN public.learning_enrollments e ON e.course_id=l.course_id AND e.offering_id=o.id AND e.classroom_id=cl.id
        AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active'
      LEFT JOIN public.learning_classroom_members cm ON cm.classroom_id=cl.id AND cm.user_id=${user.vistaUserId}::uuid
        AND cm.classroom_role='student' AND cm.status='active'
      LEFT JOIN public.memberships membership ON membership.id=cm.membership_id AND membership.organization_id=cl.organization_id AND membership.status='active' AND membership.starts_at <= now() AND (membership.ends_at IS NULL OR membership.ends_at > now())
      WHERE a.id=${activityId}::uuid
        AND ((a.type='video' AND m.mime_type LIKE 'video/%' AND a.content->>'videoMediaId'=m.id::text)
          OR (a.type='reading' AND m.mime_type NOT LIKE 'video/%' AND (COALESCE(a.content->'mediaIds','[]'::jsonb) ? m.id::text
            OR (jsonb_typeof(a.content->'blocks')='array' AND EXISTS(SELECT 1 FROM jsonb_array_elements(a.content->'blocks') block WHERE block->>'mediaId'=m.id::text)))))
        AND (${isAdmin} OR (a.status='published' AND s.status='published' AND EXISTS(
          SELECT 1 FROM public.learning_courses c WHERE c.id=l.course_id AND c.status='published'
        ) AND e.id IS NOT NULL AND cm.id IS NOT NULL AND membership.id IS NOT NULL))
      LIMIT 1`;
    const activity = activities[0];
    if (!activity) throw new NotFoundException('Learning media was not found.');
    if (!isAdmin && activity.classroom_id) {
      await this.scope.assertStudentClassroomAccess(user, activity.classroom_id);
      await this.progression?.assertPrerequisites(this.prisma, user.vistaUserId, activity.lesson_id);
    }
    const disposition = activity.mime_type === 'application/pdf' || activity.mime_type.startsWith('image/') || activity.mime_type.startsWith('video/') || activity.mime_type.startsWith('audio/') ? 'inline' : 'attachment';
    return { url: await this.storage.createDownload(activity.object_key, activity.original_filename, activity.mime_type, disposition), filename: activity.original_filename, mimeType: activity.mime_type, expiresIn: 900 };
  }

  /** Activities of the course that still reference the file (draft or published): same reference definition the student route resolves. */
  private async references(courseId: string, mediaId: string) {
    return this.prisma.$queryRaw<Array<{ id: string; title: string; status: string; module_title: string }>>`
      SELECT a.id, a.title, a.status, l.title AS module_title
      FROM public.learning_activities a JOIN public.learning_sections s ON s.id=a.section_id JOIN public.learning_lessons l ON l.id=s.lesson_id
      WHERE l.course_id=${courseId}::uuid AND (
        a.content->>'videoMediaId' = ${mediaId}
        OR COALESCE(a.content->'mediaIds','[]'::jsonb) ? ${mediaId}
        OR (jsonb_typeof(a.content->'blocks')='array' AND EXISTS(SELECT 1 FROM jsonb_array_elements(a.content->'blocks') b WHERE b->>'mediaId'=${mediaId})))
      ORDER BY l.ordinal, a.ordinal LIMIT 20`;
  }

  /** Soft-archives a file nobody references. Idempotent. The object stays in the bucket; nothing is deleted. */
  async archive(user: AuthenticatedUser, mediaId: string, reason?: string) {
    const asset = await this.authorAsset(user, mediaId, ['ready']);
    if (asset.archived_at) return { id: asset.id, archived: true, archivedAt: asset.archived_at };
    const used = await this.references(asset.course_id, asset.id);
    if (used.length) {
      throw new ConflictException({ code: 'MEDIA_IN_USE', message: `This file is used by ${used.length} lesson item${used.length === 1 ? '' : 's'}: ${used.slice(0, 5).map((row) => `“${row.title}” (${row.module_title})`).join(', ')}${used.length > 5 ? ', …' : ''}. Remove it from them first.`, references: used.map((row) => ({ activityId: row.id, title: row.title, module: row.module_title, status: row.status })) });
    }
    const archivedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.$executeRaw`UPDATE public.learning_media_assets SET archived_at=${archivedAt}, archived_by_user_id=${user.vistaUserId}::uuid, archive_reason=${reason?.trim() || null} WHERE id=${asset.id}::uuid AND archived_at IS NULL`;
      if (updated === 1) await tx.$executeRaw`INSERT INTO public.audit_logs(actor_user_id, organization_id, action, target_type, target_id, details) VALUES(${user.vistaUserId}::uuid, ${asset.organization_id}::uuid, 'media.archived', 'learning_media', ${asset.id}::uuid, jsonb_build_object('courseId', ${asset.course_id}::text, 'filename', ${asset.original_filename}::text))`;
    });
    return { id: asset.id, archived: true, archivedAt };
  }

  /** Restores an archived file to the course library. Idempotent. */
  async restore(user: AuthenticatedUser, mediaId: string) {
    const asset = await this.authorAsset(user, mediaId, ['ready']);
    if (!asset.archived_at) return { id: asset.id, archived: false };
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.$executeRaw`UPDATE public.learning_media_assets SET archived_at=NULL, archived_by_user_id=NULL, archive_reason=NULL WHERE id=${asset.id}::uuid AND archived_at IS NOT NULL`;
      if (updated === 1) await tx.$executeRaw`INSERT INTO public.audit_logs(actor_user_id, organization_id, action, target_type, target_id, details) VALUES(${user.vistaUserId}::uuid, ${asset.organization_id}::uuid, 'media.restored', 'learning_media', ${asset.id}::uuid, jsonb_build_object('courseId', ${asset.course_id}::text, 'filename', ${asset.original_filename}::text))`;
    });
    return { id: asset.id, archived: false };
  }

  /** Draft-time guard: content may not newly attach a file that is archived (restore it first). Unknown ids are left to the publish-time check. */
  async assertNoArchivedAttachments(courseId: string, type: string, content: unknown) {
    const value = content && typeof content === 'object' && !Array.isArray(content) ? content as Record<string, unknown> : {};
    const ids = new Set<string>();
    if (type === 'video' && typeof value.videoMediaId === 'string') ids.add(value.videoMediaId);
    if (Array.isArray(value.mediaIds)) value.mediaIds.forEach((id) => { if (typeof id === 'string') ids.add(id); });
    if (Array.isArray(value.blocks)) value.blocks.forEach((block) => { const id = block && typeof block === 'object' ? (block as Record<string, unknown>).mediaId : undefined; if (typeof id === 'string') ids.add(id); });
    const valid = [...ids].filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id));
    if (!valid.length) return;
    const archived = await this.prisma.$queryRaw<Array<{ original_filename: string }>>`SELECT original_filename FROM public.learning_media_assets WHERE course_id=${courseId}::uuid AND id=ANY(${valid}::uuid[]) AND archived_at IS NOT NULL`;
    if (archived.length) throw new ConflictException(`An archived Learning Media file cannot be attached (${archived.map((row) => row.original_filename).slice(0, 3).join(', ')}). Restore it first.`);
  }

  async assertActivityMediaReady(courseId: string, type: string, content: unknown) {
    const value = content && typeof content === 'object' && !Array.isArray(content) ? content as Record<string, unknown> : {};
    const ids = new Set<string>();
    const videoMediaId = type === 'video' && typeof value.videoMediaId === 'string' ? value.videoMediaId : '';
    if (videoMediaId) ids.add(videoMediaId);
    if (Array.isArray(value.mediaIds)) value.mediaIds.forEach((id) => { if (typeof id === 'string') ids.add(id); });
    if (Array.isArray(value.blocks)) value.blocks.forEach((block) => { if (block && typeof block === 'object' && typeof (block as Record<string, unknown>).mediaId === 'string') ids.add((block as Record<string, string>).mediaId); });
    if (type === 'video' && !videoMediaId) throw new ConflictException('Video activity requires a ready Learning Media video.');
    if ([...ids].some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) throw new ConflictException('Activity contains an invalid Learning Media reference.');
    if (!ids.size) return;
    const imageIds = new Set<string>();
    if (Array.isArray(value.blocks)) value.blocks.forEach((block) => { if (block && typeof block === 'object' && (block as Record<string, unknown>).type === 'image' && typeof (block as Record<string, unknown>).mediaId === 'string') imageIds.add((block as Record<string, string>).mediaId); });
    const found = await this.prisma.$queryRaw<Array<{ id: string; mime_type: string }>>`
      SELECT id,mime_type FROM public.learning_media_assets WHERE course_id=${courseId}::uuid AND id=ANY(${[...ids]}::uuid[]) AND status='ready' AND archived_at IS NULL`;
    if (found.length !== ids.size) throw new ConflictException('Every attached Learning Media file must be ready, not archived, and belong to this course.');
    if (type === 'video' && !found.some((row) => row.id === videoMediaId && row.mime_type.startsWith('video/'))) throw new ConflictException('Video activity must reference a video file.');
    if (type === 'reading' && found.some((row) => row.mime_type.startsWith('video/'))) throw new ConflictException('Reading activities may attach documents and images, not video files.');
    if (found.some((row) => imageIds.has(row.id) && !row.mime_type.startsWith('image/'))) throw new ConflictException('Inline reading images must reference image files.');
  }
}
