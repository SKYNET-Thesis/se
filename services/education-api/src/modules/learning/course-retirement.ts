import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { courseContentProblem } from './course-lifecycle';

export type PrerequisiteRetirement = 'remove' | 'replace';

async function publishedReplacement(tx: Prisma.TransactionClient, sourceId: string, dependentIds: string[]) {
  const [replacement] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT newer.id FROM public.learning_courses source
    JOIN public.learning_courses newer ON newer.version_root_id = COALESCE(source.version_root_id, source.id)
    WHERE source.id = ${sourceId}::uuid AND newer.version_number > source.version_number AND newer.status = 'published'
      AND newer.organization_id IS NOT DISTINCT FROM source.organization_id
    ORDER BY newer.version_number DESC LIMIT 1`;
  if (!replacement || await courseContentProblem(tx, replacement.id)) {
    throw new ConflictException('Publish a newer course version with complete curriculum before replacing this prerequisite.');
  }
  const [checks] = await tx.$queryRaw<Array<{ cycle: boolean; missing_offering: boolean }>>`
    WITH RECURSIVE requirements(id) AS (
      SELECT unnest(prerequisite_course_ids) FROM public.learning_courses WHERE id = ${replacement.id}::uuid
      UNION
      SELECT unnest(c.prerequisite_course_ids) FROM public.learning_courses c JOIN requirements r ON c.id = r.id
    )
    SELECT (${replacement.id}::uuid = ANY(${dependentIds}::uuid[]) OR EXISTS (
      SELECT 1 FROM requirements WHERE id = ANY(${dependentIds}::uuid[])
    )) AS cycle,
    EXISTS (
      SELECT 1 FROM public.learning_course_offerings o
      WHERE o.course_id = ANY(${dependentIds}::uuid[]) AND o.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM public.learning_course_offerings r
          WHERE r.course_id = ${replacement.id}::uuid AND r.organization_id = o.organization_id AND r.status = 'active')
    ) AS missing_offering`;
  if (checks.cycle) throw new ConflictException('The replacement would create a circular course prerequisite.');
  if (checks.missing_offering) throw new ConflictException('Activate an offering of the replacement version at each school currently delivering a dependent course.');
  return replacement.id;
}

/** Locks and validates every change before the caller archives the source and updates the dependent course rows. */
export async function planPrerequisiteRetirement(tx: Prisma.TransactionClient, sourceId: string, mode: PrerequisiteRetirement,
  canAuthor: (organizationId: string | null) => boolean) {
  const dependents = await tx.$queryRaw<Array<{ id: string; organization_id: string | null; prerequisite_course_ids: string[]; curriculum_locked: boolean }>>`
    SELECT id, organization_id, prerequisite_course_ids, curriculum_locked FROM public.learning_courses
    WHERE status <> 'archived' AND ${sourceId}::uuid = ANY(prerequisite_course_ids)
    ORDER BY id FOR NO KEY UPDATE`;
  if (dependents.some((course) => !canAuthor(course.organization_id))) {
    throw new ConflictException('You need course-authoring permission for every affected course to change their prerequisites together.');
  }
  if (dependents.some((course) => course.curriculum_locked)) {
    const [schema] = await tx.$queryRaw<Array<{ installed: boolean }>>`
      SELECT obj_description('public.guard_course_version_metadata()'::regprocedure, 'pg_proc') =
        'Supports retired prerequisite transitions' AS installed`;
    if (!schema?.installed) throw new ConflictException('Changing prerequisites on locked versions requires the prerequisite retirement migration.');
  }
  const successor = mode === 'replace' && dependents.length
    ? await publishedReplacement(tx, sourceId, dependents.map((course) => course.id)) : undefined;
  return dependents.map((course) => ({
    id: course.id,
    prerequisiteCourseIds: [...new Set(course.prerequisite_course_ids.flatMap((id) => id === sourceId ? (successor ? [successor] : []) : [id]))],
  }));
}
