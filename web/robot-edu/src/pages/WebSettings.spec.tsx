// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSettings } from './WebSettings';

const mocks = vi.hoisted(() => ({
  me: vi.fn(), updateProfile: vi.fn(), updateUser: vi.fn(), signInWithPassword: vi.fn(), signOut: vi.fn(), makeAvatarDataUrl: vi.fn(),
}));
const state = { session: { access_token: 'access', user: { id: 'u1', email: 'ada@school.test', user_metadata: { full_name: 'Ada Lovelace' } } } };
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: state.session, client: { auth: { updateUser: mocks.updateUser, signInWithPassword: mocks.signInWithPassword, signOut: mocks.signOut } } }) }));
vi.mock('../contexts/RoleContext', () => ({ useRole: () => ({ role: 'teacher' }) }));
vi.mock('../lib/displayName', () => ({ isInternalAlias: (email?: string | null) => Boolean(email?.endsWith('@students.auth.vista.invalid')), initialsOf: (value: string) => value.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase(), useDisplayName: () => 'Ada Lovelace' }));
vi.mock('../lib/api', () => ({ identityApi: { me: mocks.me, updateProfile: mocks.updateProfile } }));
vi.mock('../lib/avatar', () => ({ makeAvatarDataUrl: mocks.makeAvatarDataUrl, safeAvatarDataUrl: (value: unknown) => typeof value === 'string' && value.startsWith('data:image/') ? value : null }));

let root: Root; let container: HTMLDivElement;
const render = async () => act(async () => { root.render(<MemoryRouter><WebSettings /></MemoryRouter>); await Promise.resolve(); });
const setValue = async (input: HTMLInputElement, value: string) => act(async () => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
const submit = async (form: HTMLFormElement) => act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await Promise.resolve(); });

beforeEach(() => {
  mocks.me.mockReset().mockResolvedValue({ fullName: 'Ada Lovelace' });
  mocks.updateProfile.mockReset().mockResolvedValue({ fullName: 'Grace Hopper' });
  mocks.updateUser.mockReset().mockResolvedValue({ data: { user: {} }, error: null });
  mocks.signInWithPassword.mockReset().mockResolvedValue({ error: null }); mocks.signOut.mockReset().mockResolvedValue({ error: null });
  mocks.makeAvatarDataUrl.mockReset().mockResolvedValue('data:image/webp;base64,YQ==');
  state.session = { access_token: 'access', user: { id: 'u1', email: 'ada@school.test', user_metadata: { full_name: 'Ada Lovelace' } } };
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('unified Settings page', () => {
  it('loads and saves the authenticated profile through the real /me profile API', async () => {
    await render();
    const name = container.querySelector('input[autocomplete="name"]') as HTMLInputElement;
    await setValue(name, 'Grace Hopper');
    await submit(container.querySelector('form:not([aria-label])') as HTMLFormElement);
    expect(mocks.updateProfile).toHaveBeenCalledWith('access', 'Grace Hopper');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Profile saved.');
    expect(container.querySelector('input[aria-label="Role"]')).toBeNull();
    expect(container.textContent).toContain('teacher');
  });

  it('validates and persists a cropped avatar through the authenticated user metadata', async () => {
    await render();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['image-bytes'], 'avatar.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await Promise.resolve(); });
    expect(mocks.makeAvatarDataUrl).toHaveBeenCalledWith(file);
    expect(mocks.updateUser).toHaveBeenCalledWith({ data: { avatar_url: 'data:image/webp;base64,YQ==' } });
    expect(container.querySelector('img[src="data:image/webp;base64,YQ=="]')).not.toBeNull();
    const remove = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Remove')) as HTMLButtonElement;
    await act(async () => { remove.click(); await Promise.resolve(); });
    expect(mocks.updateUser).toHaveBeenLastCalledWith({ data: { avatar_url: null } });
    expect(container.querySelector('img')).toBeNull();
  });

  it('checks the current password before changing it and revokes other sessions', async () => {
    await render();
    const form = container.querySelector('form[aria-label="Change password"]') as HTMLFormElement;
    const fields = form.querySelectorAll('input');
    await setValue(fields[0], 'old-password'); await setValue(fields[1], 'new-password-long-123'); await setValue(fields[2], 'new-password-long-123');
    await submit(form);
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: 'ada@school.test', password: 'old-password' });
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'new-password-long-123' });
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'others' });
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Password changed');
  });
});
