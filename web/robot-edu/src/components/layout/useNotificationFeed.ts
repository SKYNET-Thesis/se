import { useQueries, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { instructorApi, learnerApi } from '../../lib/api';
import { baseline, markRead, markSeen, useNotificationRecord } from '../../lib/notificationStore';
import { studentNotifications, teacherNotifications, type NotificationEvent } from '../../queries/notificationModel';
import { studentLearningKeys } from '../../queries/studentLearningQueries';
import { teacherLearningKeys } from '../../queries/teacherLearningQueries';

export interface NotificationView extends NotificationEvent { read: boolean }
export interface NotificationState {
  /** Null when this role has no notification source at all: no bell is shown. */
  events: NotificationView[] | null;
  unread: number;
  loading: boolean;
  error: boolean;
  emptyText: string;
  readOne: (id: string) => void;
  readAll: () => void;
  /** Ids the person has not yet been told about, for toasts. Empty until the inbox has been built once. */
  fresh: NotificationView[];
  acknowledge: (ids: string[]) => void;
}

/**
 * One source of truth for the bell, the popover and the toasts. Students see their assignments, deadlines and grades; instructors see
 * submissions awaiting review. Roles without an existing API source (operator, school admin) get no bell rather than invented items.
 */
export function useNotificationFeed(): NotificationState {
  const { session, sessionRevision } = useSupabaseSession() as ReturnType<typeof useSupabaseSession> & { sessionRevision?: number };
  const { role } = useRole();
  const token = session?.access_token ?? '';
  const userId = session?.user.id;
  const student = role === 'student';
  const teacher = role === 'teacher' || role === 'teaching_assistant';
  const learning = useQuery({ queryKey: studentLearningKeys.list(userId, sessionRevision ?? 0), queryFn: () => learnerApi.myLearning(token), enabled: Boolean(token && student), staleTime: 30_000, refetchInterval: 60_000 });
  const rooms = useQuery({ queryKey: teacherLearningKeys.teachingClassrooms, queryFn: () => instructorApi.teachingClassrooms(token), enabled: Boolean(token && teacher), staleTime: 30_000 });
  const roomList = useMemo(() => rooms.data ?? [], [rooms.data]);
  const submissions = useQueries({ queries: roomList.map((room) => ({ queryKey: teacherLearningKeys.submissions(room.id), queryFn: () => instructorApi.submissions(room.id, token), enabled: Boolean(token && teacher), staleTime: 30_000, refetchInterval: 60_000, retry: false })) });
  const record = useNotificationRecord(userId);

  const feed = useMemo(() => {
    if (student) return studentNotifications(learning.data);
    if (teacher) return teacherNotifications(roomList, submissions.map((query) => query.data));
    return null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student, teacher, learning.data, roomList, ...submissions.map((query) => query.data)]);
  const loaded = student ? learning.data !== undefined : teacher ? rooms.data !== undefined && submissions.every((query) => !query.isPending) : false;
  const loading = student ? learning.isPending : teacher ? rooms.isPending || submissions.some((query) => query.isPending) : false;
  const error = student ? learning.isError : teacher ? rooms.isError || submissions.some((query) => query.isError) : false;

  useEffect(() => {
    if (userId && feed && loaded) baseline(userId, feed.events.filter((event) => event.historic).map((event) => event.id), feed.events.map((event) => event.id));
  }, [userId, feed, loaded]);

  const events = useMemo<NotificationView[] | null>(() => (feed ? feed.events.map((event) => ({ ...event, read: record.read.includes(event.id) })) : null), [feed, record.read]);
  const unread = events?.filter((event) => !event.read).length ?? 0;
  const fresh = useMemo(() => (record.baselined && events ? events.filter((event) => !event.read && !record.seen.includes(event.id)) : []), [record, events]);
  const readOne = useCallback((id: string) => { if (userId) markRead(userId, [id]); }, [userId]);
  const readAll = useCallback(() => { if (userId && events) markRead(userId, events.map((event) => event.id)); }, [userId, events]);
  const acknowledge = useCallback((ids: string[]) => { if (userId) markSeen(userId, ids); }, [userId]);
  return { events, unread, loading, error, emptyText: feed?.emptyText ?? '', readOne, readAll, fresh, acknowledge };
}
