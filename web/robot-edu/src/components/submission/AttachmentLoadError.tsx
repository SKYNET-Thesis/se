import { ApiError } from '../../lib/api';
import { Button } from '../ui/Button';

/** A failed attachment list is never "no files": say whether access was refused or loading failed (which can be retried). */
export function AttachmentLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const denied = error instanceof ApiError && (error.status === 403 || error.status === 404);
  return <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-danger">
    <p>{denied ? 'These attachments are not available to you. Your access may have changed.' : 'Attachments could not be loaded.'}</p>
    {!denied && <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>}
  </div>;
}
