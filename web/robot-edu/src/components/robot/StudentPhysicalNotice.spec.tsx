// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { STUDENT_PHYSICAL_NOTICE, STUDENT_PHYSICAL_RUN_UI } from '../../lib/studentPhysical';
import { StudentPhysicalNotice } from './StudentPhysicalNotice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// PR-S1: a student never starts the robot from the Web. The controls are hidden by default and the notice says who runs the robot.
describe('Student physical execution UI', () => {
  it('is OFF by default (a normal build has no student "Run on Robot")', () => {
    expect(STUDENT_PHYSICAL_RUN_UI).toBe(false);
  });

  it('the notice replaces the controls: no button, instructor demonstration explained', () => {
    const host = document.createElement('div'); document.body.appendChild(host);
    const root = createRoot(host);
    act(() => { root.render(<StudentPhysicalNotice />); });
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(host.textContent).toContain(STUDENT_PHYSICAL_NOTICE);
    expect(host.textContent).toMatch(/instructor/i);
    expect(host.textContent).not.toMatch(/Confirm & Execute|Run on Robot|Desktop/i);
    act(() => root.unmount()); host.remove();
  });
});
