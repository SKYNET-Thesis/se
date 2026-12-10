import { describe, expect, it } from 'vitest';
import { formatPercent } from './format';

describe('formatPercent (display only)', () => {
  it('keeps the exact value up to two decimals: nothing is floored', () => {
    expect(formatPercent(66.666)).toBe('66.67%');
    expect(formatPercent(66.67)).toBe('66.67%');
    expect(formatPercent(79.5)).toBe('79.5%');
    expect(formatPercent(80)).toBe('80%');
    expect(formatPercent(100)).toBe('100%');
    expect(formatPercent(0)).toBe('0%');
  });
  it('is not thrown by binary floating point noise', () => {
    expect(formatPercent((29 / 100) * 100)).toBe('29%');
    expect(formatPercent((7 / 10) * 100)).toBe('70%');
  });
  it('accepts numeric strings and shows the fallback for a missing score', () => {
    expect(formatPercent('79.5')).toBe('79.5%');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(undefined, 'N/A')).toBe('N/A');
    expect(formatPercent('abc')).toBe('—');
  });
  it('formatting never decides PASS: the pass mark is compared on the stored score', () => {
    const passMark = 80;
    const stored = 79.996;                       // displays as 80% (two decimals) ...
    expect(formatPercent(stored)).toBe('80%');
    expect(stored >= passMark).toBe(false);      // ... but the decision uses the raw score
  });
});
