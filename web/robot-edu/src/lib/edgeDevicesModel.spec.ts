import { describe, expect, it } from 'vitest';
import { actionsFor, absoluteApiBase, codeExpired, connectivity, enrollCommand, lastSeenText, validName } from './edgeDevicesModel';

const now = Date.parse('2026-12-03T10:00:00Z');
describe('edgeDevicesModel', () => {
  it('online only while the heartbeat is fresh (3 missed beats = offline)', () => {
    expect(connectivity({ status: 'active', lastSeenAt: '2026-12-03T09:59:30Z' }, now)).toBe('online');
    expect(connectivity({ status: 'active', lastSeenAt: '2026-12-03T09:59:10Z' }, now)).toBe('offline');
    expect(connectivity({ status: 'active', lastSeenAt: null }, now)).toBe('offline');
    expect(connectivity({ status: 'pending', lastSeenAt: null }, now)).toBe('waiting');
    expect(connectivity({ status: 'revoked', lastSeenAt: '2026-12-03T09:59:59Z' }, now)).toBe('blocked');
    expect(connectivity({ status: 'suspended', lastSeenAt: '2026-12-03T09:59:59Z' }, now)).toBe('blocked');
  });
  it('offers only the actions the server accepts', () => {
    expect(actionsFor('active')).toEqual(['suspend', 'reenroll', 'revoke']);
    expect(actionsFor('suspended')).toContain('resume');
    expect(actionsFor('pending')).toEqual(['reenroll', 'revoke']);
    expect(actionsFor('revoked')).toEqual([]);
  });
  it('formats last seen, validates names and builds the enroll command without any secret beyond the one-time code', () => {
    expect(lastSeenText({ lastSeenAt: null }, now)).toBe('never'); expect(lastSeenText({ lastSeenAt: '2026-12-03T09:59:50Z' }, now)).toBe('10 s ago'); expect(lastSeenText({ lastSeenAt: '2026-12-03T09:55:00Z' }, now)).toBe('5 min ago');
    expect(validName('  ')).toBe(false); expect(validName('Lab PC')).toBe(true); expect(validName('x'.repeat(121))).toBe(false);
    expect(enrollCommand('https://api.example.org/api/v1', 'vd_ABC')).toBe('vista-edge enroll --api https://api.example.org/api/v1 --code vd_ABC');
    expect(absoluteApiBase('/api/v1', 'https://skynex.best')).toBe('https://skynex.best/api/v1');
    expect(codeExpired('2026-12-03T09:00:00Z', now)).toBe(true); expect(codeExpired('2026-12-04T09:00:00Z', now)).toBe(false);
  });
});
