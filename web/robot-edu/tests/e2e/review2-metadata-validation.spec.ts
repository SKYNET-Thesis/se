import { expect, test } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';

test('TC-FR08-02 rejects out-of-range pagination on the scoped model registry', async ({ page }) => {
  const fixture = await loadFixture();
  const student = await signIn(page, fixture, 'student');
  expect((await call(page, student, 'GET', '/ai-models?page=1&pageSize=20')).status).toBe(200);

  const invalid = await call(page, student, 'GET', '/ai-models?page=0&pageSize=101');
  expect(invalid.status).toBe(400);
  expect(invalid.body.message).toEqual(expect.arrayContaining([
    expect.stringContaining('page must not be less than 1'),
    expect.stringContaining('pageSize must not be greater than 100'),
  ]));
});
