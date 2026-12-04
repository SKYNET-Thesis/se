import { BadRequestException, ConflictException } from "@nestjs/common";
import { assertOfferingNotEnded, assertOfferingSchedule, effectiveOfferingStatus, isOfferingEnded, offeringEndBoundary } from "./offering-schedule";

describe("assertOfferingSchedule", () => {
  it("accepts a complete ordered schedule and any subset of dates", () => {
    expect(() => assertOfferingSchedule({ startAt: "2026-09-01T00:00:00Z", endAt: "2027-01-01T00:00:00Z", enrollmentOpenAt: "2026-08-01T00:00:00Z", enrollmentCloseAt: "2026-09-15T00:00:00Z" })).not.toThrow();
    expect(() => assertOfferingSchedule({})).not.toThrow();
    expect(() => assertOfferingSchedule({ endAt: "2027-01-01T00:00:00Z" })).not.toThrow();
    expect(() => assertOfferingSchedule({ enrollmentCloseAt: null, startAt: null })).not.toThrow();
  });

  it.each([
    [{ startAt: "2026-09-01T00:00:00Z", endAt: "2026-09-01T00:00:00Z" }, /end after it starts/],
    [{ startAt: "2026-09-02T00:00:00Z", endAt: "2026-09-01T00:00:00Z" }, /end after it starts/],
    [{ enrollmentOpenAt: "2026-09-02T00:00:00Z", enrollmentCloseAt: "2026-09-01T00:00:00Z" }, /close after it opens/],
    [{ endAt: "2026-12-01T00:00:00Z", enrollmentCloseAt: "2026-12-02T00:00:00Z" }, /cannot close after the offering ends/],
    [{ startAt: "not a date" }, /valid dates/],
  ])("rejects %j", (schedule, message) => {
    expect(() => assertOfferingSchedule(schedule)).toThrow(BadRequestException);
    expect(() => assertOfferingSchedule(schedule)).toThrow(message);
  });

  it("compares Date values and ISO strings alike", () => {
    expect(() => assertOfferingSchedule({ startAt: new Date("2026-09-01T00:00:00Z"), endAt: "2026-08-01T00:00:00Z" })).toThrow(BadRequestException);
  });
});

describe("offering expiry (F01)", () => {
  // End dates entered in the UI are calendar dates stored as 00:00 UTC; the end day itself is still part of the offering.
  const endDate = "2026-12-05T00:00:00.000Z";
  const at = (iso: string) => new Date(iso);

  it("keeps an offering open through its whole end date and ends it at the start of the next day", () => {
    expect(offeringEndBoundary(endDate)?.toISOString()).toBe("2026-12-06T00:00:00.000Z");
    expect(isOfferingEnded(endDate, at("2026-12-04T12:00:00Z"))).toBe(false);   // future
    expect(isOfferingEnded(endDate, at("2026-12-05T00:00:00Z"))).toBe(false);   // start of the end date
    expect(isOfferingEnded(endDate, at("2026-12-05T23:59:59.999Z"))).toBe(false); // last instant of the end date
    expect(isOfferingEnded(endDate, at("2026-12-06T00:00:00Z"))).toBe(true);    // exact boundary
    expect(isOfferingEnded(endDate, at("2027-01-01T00:00:00Z"))).toBe(true);    // past
  });

  it("treats an end value with a time of day as an exact instant", () => {
    expect(isOfferingEnded("2026-12-05T10:30:00.000Z", at("2026-12-05T10:29:59.999Z"))).toBe(false);
    expect(isOfferingEnded("2026-12-05T10:30:00.000Z", at("2026-12-05T10:30:00.000Z"))).toBe(true);
  });

  it("never expires an offering without an end date", () => {
    expect(offeringEndBoundary(null)).toBeNull();
    expect(isOfferingEnded(undefined, at("2099-01-01T00:00:00Z"))).toBe(false);
  });

  it("reports ended only for draft or active offerings and never changes other statuses", () => {
    const later = at("2027-01-01T00:00:00Z");
    expect(effectiveOfferingStatus("active", endDate, later)).toBe("ended");
    expect(effectiveOfferingStatus("draft", endDate, later)).toBe("ended");
    expect(effectiveOfferingStatus("archived", endDate, later)).toBe("archived");
    expect(effectiveOfferingStatus("active", endDate, at("2026-12-05T08:00:00Z"))).toBe("active");
    expect(effectiveOfferingStatus("active", null, later)).toBe("active");
  });

  it("refuses new delivery on an ended offering with a readable 409", () => {
    expect(() => assertOfferingNotEnded(endDate, "Choose another offering.", at("2026-12-05T20:00:00Z"))).not.toThrow();
    try {
      assertOfferingNotEnded(endDate, "Choose another offering.", at("2026-12-06T00:00:00Z"));
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({ code: "OFFERING_ENDED", message: "This offering ended on 2026-12-05. Choose another offering." });
    }
  });
});
