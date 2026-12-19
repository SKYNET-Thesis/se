// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { pythonLanguage } from '@codemirror/lang-python';
import * as Blockly from 'blockly';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import golden from '../../lib/__fixtures__/blockly-python-golden.json';
import { blocklyToPython, type BlocklyState } from '../../lib/blocklyToPython';
import { registerVistaBlocks } from '../studio/blocklyConfig';
import { ContinueInPython } from './ContinueInPython';

const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const prior = actGlobal.IS_REACT_ACT_ENVIRONMENT;
actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { actGlobal.IS_REACT_ACT_ENVIRONMENT = prior; });

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../lib/pythonLabApi', () => ({ pythonLabApi: { list: mocks.list } }));

const PYTHON = 'robot.home()\n';
const assignments = [
  { classroomAssignmentId: 'py-1', title: 'Python practical', instructions: '', dueAt: null, classroomName: 'A', organizationId: 'o', maxAttempts: 3, language: 'python' },
  { classroomAssignmentId: 'bl-1', title: 'Blockly practical', instructions: '', dueAt: null, classroomName: 'A', organizationId: 'o', maxAttempts: 3, language: 'blockly' },
];

describe('generated Python', () => {
  it('every golden program parses as Python', () => {
    for (const v of golden.vectors) {
      if (!('python' in v) || !v.python) continue;
      const cursor = pythonLanguage.parser.parse(v.python).cursor();
      do expect(cursor.type.isError, `${v.name} at ${cursor.from}`).toBe(false); while (cursor.next());
    }
  });

  it('a block switched off the way the editor does it is not in the program', () => {
    registerVistaBlocks();
    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load({ blocks: { blocks: [{ type: 'so101_start', next: { block: { type: 'so101_gripper_open', next: { block: { type: 'so101_home' } } } } }] } }, ws);
    ws.getAllBlocks(false).find((b) => b.type === 'so101_gripper_open')!.setDisabledReason(true, 'MANUALLY_DISABLED');
    const result = blocklyToPython(Blockly.serialization.workspaces.save(ws) as BlocklyState);
    expect(result.ok && result.python).not.toContain('open_gripper');
    expect(result.ok && result.python).toContain('robot.home()');
    ws.dispose();
  });
});

describe('ContinueInPython', () => {
  let root: Root; let container: HTMLDivElement; let at = '';
  const Where = () => { const l = useLocation(); at = l.pathname + l.search; return null; };
  const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement;
  const click = async (label: string) => { await act(async () => { button(label).click(); }); };
  const choose = async (value: string) => {
    await act(async () => {
      const select = document.querySelector('[data-testid="continue-target"]') as HTMLSelectElement;
      select.value = value; select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  beforeEach(async () => {
    localStorage.clear(); at = ''; mocks.list.mockResolvedValue([]);
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<MemoryRouter initialEntries={['/blockly-lab']}><ContinueInPython python={PYTHON} token="t" assignments={assignments} /><Where /></MemoryRouter>); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; vi.clearAllMocks(); });

  it('copies the generated program', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });   // other specs define it non-writable; a shared navigator must not break assign
    await click('Copy Python');
    expect(writeText).toHaveBeenCalledWith(PYTHON);
    expect(container.textContent).toContain('Copied.');
  });

  it('opens the practice workspace with the program; only Python assignments are offered', async () => {
    await click('Continue in Python');
    expect(Array.from(document.querySelectorAll('option')).map((o) => o.value)).toEqual(['', 'py-1']);
    await click('Open in Python Lab');
    expect(at).toBe('/python-lab');
    expect(localStorage.getItem('vista.pythonLab.draft.v1')).toBe(PYTHON);
  });

  it('never replaces a saved draft without asking, and can keep it', async () => {
    localStorage.setItem('vista.pythonLab.draft.v1.py-1', 'my work');
    await click('Continue in Python'); await choose('py-1'); await click('Open in Python Lab');
    expect(document.querySelector('[data-testid="continue-conflict"]')).not.toBeNull();
    expect(at).toBe('/blockly-lab');
    await click('Keep my saved code');
    expect(localStorage.getItem('vista.pythonLab.draft.v1.py-1')).toBe('my work');
    expect(at).toBe('/python-lab?assignment=py-1');
  });

  it('treats an unsubmitted run as saved work and replaces it only after confirmation', async () => {
    mocks.list.mockResolvedValue([{ source: 'ran earlier', assignmentContext: { classroomAssignmentId: 'py-1' }, submission: null }]);
    await click('Continue in Python'); await choose('py-1'); await click('Open in Python Lab');
    expect(localStorage.getItem('vista.pythonLab.draft.v1.py-1')).toBeNull();
    await click('Replace with block Python');
    expect(localStorage.getItem('vista.pythonLab.draft.v1.py-1')).toBe(PYTHON);
    expect(localStorage.getItem('vista.pythonLab.draft.v1')).toBeNull();
  });

  it('writes nothing when the saved work cannot be checked', async () => {
    mocks.list.mockRejectedValue(new Error('offline'));
    await click('Continue in Python'); await choose('py-1'); await click('Open in Python Lab');
    expect(at).toBe('/blockly-lab');
    expect(localStorage.length).toBe(0);
  });
});
