// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EditorView } from '@uiw/react-codemirror';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PythonEditor } from './PythonEditor';

const SOURCE = `# ${'a'.repeat(320)}\nrobot.move_joint("shoulder_pan", ${Array(60).fill('1').join(' + ')}, 2)\n    # indented\n`;

describe('PythonEditor soft wrapping', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('wraps on screen without putting a single character into the program', async () => {
    const onChange = vi.fn();
    await act(async () => { root.render(<PythonEditor value={SOURCE} onChange={onChange} />); });
    const content = container.querySelector('.cm-content') as HTMLElement;
    expect(content.classList.contains('cm-lineWrapping')).toBe(true);
    const view = EditorView.findFromDOM(content)!;
    expect(view.state.doc.toString()).toBe(SOURCE);
    expect(view.state.doc.lines).toBe(SOURCE.split('\n').length);
    expect(onChange).not.toHaveBeenCalled();
    // An edit reports exactly the document plus what was typed.
    await act(async () => { view.dispatch({ changes: { from: view.state.doc.length, insert: 'robot.home()' }, userEvent: 'input.type' }); });
    expect(onChange).toHaveBeenLastCalledWith(`${SOURCE}robot.home()`, expect.anything());
  });
});
