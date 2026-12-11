import { Prisma } from '@prisma/client';

/** Keep release, archive and offering creation ordered within the same course. */
export async function lockCourseVersion(db: Prisma.TransactionClient, courseId: string) {
  const rows = await db.$queryRaw<Array<{
    id: string; status: string; organization_id: string | null; version_root_id: string | null;
    version_number: number; curriculum_locked: boolean; has_offering: boolean;
    assessment_source_id: string | null; has_prerequisites: boolean;
  }>>`
    SELECT c.id, c.status, c.organization_id, c.version_root_id, c.version_number, c.curriculum_locked,
      to_jsonb(c)->>'prerequisite_assessment_for' AS assessment_source_id,
      cardinality(c.prerequisite_course_ids) > 0 AS has_prerequisites,
      EXISTS (SELECT 1 FROM public.learning_course_offerings o WHERE o.course_id=c.id) AS has_offering
    FROM public.learning_courses c
    WHERE c.id IN (${courseId}::uuid, (
      SELECT version_root_id FROM public.learning_courses WHERE id=${courseId}::uuid
    ))
    ORDER BY c.version_number FOR NO KEY UPDATE OF c`;
  return rows.find((row) => row.id === courseId);
}

/** An archived release still supersedes its predecessors. */
export const noNewerCourseRelease = Prisma.sql`
  NOT EXISTS (
    SELECT 1 FROM public.learning_courses newer
    WHERE newer.version_root_id = COALESCE(c.version_root_id, c.id)
      AND newer.version_number > c.version_number
      AND (newer.status = 'published' OR (newer.status = 'archived' AND newer.curriculum_locked))
  )
`;
