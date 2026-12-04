import { ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { LearningScopeService } from "../learning/learning-scope.service";
import { cleanText, pageParams } from "./support.util";

const MAX_QUESTIONS_PER_STUDENT_PER_HOUR = 10;
const MAX_MESSAGES_PER_STUDENT_PER_HOUR = 30;
interface QRow { id: string; organization_id: string; classroom_id: string; student_user_id: string; lesson_ref: string | null; title: string; status: string; created_at: Date; updated_at: Date; resolved_at: Date | null; last_message_role?: string }
const view = (r: QRow) => ({ id: r.id, classroomId: r.classroom_id, lessonRef: r.lesson_ref, title: r.title, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at, resolvedAt: r.resolved_at, awaitingStudent: r.status === "ANSWERED" });

/**
 * Student -> instructor questions inside one classroom. A student reads only their own questions; an instructor (teacher / TA of THAT classroom, or the
 * school admin of its organisation, or a System Administrator) reads only the questions of classrooms they teach. All authorisation reuses LearningScopeService,
 * which enforces membership status + validity window + organisation match.
 */
@Injectable()
export class LearningQuestionsService {
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService) {}

  async ask(user: AuthenticatedUser, classroomId: string, dto: { title: string; body: string; lessonRef?: string }) {
    await this.scope.assertStudentClassroomAccess(user, classroomId, { requireActiveEnrollment: true });
    const title = cleanText(dto.title, 160, "Title", 3), body = cleanText(dto.body, 4000, "Question");
    const lessonRef = dto.lessonRef === undefined || dto.lessonRef === "" ? null : cleanText(dto.lessonRef, 120, "Lesson");
    const recent = await this.prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.learning_help_questions WHERE student_user_id=${user.vistaUserId}::uuid AND created_at > now() - interval '1 hour'`;
    if ((recent[0]?.n ?? 0) >= MAX_QUESTIONS_PER_STUDENT_PER_HOUR) throw new HttpException("Too many questions. Try again later.", HttpStatus.TOO_MANY_REQUESTS);
    const id = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO public.learning_help_questions (organization_id, classroom_id, student_user_id, lesson_ref, title)
        SELECT c.organization_id, c.id, ${user.vistaUserId}::uuid, ${lessonRef}, ${title} FROM public.learning_classrooms c WHERE c.id=${classroomId}::uuid RETURNING id`;
      await tx.$executeRaw`INSERT INTO public.learning_help_messages (question_id, author_user_id, author_role, body) VALUES (${rows[0].id}::uuid, ${user.vistaUserId}::uuid, 'student', ${body})`;
      return rows[0].id;
    });
    return this.getMine(user, id);
  }

  async listMine(user: AuthenticatedUser, query: { page?: unknown; pageSize?: unknown }) {
    const { limit, offset, page } = pageParams(query.page, query.pageSize);
    const rows = await this.prisma.$queryRaw<QRow[]>`
      SELECT q.id, q.organization_id, q.classroom_id, q.student_user_id, q.lesson_ref, q.title, q.status, q.created_at, q.updated_at, q.resolved_at FROM public.learning_help_questions q
      WHERE q.student_user_id=${user.vistaUserId}::uuid AND EXISTS (SELECT 1 FROM public.memberships m JOIN public.learning_classroom_members cm ON cm.membership_id=m.id
        WHERE cm.classroom_id=q.classroom_id AND cm.user_id=q.student_user_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=q.organization_id)
      ORDER BY q.updated_at DESC LIMIT ${limit} OFFSET ${offset}`;
    const answered = rows.filter((r) => r.status === "ANSWERED").length;
    return { items: rows.map(view), page, pageSize: limit, awaitingReply: answered };
  }

  private async loadOwn(user: AuthenticatedUser, id: string): Promise<QRow> {
    const rows = await this.prisma.$queryRaw<QRow[]>`SELECT q.id, q.organization_id, q.classroom_id, q.student_user_id, q.lesson_ref, q.title, q.status, q.created_at, q.updated_at, q.resolved_at FROM public.learning_help_questions q WHERE q.id=${id}::uuid AND q.student_user_id=${user.vistaUserId}::uuid`;
    if (!rows[0]) throw new NotFoundException("Question was not found.");
    await this.scope.assertStudentClassroomAccess(user, rows[0].classroom_id);      // revoked/expired/foreign membership is denied here
    return rows[0];
  }
  private async messages(id: string) {
    const rows = await this.prisma.$queryRaw<Array<{ author_role: string; body: string; created_at: Date }>>`SELECT author_role, body, created_at FROM public.learning_help_messages WHERE question_id=${id}::uuid ORDER BY created_at`;
    return rows.map((m) => ({ authorRole: m.author_role, body: m.body, createdAt: m.created_at }));
  }
  async getMine(user: AuthenticatedUser, id: string) { const q = await this.loadOwn(user, id); return { ...view(q), messages: await this.messages(id) }; }

  async followUp(user: AuthenticatedUser, id: string, body: unknown) {
    const q = await this.loadOwn(user, id);
    await this.scope.assertStudentClassroomAccess(user, q.classroom_id, { requireActiveEnrollment: true });
    const text = cleanText(body, 4000, "Message");
    const recent = await this.prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.learning_help_messages WHERE author_user_id=${user.vistaUserId}::uuid AND created_at > now() - interval '1 hour'`;
    if ((recent[0]?.n ?? 0) >= MAX_MESSAGES_PER_STUDENT_PER_HOUR) throw new HttpException("Too many messages. Try again later.", HttpStatus.TOO_MANY_REQUESTS);
    await this.prisma.$executeRaw`INSERT INTO public.learning_help_messages (question_id, author_user_id, author_role, body) VALUES (${id}::uuid, ${user.vistaUserId}::uuid, 'student', ${text})`;
    await this.prisma.$executeRaw`UPDATE public.learning_help_questions SET status='OPEN', resolved_at=NULL, updated_at=now() WHERE id=${id}::uuid`;
    return this.getMine(user, id);
  }

  async resolveMine(user: AuthenticatedUser, id: string) {
    await this.loadOwn(user, id);
    await this.prisma.$executeRaw`UPDATE public.learning_help_questions SET status='RESOLVED', resolved_at=COALESCE(resolved_at, now()), updated_at=now() WHERE id=${id}::uuid`;
    return this.getMine(user, id);
  }

  // ---- instructor side ----
  async listForClassroom(user: AuthenticatedUser, classroomId: string, query: { status?: string; page?: unknown; pageSize?: unknown }) {
    await this.scope.assertTeacherClassroomAccess(user, classroomId);
    const status = query.status && ["OPEN", "ANSWERED", "RESOLVED"].includes(query.status) ? query.status : null;
    const { limit, offset, page } = pageParams(query.page, query.pageSize);
    const rows = await this.prisma.$queryRaw<QRow[]>`SELECT q.id, q.organization_id, q.classroom_id, q.student_user_id, q.lesson_ref, q.title, q.status, q.created_at, q.updated_at, q.resolved_at
      FROM public.learning_help_questions q WHERE q.classroom_id=${classroomId}::uuid AND (${status}::text IS NULL OR q.status=${status}::text) ORDER BY (q.status='OPEN') DESC, q.updated_at DESC LIMIT ${limit} OFFSET ${offset}`;
    return { items: rows.map(view), page, pageSize: limit };
  }

  private async loadForInstructor(user: AuthenticatedUser, id: string): Promise<QRow> {
    const rows = await this.prisma.$queryRaw<QRow[]>`SELECT q.id, q.organization_id, q.classroom_id, q.student_user_id, q.lesson_ref, q.title, q.status, q.created_at, q.updated_at, q.resolved_at FROM public.learning_help_questions q WHERE q.id=${id}::uuid`;
    if (!rows[0]) throw new NotFoundException("Question was not found.");
    try { await this.scope.assertTeacherClassroomAccess(user, rows[0].classroom_id); } catch { throw new NotFoundException("Question was not found."); }
    return rows[0];
  }
  async getForInstructor(user: AuthenticatedUser, id: string) { const q = await this.loadForInstructor(user, id); return { ...view(q), messages: await this.messages(id) }; }

  async reply(user: AuthenticatedUser, id: string, body: unknown) {
    const q = await this.loadForInstructor(user, id);
    if (q.status === "RESOLVED") throw new ConflictException("The question is resolved. The student can reopen it.");
    const text = cleanText(body, 4000, "Reply");
    await this.prisma.$executeRaw`INSERT INTO public.learning_help_messages (question_id, author_user_id, author_role, body) VALUES (${id}::uuid, ${user.vistaUserId}::uuid, 'instructor', ${text})`;
    await this.prisma.$executeRaw`UPDATE public.learning_help_questions SET status='ANSWERED', updated_at=now() WHERE id=${id}::uuid`;
    return this.getForInstructor(user, id);
  }
  async resolveForInstructor(user: AuthenticatedUser, id: string) {
    await this.loadForInstructor(user, id);
    await this.prisma.$executeRaw`UPDATE public.learning_help_questions SET status='RESOLVED', resolved_at=COALESCE(resolved_at, now()), updated_at=now() WHERE id=${id}::uuid`;
    return this.getForInstructor(user, id);
  }
}
