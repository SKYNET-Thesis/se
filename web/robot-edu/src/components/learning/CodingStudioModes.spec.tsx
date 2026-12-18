// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodingStudioRedirect } from './CodingStudioModes';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

function Where() { const { pathname, search } = useLocation(); return <p>{pathname + search}</p>; }

describe('Coding Studio', () => {
  it('is only a menu: an old /coding-studio link opens Blockly and keeps the query', () => {
    act(() => root.render(<MemoryRouter initialEntries={['/coding-studio?lessonRef=A']}><Routes><Route path="/coding-studio" element={<CodingStudioRedirect />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>));
    expect(container.textContent).toBe('/blockly-lab?lessonRef=A');
  });
});
