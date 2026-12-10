import { useEffect } from 'react';
import { issuedCredentials } from '../../utils/studentImportExport';

interface CredentialResult {
  results: { status: string; temporaryPassword?: string; setupCode?: string }[];
}

/** One-time credentials that exist only in this result and are not in a downloaded file. */
export const hasUnsavedCredentials = (result: CredentialResult | null, downloaded: boolean) =>
  !downloaded && Boolean(result?.results.some((item) => { const c = issuedCredentials(item); return c.password || c.setupCode; }));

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
