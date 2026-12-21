import { useEffect, useRef, useState } from 'react';
import { CameraIcon, CheckIcon, Trash2Icon, UserRoundIcon } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { isInternalAlias, initialsOf, useDisplayName } from '../lib/displayName';
import { identityApi } from '../lib/api';
import { passwordProblem } from '../lib/passwordPolicy';
import { makeAvatarDataUrl, safeAvatarDataUrl } from '../lib/avatar';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { useRole } from '../contexts/RoleContext';

function ProfileSettings() {
  const { session, client } = useSupabaseSession();
  const fallbackName = useDisplayName('VISTA account');
  const role = useRole().role;
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(fallbackName);
  const [avatar, setAvatar] = useState(() => safeAvatarDataUrl(session?.user.user_metadata?.avatar_url));
  const [profileBusy, setProfileBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { setName(fallbackName); }, [fallbackName]);
  useEffect(() => { setAvatar(safeAvatarDataUrl(session?.user.user_metadata?.avatar_url)); }, [session?.user.id, session?.user.user_metadata?.avatar_url]);
  useEffect(() => {
    const token = session?.access_token;
    if (!token) return;
    let current = true;
    void identityApi.me(token).then((profile) => { if (current && profile.fullName.trim()) setName(profile.fullName); }).catch(() => undefined);
    return () => { current = false; };
  }, [session?.access_token]);

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault(); setError(null); setNotice(null);
    const fullName = name.trim();
    if (!fullName) { setError('Enter your name.'); return; }
    if (fullName.length > 200) { setError('Use 200 characters or fewer.'); return; }
    if (!session?.access_token) { setError('Your session expired. Sign in again.'); return; }
    setProfileBusy(true);
    try {
      const saved = await identityApi.updateProfile(session.access_token, fullName);
      setName(saved.fullName);
      window.dispatchEvent(new Event('vista:profile-updated'));
      setNotice('Profile saved.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Profile could not be saved. Try again.'); }
    finally { setProfileBusy(false); }
  };

  const uploadAvatar = async (file?: File) => {
    setError(null); setNotice(null);
    if (!file) return;
    if (!client) { setError('Sign in again before changing your avatar.'); return; }
    setAvatarBusy(true);
    try {
      const image = await makeAvatarDataUrl(file);
      const { error: updateError } = await client.auth.updateUser({ data: { avatar_url: image } });
      if (updateError) throw updateError;
      setAvatar(image); setNotice('Avatar updated.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Avatar could not be updated. Try again.'); }
    finally { setAvatarBusy(false); if (fileInput.current) fileInput.current.value = ''; }
  };

  const removeAvatar = async () => {
    setError(null); setNotice(null);
    if (!client) { setError('Sign in again before changing your avatar.'); return; }
    setAvatarBusy(true);
    try {
      const { error: updateError } = await client.auth.updateUser({ data: { avatar_url: null } });
      if (updateError) throw updateError;
      setAvatar(null); setNotice('Avatar removed.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Avatar could not be removed. Try again.'); }
    finally { setAvatarBusy(false); }
  };

  return <section aria-labelledby="profile-heading" className="border-b border-line pb-8">
    <div className="flex flex-wrap items-center gap-4">
      <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-full bg-accent text-xl font-semibold text-white" aria-label="Profile avatar">
        {avatar ? <img src={avatar} alt="" className="h-full w-full object-cover" /> : initialsOf(name) || <UserRoundIcon className="h-8 w-8" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1"><h2 id="profile-heading" className="text-lg font-semibold text-ink">Profile</h2><p className="mt-1 text-sm text-ink-muted">Your name and profile photo appear across VISTA.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload avatar image" className="sr-only" onChange={(event) => void uploadAvatar(event.target.files?.[0])} />
          <Button size="sm" icon={<CameraIcon className="h-4 w-4" />} loading={avatarBusy} onClick={() => fileInput.current?.click()}>{avatar ? 'Change avatar' : 'Upload avatar'}</Button>
          {avatar && <Button size="sm" variant="ghost" icon={<Trash2Icon className="h-4 w-4" />} loading={avatarBusy} onClick={() => void removeAvatar()}>Remove</Button>}
        </div>
      </div>
    </div>
    <p className="mt-3 text-xs text-ink-muted">PNG, JPEG or WebP. Maximum upload 5 MB; stored image is cropped and compressed.</p>
    <form className="mt-6 grid max-w-xl gap-4 sm:grid-cols-2" onSubmit={(event) => void saveProfile(event)}>
      <label className="block text-sm font-medium text-ink sm:col-span-2">Full name
        <input maxLength={200} autoComplete="name" value={name} disabled={profileBusy} onChange={(event) => setName(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/30" />
      </label>
      <div className="text-sm"><p className="font-medium text-ink">Email</p><p className="mt-1 break-all text-ink-muted">{isInternalAlias(session?.user.email) ? 'School code sign-in' : session?.user.email || 'Not available'}</p></div>
      <div className="text-sm"><p className="font-medium text-ink">Role</p><p className="mt-1 capitalize text-ink-muted">{role?.replaceAll('_', ' ') || 'Not available'}</p></div>
      <div className="sm:col-span-2"><Button type="submit" variant="primary" loading={profileBusy} icon={!profileBusy ? <CheckIcon className="h-4 w-4" /> : undefined}>Save profile</Button></div>
    </form>
    {error && <p role="alert" className="mt-4 rounded-md bg-danger-soft p-3 text-sm text-danger">{error}</p>}
    {notice && <p role="status" className="mt-4 rounded-md bg-ok-soft p-3 text-sm text-ok">{notice}</p>}
  </section>;
}

function PasswordSettings() {
  const { client, session } = useSupabaseSession();
  const email = session?.user.email;
  const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [done, setDone] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return; setError(null); setDone(false);
    const problem = passwordProblem(next, confirm, current); if (problem) { setError(problem); return; }
    if (!client || !email) { setError('Your session cannot change a password. Sign in again.'); return; }
    setBusy(true);
    try {
      const verified = await client.auth.signInWithPassword({ email, password: current });
      if (verified.error) throw new Error('Your current password is incorrect.');
      const { error: updateError } = await client.auth.updateUser({ password: next });
      if (updateError) throw updateError;
      await client.auth.signOut({ scope: 'others' });
      setCurrent(''); setNext(''); setConfirm(''); setDone(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Password could not be changed. Try again.'); }
    finally { setBusy(false); }
  };
  const field = 'mt-1 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/30';
  return <section aria-labelledby="security-heading" className="pt-7"><h2 id="security-heading" className="text-lg font-semibold text-ink">Security</h2>
    <p className="mt-1 text-sm text-ink-muted">Use your current password to confirm the change. Other active sessions will be signed out.</p>
    <form aria-label="Change password" className="mt-5 grid max-w-xl gap-4 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
      <label className="block text-sm font-medium text-ink sm:col-span-2">Current password<input required autoComplete="current-password" type="password" value={current} disabled={busy} onChange={(event) => setCurrent(event.target.value)} className={field} /></label>
      <label className="block text-sm font-medium text-ink">New password<input required minLength={12} autoComplete="new-password" type="password" value={next} disabled={busy} onChange={(event) => setNext(event.target.value)} className={field} /></label>
      <label className="block text-sm font-medium text-ink">Confirm new password<input required minLength={12} autoComplete="new-password" type="password" value={confirm} disabled={busy} onChange={(event) => setConfirm(event.target.value)} className={field} /></label>
      {error && <p role="alert" className="rounded-md bg-danger-soft p-3 text-sm text-danger sm:col-span-2">{error}</p>}
      {done && <p role="status" className="rounded-md bg-ok-soft p-3 text-sm text-ok sm:col-span-2">Password changed. Other active sessions were signed out.</p>}
      <div className="sm:col-span-2"><Button type="submit" variant="primary" loading={busy}>Change password</Button></div>
    </form>
  </section>;
}

export function WebSettings() {
  return <main className="mx-auto max-w-3xl px-5 py-8 sm:px-8">
    <PageHeader title="Settings" description="Manage your profile and sign-in security." />
    <div className="mt-7 rounded-xl border border-line bg-surface px-5 py-6 shadow-hairline sm:px-7">
      <ProfileSettings />
      <PasswordSettings />
    </div>
  </main>;
}
