// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../lib/api', () => ({ staffAccountApi: {} }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: { staffDirectAccountsEnabled: true, mailConfigured: true } }) }));
import { CredentialReveal } from './StaffAccountDialog';

let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); });
const base = { userId: 'u', organizationId: 'o', role: 'instructor' as const, fullName: 'Ada', email: 'ada@school.test', accountState: 'password_change_required' as const, temporaryPassword: 'Tmp-Pass_123', temporaryPasswordExpiresAt: '2026-12-03T10:00:00Z' };
const show = async (emailStatus?: 'sent' | 'failed' | 'not_configured' | 'skipped') => { await act(async () => { root.render(<CredentialReveal credential={{ ...base, emailStatus }} onDone={() => undefined} />); }); return container.querySelector('[data-testid="credential-email-status"]')?.textContent ?? null; };

describe('credential reveal shows what happened to the e-mail', () => {
  it('sent: says where it went', async () => { expect(await show('sent')).toContain('e-mailed to ada@school.test'); });
  it('failed: tells the administrator to hand the credentials over', async () => { expect(await show('failed')).toMatch(/could not be delivered.*yourself/); });
  it('not configured / skipped: explicit, never a false "sent"', async () => {
    expect(await show('not_configured')).toContain('not configured'); expect(await show('skipped')).toContain('No e-mail was sent');
  });
  it('always still shows the one-time password and the expiry', async () => {
    await show('sent'); expect(container.querySelector('[data-testid="temporary-password"]')?.textContent).toBe('Tmp-Pass_123'); expect(container.textContent).toContain('shown only once');
  });
});
