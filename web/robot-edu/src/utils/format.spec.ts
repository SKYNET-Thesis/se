import { describe, expect, it } from 'vitest';
import { formatPercent } from './format';

describe('formatPercent', () => {
  it('rounds down, so a shown value never reaches a pass mark the attempt did not reach', () => {
    expect(formatPercent(79.5)).toBe('79%');   // below an 80% pass mark: shows 79%, never 80%
    expect(formatPercent(79.99)).toBe('79%');
    expect(formatPercent(66.67)).toBe('66%');
    expect(formatPercent(80)).toBe('80%');     // exactly the pass mark: shows 80%
    expect(formatPercent(80.4)).toBe('80%');
    expect(formatPercent(100)).toBe('100%');
    expect(formatPercent(0)).toBe('0%');
  });
  it('is not thrown by binary floating point noise', () => {
    expect(formatPercent((29 / 100) * 100)).toBe('29%');   // 28.999999999999996
    expect(formatPercent((7 / 10) * 100)).toBe('70%');     // 70.00000000000001
    expect(formatPercent((86 / 100) * 100)).toBe('86%');
  });
  it('accepts numeric strings and shows the fallback for a missing score', () => {
    expect(formatPercent('79.5')).toBe('79%');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(undefined, 'N/A')).toBe('N/A');
  });
});
