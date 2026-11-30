// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanonicalCurriculumEditor } from './CanonicalCurriculumEditor';
import { ApiError } from '../../lib/api';

vi.mock('../../components/authoring/QuizAuthoringPanel', () => ({ QuizAuthoringPanel: () => null }));

const api = vi.hoisted(() => ({ lessons: vi.fn(), updateLesson: vi.fn(), setLessonPrerequisites: vi.fn(), sections: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    catalogApi: { ...actual.catalogApi, lessons: api.lessons, updateLesson: api.updateLesson, setLessonPrerequisites: api.setLessonPrerequisites },
    curriculumApi: { ...actual.curriculumApi, sections: api.sections },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 8000, interval: 25 });

const course = { id: 'course-c1', title: 'Robotics Fundamentals', description: null, status: 'published' as const };
// Course 1 keeps its learning items in the application, not in learning_sections.
const moduleOne = {
  id: 'l1', title: 'Meet Your Robot', ordinal: 1,
  content: {
    courseOverview: { label: 'Course 1' }, summary: 'Identify safe robot-lab behavior.', robotConcept: 'Joints move the arm.',
    conceptSections: [{ title: 'Robot Arm Anatomy & Joints', content: 'A base, joints, links and a gripper.' }, { title: 'Workspace & Camera View', content: 'Check the workspace first.' }],
  },
};
const moduleTwo = { id: 'l2', title: 'Move the Robot', ordinal: 2, content: { summary: 'Command a target position.' }, prerequisiteLessonIds: [] };

describe('Course Builder with the built-in Course 1 content', () => {
  let root: Root;
  let container: HTMLDivElement;
  const actions = { current: null as null | { openPreview: () => void } };
  const render = async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <CanonicalCurriculumEditor course={course} token="token" embedded actionsRef={actions as never} />
        </QueryClientProvider>,
      );
    });
  };
  const click = async (label: RegExp, selector = 'button') => {
    const item = await waitFor(() => {
      const found = Array.from(container.ownerDocument.querySelectorAll<HTMLElement>(selector)).find((el) => label.test(el.getAttribute('aria-label') ?? el.textContent ?? ''));
      if (!found) throw new Error(`No control matches ${label}`);
      return found;
    });
    await act(async () => { item.click(); });
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.values(api).forEach((mock) => mock.mockReset());
    api.lessons.mockResolvedValue([moduleOne, moduleTwo]);
    api.sections.mockRejectedValue(new ApiError(409, 'Course 1 uses the legacy activity adapter.'));
    api.updateLesson.mockResolvedValue({});
    api.setLessonPrerequisites.mockResolvedValue({});
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('shows the learning items learners see, read-only, instead of an empty course', async () => {
    await render();
    await waitFor(() => expect(container.textContent).toContain('Robot Arm Anatomy & Joints'));
    expect(container.textContent).toContain('A base, joints, links and a gripper.');
    expect(container.textContent).toContain('Safety');
    expect(container.textContent).toContain('built-in');
    expect(container.textContent).toContain('read-only');
    expect(container.textContent).not.toContain('No lessons in this module');
    expect(Array.from(container.querySelectorAll('button')).some((b) => /add (lesson|activity|video|reading|quiz)/i.test(b.textContent ?? ''))).toBe(false);
    expect(api.sections).not.toHaveBeenCalled();
  });

  it('does not request or offer authored lessons in Curriculum Structure', async () => {
    await render();
    await click(/Structure & Publishing/, '[role="tab"]');
    await click(/Meet Your Robot/, '[role="button"], button');
    await waitFor(() => expect(container.textContent).toContain('Built-in content'));
    expect(container.textContent).not.toContain('No lessons yet');
    expect(api.sections).not.toHaveBeenCalled();
  });

  it('previews the modules of the built-in course, not an empty course', async () => {
    await render();
    await waitFor(() => expect(container.textContent).toContain('Robot Arm Anatomy & Joints'));
    await act(async () => { actions.current?.openPreview(); });
    await waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Meet Your Robot'));
  });

  it('does not offer to reorder the modules of the built-in course, whose content follows their order', async () => {
    await render();
    await click(/Structure & Publishing/, '[role="tab"]');
    const move = await waitFor(() => {
      const found = container.querySelector('button[aria-label="Move Meet Your Robot down"]') as HTMLButtonElement | null;
      if (!found) throw new Error('module row not rendered');
      return found;
    });
    expect(move.disabled).toBe(true);
    const edit = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Edit') as HTMLButtonElement;
    expect(edit.disabled).toBe(false);
  });
});
