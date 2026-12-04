// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Blockly from 'blockly';
import { BlocklyCanvas } from './BlocklyCanvas';

/** F13: the real Blockly workspace, not a mock, must refuse every user editing path when read-only. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const saved = { blocks: { languageVersion: 0, blocks: [{ type: 'text', id: 'block-1', x: 20, y: 20, fields: { TEXT: 'submitted' } }] } };

describe('BlocklyCanvas read-only enforcement (F13)', () => {
  let container: HTMLDivElement; let root: Root;
  beforeEach(() => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe = vi.fn(); disconnect = vi.fn(); };
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const mount = (readOnly: boolean) => {
    let workspace: Blockly.WorkspaceSvg | undefined;
    act(() => { root.render(<BlocklyCanvas initialState={saved} readOnly={readOnly} onReady={(ready) => { workspace = ready; }} />); });
    if (!workspace) throw new Error('Blockly did not mount');
    return workspace;
  };
  const blockOf = (workspace: Blockly.WorkspaceSvg) => {
    const block = workspace.getBlockById('block-1');
    if (!block) throw new Error('The saved block was not loaded');
    return block;
  };
  /** Whether Blockly would act on a keyboard shortcut with this block focused. */
  const allows = (name: string, workspace: Blockly.WorkspaceSvg) => {
    const shortcut = Blockly.ShortcutRegistry.registry.getRegistry()[name];
    return shortcut.preconditionFn?.(workspace, { focusedNode: blockOf(workspace) });
  };

  it('lets an open attempt be edited (control for the assertions below)', () => {
    const workspace = mount(false);
    const block = blockOf(workspace);
    expect(block.isMovable()).toBe(true);
    expect(block.isDeletable()).toBe(true);
    expect(block.isEditable()).toBe(true);
    expect(allows('delete', workspace)).toBe(true);
    expect(allows('cut', workspace)).toBe(true);
    expect(allows('undo', workspace)).toBe(true);
    expect(allows('redo', workspace)).toBe(true);
    expect(allows('duplicate', workspace)).toBe(true);
    // put something on the clipboard, so a refused paste in the read-only case is not just an empty clipboard
    const registry = Blockly.ShortcutRegistry.registry.getRegistry();
    act(() => { registry.copy.callback?.(workspace, new KeyboardEvent('keydown'), registry.copy, { focusedNode: blockOf(workspace) }); });
    expect(allows('paste', workspace)).toBe(true);
    expect(workspace.getToolbox()).toBeTruthy();
  });

  it('shows the saved blocks without a toolbox, trashcan, moving, deleting or field editing', () => {
    const workspace = mount(true);
    const block = blockOf(workspace);
    expect(block.getFieldValue('TEXT')).toBe('submitted');
    expect(workspace.isReadOnly()).toBe(true);
    expect(block.isMovable()).toBe(false);
    expect(block.isDeletable()).toBe(false);
    expect(block.isEditable()).toBe(false);
    expect(workspace.getToolbox()).toBeFalsy();
    expect(workspace.getFlyout()).toBeFalsy();
    expect(workspace.trashcan).toBeFalsy();
  });

  it.each(['delete', 'cut', 'paste', 'undo', 'redo', 'duplicate'])('refuses the %s shortcut when read-only', (name) => {
    const workspace = mount(true);
    expect(Blockly.ShortcutRegistry.registry.getRegistry()[name]).toBeDefined();
    expect(allows(name, workspace)).toBe(false);
  });
});
