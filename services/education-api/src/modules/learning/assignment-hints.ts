import { Prisma } from '@prisma/client';

/**
 * Python practical hints live in `learning_assignments.constraints` (`hints`, `hintsEnabled`), so no migration is needed. When the instructor turns
 * them off, a learner's response must not carry them at all. Pass `canManage` true only for someone who manages the classroom.
 */
export const visibleConstraints = (canManage: boolean) =>
  Prisma.sql`CASE WHEN a.constraints->>'hintsEnabled'='false' AND NOT ${canManage}::boolean THEN a.constraints - 'hints' ELSE a.constraints END AS constraints`;
