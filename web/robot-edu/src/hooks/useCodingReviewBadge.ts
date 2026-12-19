import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError } from '../lib/api';
import { codingStudioApi } from '../lib/codingStudioApi';

const POLL_MS = 30_000;
export const codingReviewBadgeKey = (userId: string | undefined) => ['coding-review-badge', userId ?? 'anonymous'] as const;

/**
 * How many Coding Studio requests still wait for this Instructor's decision (the badge on the menu). It is the server's own count: it refreshes every 30 s and when the
 * window regains focus, so a submission sent while this person was elsewhere shows up without a reload. A server without Coding Studio (503) or a role without
 * the permission simply shows no badge. A review action refreshes it at once through `useRefreshCodingReviewBadge`.
 */
export function useCodingReviewBadge(): number {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? ''; const userId = session?.user.id;
  const key = codingReviewBadgeKey(userId);
  const query = useQuery({
    queryKey: key, enabled: Boolean(token && userId), queryFn: () => codingStudioApi.pendingReviewCount(token),
    refetchInterval: POLL_MS, refetchOnWindowFocus: true, staleTime: 2_000,
    retry: (count, error) => !(error instanceof ApiError && [401, 403, 404, 503].includes(error.status)) && count < 2,
  });
  return query.data?.pending ?? 0;
}

/** For pages that change the count (a review decision): refresh the menu badge now instead of waiting for the next poll. */
export function useRefreshCodingReviewBadge(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => { void queryClient.invalidateQueries({ queryKey: ['coding-review-badge'] }); }, [queryClient]);
}
