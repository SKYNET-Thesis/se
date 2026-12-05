import { describe, expect, it } from 'vitest';
import { activationBlocker, canAssignOffering, isOfferingEnded, offeringAssignmentNote, offeringStatusLabel } from './offeringStatus';

describe('offering status (F01/F04)', () => {
  it('uses the server effective status and falls back to the persisted status on older APIs', () => {
    expect(offeringStatusLabel({ status: 'active', effectiveStatus: 'ended' })).toBe('Ended');
    expect(offeringStatusLabel({ status: 'active' })).toBe('Active');
    expect(offeringStatusLabel({ status: 'draft', effectiveStatus: 'draft' })).toBe('Draft');
    expect(offeringStatusLabel({ status: 'archived', effectiveStatus: 'archived' })).toBe('Archived');
    expect(isOfferingEnded({ status: 'active' })).toBe(false);
  });

  it('allows classroom assignment only for active offerings that have not ended', () => {
    expect(canAssignOffering({ status: 'active', effectiveStatus: 'active' })).toBe(true);
    expect(canAssignOffering({ status: 'active', effectiveStatus: 'ended' })).toBe(false);
    expect(canAssignOffering({ status: 'draft', effectiveStatus: 'draft' })).toBe(false);
    expect(canAssignOffering({ status: 'active', effectiveStatus: 'active', courseReady: false })).toBe(false);   // F04
    expect(canAssignOffering({ status: 'active' })).toBe(true);   // older API without courseReady: the server decides
  });

  it('never calls an offering ready for assignment when the classroom selector would disable it', () => {
    const cases = [
      { status: 'active', effectiveStatus: 'active', courseReady: true },
      { status: 'active', effectiveStatus: 'active', courseReady: false },
      { status: 'active', effectiveStatus: 'ended', courseReady: true },
      { status: 'active', effectiveStatus: 'active' },
      { status: 'draft', effectiveStatus: 'draft', courseReady: true },
    ];
    for (const offering of cases) {
      const claimsReady = offeringAssignmentNote(offering)?.text === 'Ready for classroom assignment';
      expect(claimsReady).toBe(canAssignOffering(offering) && offering.courseReady === true);
    }
  });

  it('explains why a draft cannot be activated and stays silent otherwise', () => {
    expect(activationBlocker({ status: 'draft', effectiveStatus: 'ended', courseReady: true })).toMatch(/end date has passed/);
    expect(activationBlocker({ status: 'draft', effectiveStatus: 'draft', courseReady: false })).toMatch(/content isn't ready/);
    expect(activationBlocker({ status: 'draft', effectiveStatus: 'draft', courseReady: true })).toBeNull();
    expect(activationBlocker({ status: 'draft' })).toBeNull();                       // older API: the server decides
    expect(activationBlocker({ status: 'active', effectiveStatus: 'ended', courseReady: false })).toBeNull();
  });
});
