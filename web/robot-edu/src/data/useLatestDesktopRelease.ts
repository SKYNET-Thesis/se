import { useEffect, useState } from 'react';
import { LATEST_RELEASE_API, parseLatestRelease, type DesktopRelease } from './desktop-release';

export type LatestReleaseState = { status: 'loading' } | { status: 'ready'; release: DesktopRelease } | { status: 'none' };

/** The one source of Desktop download information for every page: the latest published, stable GitHub Release. */
export function useLatestDesktopRelease(): LatestReleaseState {
  const [state, setState] = useState<LatestReleaseState>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    fetch(LATEST_RELEASE_API, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => { const release = parseLatestRelease(json); setState(release ? { status: 'ready', release } : { status: 'none' }); })
      .catch(() => { if (!controller.signal.aborted) setState({ status: 'none' }); });
    return () => controller.abort();
  }, []);
  return state;
}
