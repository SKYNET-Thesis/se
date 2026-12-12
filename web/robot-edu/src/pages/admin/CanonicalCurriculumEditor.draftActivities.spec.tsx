// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanonicalCurriculumEditor } from './CanonicalCurriculumEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ lessons: vi.fn(), sections: vi.fn(), setSectionStatus: vi.fn(), setActivityStatus: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, catalogApi: { ...actual.catalogApi, lessons: api.lessons }, curriculumApi: { ...actual.curriculumApi, sections: api.sections, setSectionStatus: api.setSectionStatus, setActivityStatus: api.setActivityStatus } };
});

const course = { id: 'course-1', title: 'Robotics', description: 'D', status: 'draft' };
type Status = 'draft' | 'published';
const NOTICE = 'still draft and hidden from students.';

describe('CanonicalCurriculumEditor: draft activities after publishing a lesson (F11)', () => {
  let root: Root; let host: HTMLDivElement; let lessonStatus: Status; let title: string; let activities: { id: string; title: string; type: string; ordinal: number; required: boolean; status: Status }[];

  const setup = (statuses: Status[]) => { activities = statuses.map((status, i) => ({ id: `a${i + 1}`, title: `Activity ${i + 1}`, type: 'reading', ordinal: i + 1, required: true, status })); };
  const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 2)); }); };
  const click = async (match: (b: HTMLButtonElement) => boolean) => { const target = Array.from(document.querySelectorAll('button')).find(match); if (!target) throw new Error('button not found'); await act(async () => { target.click(); }); await flush(); };
  const named = (label: string) => (b: HTMLButtonElement) => b.textContent?.trim() === label;
  const bulkButton = () => Array.from(document.querySelectorAll('button')).find(named('Publish these activities'));
  const text = () => host.textContent ?? '';
  const publishLesson = async () => {
    const label = `Publish ${title}`;
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CanonicalCurriculumEditor course={course} token="token" initialViewMode="structure" /></QueryClientProvider>); });
    await flush(); await click(named('Intro'));
    await click((b) => b.getAttribute('aria-label') === label);
  };

  beforeEach(() => {
    lessonStatus = 'draft'; title = 'Basics';
    api.lessons.mockResolvedValue([{ id: 'l1', title: 'Intro', ordinal: 1 }, { id: 'l2', title: 'Next module', ordinal: 2 }]);
    api.sections.mockImplementation(async (moduleId: string) => (moduleId !== 'l1' ? [] : [
      { id: 's1', title, ordinal: 1, status: lessonStatus, learning_activities: activities.map((a) => ({ ...a })) },
      { id: 's2', title: 'Other', ordinal: 2, status: 'draft', learning_activities: [] },
    ]));
    api.setSectionStatus.mockImplementation(async (_id: string, _t: string, status: Status) => { lessonStatus = status; return {}; });
    api.setActivityStatus.mockImplementation(async (id: string, _t: string, status: Status) => { activities = activities.map((a) => (a.id === id ? { ...a, status } : a)); return {}; });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.resetAllMocks(); });

  it('says only that the lesson was published when no activity is draft', async () => {
    setup(['published']);
    await publishLesson();
    expect(text()).toContain('Lesson “Basics” published.');
    expect(text()).not.toContain(NOTICE);
    expect(bulkButton()).toBeUndefined();
  });

  it('counts the draft activities and publishes nothing on its own', async () => {
    setup(['draft', 'published', 'draft']);
    await publishLesson();
    expect(text()).toContain(`Lesson “Basics” published. 2 activities are ${NOTICE}`);
    expect(bulkButton()).toBeDefined();
    expect(api.setActivityStatus).not.toHaveBeenCalled();
  });

  it('uses the singular for one draft activity', async () => {
    setup(['draft']);
    await publishLesson();
    expect(text()).toContain('Lesson “Basics” published. 1 activity is still draft and hidden from students.');
  });

  it('publishes the drafts one after another on click and reports each', async () => {
    setup(['draft', 'published', 'draft']);
    await publishLesson();
    let finishFirst: () => void = () => undefined;
    const succeed = api.setActivityStatus.getMockImplementation()!;
    api.setActivityStatus.mockImplementationOnce((...args) => new Promise((resolve) => { finishFirst = () => resolve(succeed(...args)); }));
    await click(named('Publish these activities'));
    expect(api.setActivityStatus.mock.calls.map((c) => c[0])).toEqual(['a1']);   // the next one waits
    await act(async () => { finishFirst(); }); await flush();
    expect(api.setActivityStatus.mock.calls).toEqual([['a1', 'token', 'published'], ['a3', 'token', 'published']]);
    expect(text()).toContain('Activity 1 — published');
    expect(text()).toContain('Activity 3 — published');
    expect(text()).not.toContain(NOTICE);
    expect(bulkButton()).toBeUndefined();
  });

  it('shows the server reason for a failure and still publishes the others', async () => {
    setup(['draft', 'draft', 'draft']);
    await publishLesson();
    const succeed = api.setActivityStatus.getMockImplementation()!;
    api.setActivityStatus.mockImplementation(async (...args) => { if (args[0] === 'a2') throw new Error('The linked assignment has no questions.'); return succeed(...args); });
    await click(named('Publish these activities'));
    expect(text()).toContain('Activity 1 — published');
    expect(text()).toContain('Activity 2 — not published: The linked assignment has no questions.');
    expect(text()).toContain('Activity 3 — published');
    expect(text()).toContain('1 activity is still draft and hidden from students.');
    expect(bulkButton()).toBeDefined();
  });

  it('drops the notice when the lesson is unpublished again', async () => {
    setup(['draft']);
    await publishLesson();
    await click((b) => b.getAttribute('aria-label') === 'Unpublish Basics');
    expect(text()).not.toContain(NOTICE);
    expect(text()).toContain('Lesson “Basics” unpublished.');
  });

  it('does not repeat "Lesson" when the title already starts with it', async () => {
    setup(['draft']); title = 'Lesson 1.1: Meet the SO-101';
    await publishLesson();
    expect(text()).toContain('Lesson 1.1: Meet the SO-101 published. 1 activity is still draft');
    expect(text()).not.toContain('Lesson “Lesson');
  });

  it('keeps the notice while its own lesson is selected and dismisses it on another lesson', async () => {
    setup(['draft']);
    await publishLesson();
    await click(named('Basics'));
    expect(text()).toContain(NOTICE);
    await click(named('Other'));
    expect(text()).not.toContain(NOTICE);
    await click(named('Basics'));
    expect(text()).not.toContain(NOTICE);   // dismissed, not merely hidden
  });

  it('dismisses a plain publish notice on another lesson', async () => {
    setup(['published']);
    await publishLesson();
    await click(named('Other'));
    expect(text()).not.toContain('Lesson “Basics” published.');
  });

  it('dismisses the notice when another module is selected', async () => {
    setup(['draft']);
    await publishLesson();
    await click(named('Next module'));
    await click(named('Intro'));
    expect(text()).not.toContain(NOTICE);
  });

  it('does not bring a dismissed report back when a bulk publish finishes later', async () => {
    setup(['draft']);
    await publishLesson();
    let finish: () => void = () => undefined;
    api.setActivityStatus.mockImplementationOnce(() => new Promise((_, reject) => { finish = () => reject(new Error('Too late.')); }));
    await click(named('Publish these activities'));
    await click(named('Other'));
    await act(async () => { finish(); }); await flush();
    expect(text()).not.toContain('Too late.');
    expect(text()).not.toContain(NOTICE);
  });

  it('stops reporting a failure once the activity is published from its own row', async () => {
    setup(['draft', 'draft']);
    await publishLesson();
    const succeed = api.setActivityStatus.getMockImplementation()!;
    api.setActivityStatus.mockImplementation(async () => { throw new Error('Not ready.'); });
    await click(named('Basics'));
    await click(named('Publish these activities'));
    expect(text()).toContain('Activity 1 — not published: Not ready.');
    api.setActivityStatus.mockImplementation(succeed);
    await click((b) => b.getAttribute('aria-label') === 'Publish Activity 1 · reading');
    expect(text()).toContain('Activity 1 — published');
    expect(text()).toContain('Activity 2 — not published: Not ready.');
  });

  it('names the published lesson and counts its drafts while another lesson is selected', async () => {
    setup(['draft', 'published', 'draft']);
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CanonicalCurriculumEditor course={course} token="token" initialViewMode="structure" /></QueryClientProvider>); });
    await flush(); await click(named('Intro')); await click(named('Other'));
    await click((b) => b.getAttribute('aria-label') === 'Publish Basics');
    expect(text()).toContain(`Lesson “Basics” published. 2 activities are ${NOTICE}`);
    await click(named('Publish these activities'));
    expect(api.setActivityStatus.mock.calls.map((c) => c[0])).toEqual(['a1', 'a3']);
  });

  it('says it could not check, instead of implying no drafts, when reloading the lesson fails', async () => {
    setup(['draft']);
    const publish = api.setSectionStatus.getMockImplementation()!;
    api.setSectionStatus.mockImplementation(async (...args) => { api.sections.mockRejectedValue(new Error('Network down.')); return publish(...args); });
    await publishLesson();
    expect(text()).toContain('Lesson “Basics” published. Could not check it for draft activities.');
  });
});
