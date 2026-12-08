// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@uiw/react-codemirror';
import { startCompletion, completionStatus } from '@codemirror/autocomplete';
import { PythonEditor } from './PythonEditor';

// PR-W6: the editor shows syntax and robot.* colours and offers robot.* completions, without ever touching the source it was given.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const SOURCE = '# start\nrobot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\nrobot.wait(1)\n';

describe('PythonEditor colours and completion (W6)', () => {
  it('shows the starter code unchanged, with line numbers, and marks the real robot commands', async () => {
    const onChange = vi.fn();
    await act(async () => { root.render(<PythonEditor value={SOURCE} onChange={onChange} />); }); await flush();
    expect(container.querySelector('.cm-content')!.textContent).toContain('robot.move_joint("shoulder_pan", 30, 2)');
    expect(container.querySelector('.cm-gutters')).not.toBeNull();
    expect([...container.querySelectorAll('.cm-robot-api')].map((e) => e.textContent)).toEqual(['robot.home', 'robot.move_joint', 'robot.wait']);
    expect(onChange).not.toHaveBeenCalled(); // loading, highlighting and completion setup never edit the source
  });

  it('a read-only viewer (submitted source, generated Python) is coloured but offers no completion and is not editable', async () => {
    await act(async () => { root.render(<PythonEditor value={SOURCE} readOnly testId="viewer" />); }); await flush();
    expect(container.querySelectorAll('.cm-robot-api').length).toBe(3);
    const view = EditorView.findFromDOM(container.querySelector('.cm-content') as HTMLElement)!;
    expect(view.state.readOnly).toBe(true);
    const at = view.state.doc.length; view.dispatch({ changes: { from: at, insert: 'robot.' }, selection: { anchor: at + 6 } }); startCompletion(view); await flush();
    expect(completionStatus(view.state)).toBe(null);
  });
});
