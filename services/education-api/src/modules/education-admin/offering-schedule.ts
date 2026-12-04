import { BadRequestException, ConflictException } from "@nestjs/common";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The first instant at which an offering is over. School Admins enter the end as a calendar date (<input type="date"> sends
 * "YYYY-MM-DD", stored as 00:00 UTC of that day), and that day is still part of the offering, so a value at exactly 00:00:00.000 UTC
 * ends at the start of the FOLLOWING day. A value with a time of day (sent by an API client) is an exact end instant.
 * No end date means the offering does not expire.
 */
export function offeringEndBoundary(endAt: Date | string | null | undefined): Date | null {
  if (!endAt) return null;
  const end = new Date(endAt);
  if (Number.isNaN(end.getTime())) return null;
  const calendarDate = end.getUTCHours() === 0 && end.getUTCMinutes() === 0 && end.getUTCSeconds() === 0 && end.getUTCMilliseconds() === 0;
  return calendarDate ? new Date(end.getTime() + DAY_MS) : end;
}

export function isOfferingEnded(endAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  const boundary = offeringEndBoundary(endAt);
  return boundary !== null && now.getTime() >= boundary.getTime();
}

/**
 * Status shown to people: the persisted lifecycle status, except that a draft or active offering whose end date has passed is
 * reported as "ended". Nothing is written: the stored status and every classroom/learning record stay as they are.
 */
export function effectiveOfferingStatus(status: string, endAt: Date | string | null | undefined, now: Date = new Date()): string {
  return (status === "draft" || status === "active") && isOfferingEnded(endAt, now) ? "ended" : status;
}

/** Refuses to start new delivery (activation, new classroom, reassignment) on an offering whose end date has passed. */
export function assertOfferingNotEnded(endAt: Date | string | null | undefined, action: string, now: Date = new Date()): void {
  if (!isOfferingEnded(endAt, now)) return;
  const day = new Date(endAt as Date | string).toISOString().slice(0, 10);
  throw new ConflictException({ code: "OFFERING_ENDED", message: `This offering ended on ${day}. ${action}` });
}

export interface OfferingSchedule {
  startAt?: Date | string | null;
  endAt?: Date | string | null;
  enrollmentOpenAt?: Date | string | null;
  enrollmentCloseAt?: Date | string | null;
}

const ms = (value: Date | string | null | undefined) => (value ? new Date(value).getTime() : undefined);

/**
 * An offering's dates must be orderable: it ends after it starts, enrollment closes after it opens, and enrollment cannot
 * stay open past the end of the offering. Missing values are not constrained (all of them are optional).
 */
export function assertOfferingSchedule(schedule: OfferingSchedule): void {
  const start = ms(schedule.startAt), end = ms(schedule.endAt);
  const open = ms(schedule.enrollmentOpenAt), close = ms(schedule.enrollmentCloseAt);
  if ([start, end, open, close].some((value) => value !== undefined && Number.isNaN(value))) throw new BadRequestException("Offering dates must be valid dates.");
  if (start !== undefined && end !== undefined && end <= start) throw new BadRequestException("The offering must end after it starts.");
  if (open !== undefined && close !== undefined && close <= open) throw new BadRequestException("Enrollment must close after it opens.");
  if (end !== undefined && close !== undefined && close > end) throw new BadRequestException("Enrollment cannot close after the offering ends.");
}
