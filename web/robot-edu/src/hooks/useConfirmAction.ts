import { useCallback, useRef, useState } from 'react';

/**
 * State for an in-app confirmation (replaces window.confirm): which item is being confirmed, whether the confirmed
 * request is running, and its error. `run` sends at most one request at a time (a double click is ignored, even before
 * React re-renders), keeps the dialog open until the request settles, closes it on success and keeps it open with the
 * error message on failure.
 */
export function useConfirmAction<T>(errorMessage: (error: unknown) => string = defaultErrorMessage) {
  const [target, setTarget] = useState<T | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const open = useCallback((next: T) => { setError(null); setTarget(next); }, []);
  const cancel = useCallback(() => { if (busy.current) return; setTarget(null); setError(null); }, []);
  const run = useCallback(async (action: (value: T) => Promise<unknown>) => {
    if (target === null || busy.current) return;
    busy.current = true; setPending(true); setError(null);
    try {
      await action(target);
      setTarget(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      busy.current = false; setPending(false);
    }
  }, [target, errorMessage]);

  return { target, isOpen: target !== null, pending, error, open, cancel, run };
}

export function defaultErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'The action could not be completed. Try again.';
}
