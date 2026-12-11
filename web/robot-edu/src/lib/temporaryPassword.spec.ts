// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTemporaryPassword, COPY_PASSWORD_DONE, COPY_PASSWORD_FAILED } from './temporaryPassword';

afterEach(() => { vi.restoreAllMocks(); });
const clipboard = (impl: (t: string) => Promise<void>) => { const writeText = vi.fn(impl); Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true }); return writeText; };

describe('copyTemporaryPassword', () => {
  it('puts exactly the password on the clipboard: nothing else, no line break', async () => {
    const write = clipboard(async () => undefined);
    expect(await copyTemporaryPassword('-Ab9_xYz+0')).toBe('copied');
    expect(write).toHaveBeenCalledTimes(1); expect(write).toHaveBeenCalledWith('-Ab9_xYz+0');
  });
  it('reports failure when the clipboard rejects, is missing, or there is no password', async () => {
    clipboard(async () => { throw new Error('denied'); }); expect(await copyTemporaryPassword('pw')).toBe('failed');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); expect(await copyTemporaryPassword('pw')).toBe('failed');
    const write = clipboard(async () => undefined); expect(await copyTemporaryPassword('')).toBe('failed'); expect(write).not.toHaveBeenCalled();
  });
  it('messages never contain a password', () => { expect(COPY_PASSWORD_DONE + COPY_PASSWORD_FAILED).not.toMatch(/-Ab9/); });
});
