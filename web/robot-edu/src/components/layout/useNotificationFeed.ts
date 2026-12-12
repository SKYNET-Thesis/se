import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { ApiError, notificationApi, type ApiNotificationPage } from '../../lib/api';
import { toItem, type NotificationItem } from '../../queries/notificationModel';

export type NotificationView = NotificationItem;
export interface NotificationState {
  /** False when the server has no notification store for this deployment (503): no bell is shown rather than an empty promise. */
  available: boolean;
  items: NotificationItem[];
  unread: number;
  loading: boolean;
  /** True once the first page has really arrived (the baseline for toasts: what existed before is history, not news). */
  ready: boolean;
  error: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  readOne: (id: string) => void;
  readAll: () => void;
}

const POLL_MS = 30_000;
export const notificationKeys = { all: (userId: string | undefined) => ['notifications', userId ?? 'anonymous'] as const };
type Cache = InfiniteData<ApiNotificationPage, string | null>;

/**
 * The one source for the bell, the popover and the toasts: the server's own notification list for this person. It refreshes every 30 s and when the
 * window regains focus, so a second tab, or a notification written meanwhile, shows up without a reload. Reading is stored on the server first
 * (the cache moves at once, and rolls back if the server refuses).
 */
export function useNotificationFeed(): NotificationState {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? ''; const userId = session?.user.id;
  const queryClient = useQueryClient(); const key = notificationKeys.all(userId);
  const query = useInfiniteQuery({
    queryKey: key, enabled: Boolean(token && userId), initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => notificationApi.list(token, { cursor: pageParam }), getNextPageParam: (last) => last.nextCursor,
    refetchInterval: POLL_MS, refetchOnWindowFocus: true, staleTime: 2_000,
    retry: (count, error) => !(error instanceof ApiError && [401, 403, 503].includes(error.status)) && count < 2,
  });
  const patch = (update: (page: ApiNotificationPage) => ApiNotificationPage) => queryClient.setQueryData<Cache>(key, (data) => (data ? { ...data, pages: data.pages.map(update) } : data));
  const readOneMutation = useMutation({
    mutationFn: (id: string) => notificationApi.markRead(id, token),
    onMutate: async (id) => { await queryClient.cancelQueries({ queryKey: key }); const before = queryClient.getQueryData<Cache>(key); const now = new Date().toISOString();
      const wasUnread = before?.pages.some((page) => page.items.some((item) => item.id === id && item.readAt === null));
      patch((page) => ({ ...page, unreadCount: wasUnread ? Math.max(0, page.unreadCount - 1) : page.unreadCount, items: page.items.map((item) => (item.id === id && !item.readAt ? { ...item, readAt: now } : item)) })); return { before }; },
    onError: (_error, _id, context) => { if (context?.before) queryClient.setQueryData(key, context.before); },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: key }); },
  });
  const readAllMutation = useMutation({
    mutationFn: () => notificationApi.markAllRead(token),
    onMutate: async () => { await queryClient.cancelQueries({ queryKey: key }); const before = queryClient.getQueryData<Cache>(key); const now = new Date().toISOString();
      patch((page) => ({ ...page, unreadCount: 0, items: page.items.map((item) => (item.readAt ? item : { ...item, readAt: now })) })); return { before }; },
    onError: (_error, _vars, context) => { if (context?.before) queryClient.setQueryData(key, context.before); },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: key }); },
  });

  const items = useMemo(() => (query.data?.pages ?? []).flatMap((page) => page.items).map(toItem), [query.data]);
  const unread = query.data?.pages[0]?.unreadCount ?? 0;
  const unavailable = query.error instanceof ApiError && query.error.status === 503;
  const { mutate: readOneMutate } = readOneMutation; const { mutate: readAllMutate } = readAllMutation;
  const readOne = useCallback((id: string) => readOneMutate(id), [readOneMutate]);
  const readAll = useCallback(() => readAllMutate(), [readAllMutate]);
  const { fetchNextPage } = query;
  const loadMore = useCallback(() => { void fetchNextPage(); }, [fetchNextPage]);
  return { available: Boolean(token) && !unavailable, items, unread, loading: query.isPending && query.fetchStatus !== 'idle', ready: query.isSuccess, error: query.isError && !unavailable, hasMore: Boolean(query.hasNextPage), loadingMore: query.isFetchingNextPage, loadMore, readOne, readAll };
}
