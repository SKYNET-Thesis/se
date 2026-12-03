import { describe, expect, it } from 'vitest';
import { awaitingReplyCount, canComment, nextStatuses, validText, warrantyText, type Question } from './supportModel';

describe('support rules', () => {
  it('school admin can only cancel an OPEN request; the operator starts work', () => {
    expect(nextStatuses('OPEN', 'school_admin')).toEqual(['CLOSED']);
    expect(nextStatuses('OPEN', 'support_operator')).toEqual(['IN_PROGRESS', 'CLOSED']);
  });
  it('follows OPEN → IN_PROGRESS → WAITING_FOR_USER → RESOLVED → CLOSED and nothing leaves CLOSED', () => {
    expect(nextStatuses('IN_PROGRESS', 'support_operator')).toEqual(['WAITING_FOR_USER', 'RESOLVED']);
    expect(nextStatuses('WAITING_FOR_USER', 'school_admin')).toEqual(['IN_PROGRESS', 'CLOSED']);
    expect(nextStatuses('RESOLVED', 'school_admin')).toEqual(['CLOSED', 'IN_PROGRESS']);
    expect(nextStatuses('CLOSED', 'support_operator')).toEqual([]);
    expect(canComment('CLOSED')).toBe(false); expect(canComment('OPEN')).toBe(true);
  });
  it('warranty is UNKNOWN unless a verified record says otherwise', () => {
    expect(warrantyText(undefined)).toMatch(/^Unknown/);
    expect(warrantyText({ status: 'ACTIVE', verified: false })).toMatch(/^Unknown/);   // an unverified ACTIVE is never displayed as coverage
    expect(warrantyText({ status: 'ACTIVE', verified: true })).toBe('Active (verified)');
  });
  it('validates text length after trimming', () => {
    expect(validText('  ab ', 3, 10)).toBe(false); expect(validText(' abc ', 3, 10)).toBe(true); expect(validText('x'.repeat(11), 1, 10)).toBe(false);
  });
  it('counts answers the student has not acted on', () => {
    const q = (awaitingStudent: boolean) => ({ awaitingStudent }) as Question;
    expect(awaitingReplyCount([q(true), q(false), q(true)])).toBe(2);
  });
});
