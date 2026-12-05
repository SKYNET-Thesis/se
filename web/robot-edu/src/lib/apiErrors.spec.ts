import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiErrorFromBody, apiFetch, NETWORK_ERROR_MESSAGE, userErrorMessage } from './api';

describe('apiErrorFromBody (F14)', () => {
  it('keeps business messages and machine-readable codes from 4xx responses', () => {
    const conflict = apiErrorFromBody(409, { code: 'OFFERING_ENDED', message: 'This offering ended on 2026-06-30. Choose an offering that has not ended.' });
    expect(conflict).toBeInstanceOf(ApiError);
    expect([conflict.status, conflict.code, conflict.message]).toEqual([409, 'OFFERING_ENDED', 'This offering ended on 2026-06-30. Choose an offering that has not ended.']);
    expect(apiErrorFromBody(404, { statusCode: 404, message: 'Classroom was not found.', error: 'Not Found' }).message).toBe('Classroom was not found.');
  });

  it('turns class-validator message arrays into one readable sentence and keeps the details for forms', () => {
    const invalid = apiErrorFromBody(400, { statusCode: 400, message: ['name must be shorter than or equal to 120 characters', 'property foo should not exist'], error: 'Bad Request' });
    expect(invalid.message).toBe('Some details are not valid. Check them and try again.');
    expect(invalid.details).toEqual(['name must be shorter than or equal to 120 characters', 'property foo should not exist']);
  });

  it.each([
    [401, /session has expired/i],
    [403, /do not have permission/i],
    [404, /could not be found/i],
    [409, /conflicts with the current state/i],
    [429, /too many requests/i],
    [400, /not valid/i],
  ])('uses a readable status message when %s has no message of its own', (status, text) => {
    expect(apiErrorFromBody(status, null).message).toMatch(text);
    expect(apiErrorFromBody(status, 'Temporary password reissue limit reached.').message).toMatch(text);   // Nest string bodies
  });

  it('never shows server-side 5xx text (it describes configuration) but keeps the code', () => {
    const unavailable = apiErrorFromBody(503, { statusCode: 503, message: 'Attempt-based submissions are not enabled in this environment yet: the D03 Stage 2 database migration has not been applied.', code: 'STAGE2_MISSING' });
    expect(unavailable.message).toBe('The service is temporarily unavailable. Please try again shortly.');
    expect(unavailable.message).not.toMatch(/migration|D03/);
    expect(unavailable.code).toBe('STAGE2_MISSING');
  });

  it.each([502, 503, 504])('says the service is unavailable for %s', (status) => {
    expect(apiErrorFromBody(status, null).message).toBe('The service is temporarily unavailable. Please try again shortly.');
  });

  it.each([500, 501, 505])('reports %s as an unexpected error, without calling the service unavailable or leaking server text', (status) => {
    const error = apiErrorFromBody(status, { statusCode: status, message: 'Transaction already closed: prisma P2028', code: 'X' });
    expect(error.message).toBe('Something went wrong because of an unexpected error. Please try again.');
    expect([error.status, error.code]).toEqual([status, 'X']);
  });

  it.each([
    'Invalid `prisma.learning_classrooms.create()` invocation: Unique constraint failed',
    'duplicate key value violates unique constraint "learning_classrooms_organization_id_code_key"',
    'TypeError: Cannot read properties of undefined (reading \'id\')\n    at EducationAdminService.createClassroom (/app/dist/main.js:1:2)',
    'connect ECONNREFUSED 127.0.0.1:5432',
  ])('hides technical text even on a 4xx response: %s', (message) => {
    const error = apiErrorFromBody(409, { message });
    expect(error.message).toBe('This action conflicts with the current state. Refresh the page and try again.');
  });

  it('does not mistake ordinary business sentences for technical text', () => {
    expect(apiErrorFromBody(409, { message: 'Select an offering from the list that has not ended.' }).message).toBe('Select an offering from the list that has not ended.');
  });
});

describe('apiFetch and userErrorMessage (F14)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reports an unreachable API as a readable network error instead of "Failed to fetch"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const error = await apiFetch('https://api.invalid/x').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: 'NETWORK_ERROR', message: NETWORK_ERROR_MESSAGE });
  });

  it('passes successful responses through unchanged', async () => {
    const response = new Response('{}', { status: 200 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    await expect(apiFetch('https://api.invalid/x')).resolves.toBe(response);
  });

  it('uses ApiError text, keeps app-authored messages, and falls back for technical or unknown errors', () => {
    expect(userErrorMessage(new ApiError(409, 'Classroom code already exists.'), 'Fallback.')).toBe('Classroom code already exists.');
    expect(userErrorMessage(new Error('The server answered for a different student, so no password is shown.'), 'Fallback.')).toMatch(/different student/);
    expect(userErrorMessage(new TypeError('Failed to fetch'), 'Fallback.')).toBe('Fallback.');
    expect(userErrorMessage('boom', 'Fallback.')).toBe('Fallback.');
  });
});
