import { Prisma } from "@prisma/client";

/**
 * Ownership policy: one physical Robot Resource belongs to at most one school. `robots.owner_organization_id` is the single source of truth;
 * `org_entitlements` is the access grant derived from it. Once an owner is recorded, an entitlement held by any other school grants nothing.
 * A resource without a recorded owner (registered before this policy) keeps working through its entitlement until a System Administrator
 * records the owner; nothing is rewritten automatically.
 */
export const ownerPermits = (entitlementAlias: string) => Prisma.raw(
  `NOT EXISTS (SELECT 1 FROM public.robots owned WHERE owned.id=${entitlementAlias}.robot_id AND owned.owner_organization_id IS NOT NULL AND owned.owner_organization_id<>${entitlementAlias}.organization_id)`,
);

export type OwnershipState = "unassigned" | "unconfirmed" | "assigned" | "conflict";

/** `holderIds`: organizations whose robot entitlement has not ended. */
export function ownershipState(ownerId: string | null, holderIds: readonly string[]): OwnershipState {
  const holders = new Set(holderIds);
  if (ownerId) return [...holders].some((id) => id !== ownerId) ? "conflict" : "assigned";
  if (holders.size === 0) return "unassigned";
  return holders.size === 1 ? "unconfirmed" : "conflict";
}
