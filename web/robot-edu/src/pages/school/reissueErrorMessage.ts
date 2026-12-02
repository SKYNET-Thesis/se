import { defaultErrorMessage } from '../../hooks/useConfirmAction';
import { ApiError } from '../../lib/api';

/** The API limits each administrator to 5 temporary-password reissues per hour and answers 429 beyond that. */
export function reissueErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return 'You have reissued 5 temporary passwords in the last hour. Please try again later.';
  return defaultErrorMessage(error);
}
