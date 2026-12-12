// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodingStudioModes, CodingStudioRedirect, type CodingMode } from './CodingStudioModes';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

function Where() { const { pathname, search } = useLocation(); return <p>{pathname + search}</p>; }
const open = (url: string, element: JSX.Element) => act(() => root.render(
  <MemoryRouter key={url} initialEntries={[url]}><Routes><Route path="/coding-studio" element={<CodingStudioRedirect />} /><Route path="*" element={<>{element}<Where /></>} /></Routes></MemoryRouter>));
const switcher = (mode: CodingMode) => <CodingStudioModes mode={mode} />;

describe('Coding Studio', () => {
  it('opens Blockly first, then the mode used last, and keeps the lesson context', () => {
    open('/coding-studio?lessonRef=A', <span />);
    expect(container.textContent).toBe('/blockly-lab?lessonRef=A');
    open('/python-lab', switcher('python'));
    open('/coding-studio?lessonRef=B', <span />);
    expect(container.textContent).toBe('/python-lab?lessonRef=B');
  });

  it('switches between the two lab routes in practice and keeps the query', () => {
    open('/blockly-lab?lessonRef=A', switcher('blockly'));
    const links = Array.from(container.querySelectorAll('a'));
    expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['Blockly', '/blockly-lab?lessonRef=A', 'page'], ['Python', '/python-lab?lessonRef=A', null]]);
  });

  it('offers no switch inside an assignment and does not remember it', () => {
    open('/python-lab?assignment=ca-1', switcher('python'));
    expect(container.querySelector('nav')).toBeNull();
    open('/coding-studio', <span />);
    expect(container.textContent).toBe('/blockly-lab');
  });
});
