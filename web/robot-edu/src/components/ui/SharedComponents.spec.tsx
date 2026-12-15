// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from './Alert';
import { Badge } from './Badge';
import { Button } from './Button';
import { Field } from './Field';
import { LoadingState } from './LoadingState';
import { Tabs } from './Tabs';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const had = 'IS_REACT_ACT_ENVIRONMENT' in g; const prior = g.IS_REACT_ACT_ENVIRONMENT;
g.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { if (had) g.IS_REACT_ACT_ENVIRONMENT = prior; else delete g.IS_REACT_ACT_ENVIRONMENT; });

let container: HTMLDivElement; let root: Root;
const render = async (ui: React.ReactNode) => { await act(async () => { root.render(ui); }); };
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

function TabsHarness() {
  const [v, setV] = useState('a');
  return <Tabs label="Demo" value={v} onChange={setV} items={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]} />;
}
const key = (el: Element, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });

describe('Button', () => {
  it('loading disables, marks aria-busy and does not fire click', async () => {
    const onClick = vi.fn();
    await render(<Button loading onClick={onClick}>Save</Button>);
    const b = container.querySelector('button')!;
    expect(b.disabled).toBe(true); expect(b.getAttribute('aria-busy')).toBe('true');
    b.click(); expect(onClick).not.toHaveBeenCalled();
  });
  it('is not aria-busy by default and defaults to type=button', async () => {
    await render(<Button>Go</Button>);
    const b = container.querySelector('button')!;
    expect(b.hasAttribute('aria-busy')).toBe(false); expect(b.type).toBe('button');
  });
});

describe('Field', () => {
  it('links the label, hint and error; an error is announced', async () => {
    await render(<Field label="Name" hint="Hint" error="Required">{(p) => <input {...p} />}</Field>);
    const input = container.querySelector('input')!;
    expect(container.querySelector('label')!.getAttribute('for')).toBe(input.id);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const err = container.querySelector('[role="alert"]')!;
    expect(err.textContent).toBe('Required'); expect(input.getAttribute('aria-describedby')).toBe(err.id);
  });
  it('marks required fields visually without polluting the accessible name', async () => {
    await render(<Field label="Name" required>{(p) => <input {...p} />}</Field>);
    expect(container.querySelector('label [aria-hidden]')?.textContent).toBe('*');
  });
});

describe('Badge / Alert / LoadingState', () => {
  it('Badge supports the info tone', async () => {
    await render(<Badge tone="info">FYI</Badge>);
    expect(container.querySelector('span')!.className).toContain('bg-info-soft');
  });
  it('Alert announces danger/warn as alert and info/ok as status', async () => {
    await render(<><Alert tone="danger" title="Failed">x</Alert><Alert tone="warn">w</Alert><Alert tone="info">i</Alert><Alert tone="ok">o</Alert></>);
    expect(container.querySelectorAll('[role="alert"]').length).toBe(2);
    expect(container.querySelectorAll('[role="status"]').length).toBe(2);
  });
  it('LoadingState is a polite status with its label', async () => {
    await render(<LoadingState label="Loading classes…" />);
    const s = container.querySelector('[role="status"]')!;
    expect(s.textContent).toContain('Loading classes…'); expect(s.getAttribute('aria-live')).toBe('polite');
  });
});

describe('Tabs counts', () => {
  it('shows a pill by default and plain muted text when asked', async () => {
    const items = [{ id: 'a', label: 'A', count: 3 }];
    await render(<Tabs label="Demo" value="a" onChange={() => undefined} items={items} />);
    expect(container.querySelector('[role="tab"] span')?.className).toContain('bg-sunken');
    await render(<Tabs label="Demo" value="a" onChange={() => undefined} items={items} plainCounts />);
    const count = container.querySelector('[role="tab"] span');
    expect(count?.textContent).toBe('3');
    expect(count?.className).toContain('text-ink-muted');
    expect(count?.className).not.toContain('bg-');
  });
});

describe('Tabs keyboard', () => {
  const tabs = () => Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'));
  it('arrows wrap, Home/End jump, roving tabindex follows selection', async () => {
    await render(<TabsHarness />);
    await key(tabs()[0], 'ArrowLeft'); // wraps to last
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true'); expect(document.activeElement).toBe(tabs()[2]);
    await key(tabs()[2], 'Home');
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
    await key(tabs()[0], 'End');
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
  });
});
