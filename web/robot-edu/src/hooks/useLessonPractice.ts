import { useEffect, useState } from 'react';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { progressionApi, type ApiLessonPractice } from '../lib/api';

/** The practical template of a lesson activity (Guided Practice opened from a Lesson). Idle without an activity id; a refusal (locked, not enrolled) is an error, never retried. */
export function useLessonPractice(activityId: string) {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [state, setState] = useState<{ key: string; data: ApiLessonPractice | null; error: unknown }>({ key: '', data: null, error: null });
  const key = activityId && token ? activityId : '';
  useEffect(() => {
    if (!key) return;
    let alive = true;
    progressionApi.activityPractice(key, token).then((data) => { if (alive) setState({ key, data, error: null }); }).catch((error) => { if (alive) setState({ key, data: null, error }); });
    return () => { alive = false; };
  }, [key, token]);
  const settled = state.key === key && key !== '';
  return { data: settled ? state.data : null, error: settled ? state.error : null, isError: settled && state.error !== null, isPending: Boolean(key) && !settled };
}
