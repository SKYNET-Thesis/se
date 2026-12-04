import type { ApiOffering } from './api';

type OfferingState = Pick<ApiOffering, 'status' | 'effectiveStatus' | 'courseReady'>;
type OfferingOption = OfferingState & Pick<ApiOffering, 'title' | 'code' | 'courseTitle'>;

const LABEL: Record<string, string> = {
  draft: 'Draft', open: 'Open', active: 'Active', ended: 'Ended', completed: 'Completed', archived: 'Archived', cancelled: 'Cancelled',
};

/** The server decides expiry (F01): `effectiveStatus` is `ended` once the end date has passed. Older APIs only send `status`. */
export const offeringState = (offering: OfferingState) => offering.effectiveStatus ?? offering.status;
export const isOfferingEnded = (offering: OfferingState) => offeringState(offering) === 'ended';
export const offeringStatusLabel = (offering: OfferingState) => {
  const state = offeringState(offering);
  return LABEL[state] ?? state.charAt(0).toUpperCase() + state.slice(1);
};

/**
 * An offering can receive a new classroom or a reassignment only while it is active, has not ended (F01) and its course content is
 * deliverable (F04). The server enforces all three; `courseReady` is absent on older APIs and then does not block here.
 */
export const canAssignOffering = (offering: OfferingState) => offering.status === 'active' && !isOfferingEnded(offering) && offering.courseReady !== false;

/**
 * The one sentence shown next to an offering on the Offerings page, derived from the same rules as the classroom selector
 * (canAssignOffering / activationBlocker), so both screens always agree. `ready` is only claimed when the server confirmed it
 * (`courseReady === true`); an older API without the field gets no readiness claim, and the server still decides on creation.
 */
export const offeringAssignmentNote = (offering: OfferingState): { text: string; blocked: boolean } | null => {
  const blocker = activationBlocker(offering);
  if (blocker) return { text: blocker, blocked: true };
  if (isOfferingEnded(offering)) return { text: 'Ended: no new classrooms. Existing classrooms and learning records are kept.', blocked: false };
  if (offering.status === 'draft') return { text: 'Activate before assigning a classroom', blocked: false };
  if (offering.status !== 'active') return null;
  if (offering.courseReady === false) return { text: "Course not ready: new classrooms can't use this offering because its course version has a module without a published lesson and activity. Offered versions are locked, so publish a complete new version and offer that one. Existing classrooms and learning records are kept.", blocked: false };
  return offering.courseReady === true ? { text: 'Ready for classroom assignment', blocked: false } : null;
};

/** Selector text that keeps the course and the offering apart: "Course — Offering (CODE)", or "Course (CODE)" when they share a title. */
export const offeringOptionLabel = (offering: OfferingOption) => {
  const course = offering.courseTitle?.trim();
  const name = course && course !== offering.title ? `${course} — ${offering.title}` : offering.title;
  const unavailable = isOfferingEnded(offering) ? ', ended' : offering.status === 'active' && offering.courseReady === false ? ', course not ready' : '';
  return `${name} (${offering.code})${unavailable}`;
};

/**
 * Why a draft offering cannot be activated yet, or null when activation is available. Mirrors the server checks: an ended
 * offering (F01) or a course whose content is not deliverable (F04). The server still has the final say.
 */
export const activationBlocker = (offering: OfferingState): string | null => {
  if (offering.status !== 'draft') return null;
  if (isOfferingEnded(offering)) return 'The end date has passed. Change the end date to activate.';
  if (offering.courseReady === false) return "The course content isn't ready to deliver. Offered course versions are locked, so publish a new version with a lesson and activity in every module (Course Builder) and offer that version.";
  return null;
};
