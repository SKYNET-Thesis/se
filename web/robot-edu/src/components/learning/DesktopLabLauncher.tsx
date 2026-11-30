import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { desktopLabUri } from '../../lib/desktopLabLink';

export function DesktopLabLauncher({ classroomAssignmentId }: { classroomAssignmentId: string }) {
  const uri = desktopLabUri(classroomAssignmentId);
  const enabled = import.meta.env.VITE_VISTA_LAB_DEEP_LINK_ENABLED === 'true';
  const [showHelp, setShowHelp] = useState(false);
  useEffect(() => { setShowHelp(false); }, [classroomAssignmentId]);
  const returnTo = `/my-learning/${classroomAssignmentId}`;
  const download = `/download?returnTo=${encodeURIComponent(returnTo)}`;

  if (!uri) return null;
  return <section aria-label="VISTA Lab Station" className="mt-6 rounded-xl border border-line bg-surface p-5">
    <h2 className="text-base font-semibold text-ink">Have you installed VISTA Lab Station?</h2>
    <p className="mt-1 text-sm text-ink-muted">Open this assigned Lab in the Desktop app. Sign in there with your VISTA account if prompted.</p>
    <div className="mt-4 flex flex-wrap gap-3">
      <Link to={download} className="inline-flex min-h-11 items-center rounded-lg border border-line-strong px-4 text-sm font-semibold text-ink hover:bg-sunken">Download VISTA Lab</Link>
      <button type="button" disabled={!enabled} onClick={() => {
        setShowHelp(false);
        window.location.href = uri;
        window.setTimeout(() => { if (document.visibilityState === 'visible') setShowHelp(true); }, 1800);
      }} className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50">Open VISTA Lab</button>
    </div>
    {!enabled && <p role="status" className="mt-3 text-sm text-ink-muted">Opening from Web will be available when a compatible Desktop release is published.</p>}
    {showHelp && <div role="status" className="mt-3 text-sm text-ink-muted">If the app did not open, <Link className="font-semibold text-accent-ink underline" to={download}>download VISTA Lab</Link> or try Open VISTA Lab again. Your assignment stays here.</div>}
  </section>;
}
