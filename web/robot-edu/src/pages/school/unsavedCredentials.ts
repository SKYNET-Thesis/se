import { useEffect } from 'react';

interface CredentialResult {
  results: { temporaryPassword?: string; setupCode?: string }[];
}

/** One-time credentials that exist only in this result and are not in a downloaded file. */
export const hasUnsavedCredentials = (result: CredentialResult | null, downloaded: boolean) =>
  !downloaded && Boolean(result?.results.some((item) => item.temporaryPassword || item.setupCode));

/** Asks the browser to warn before the page unloads (tab close, reload, leaving the site) while `active`. */
export function useUnloadWarning(active: boolean) {
  useEffect(() => {
    if (!active) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}
