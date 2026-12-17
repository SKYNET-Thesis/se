// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopDownloadChapter } from './DesktopDownloadChapter';

vi.mock('../home/useReveal', () => ({ useReveal: () => ({ current: null }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHA = '09c5bf87b82a5bdf1e3ff25ee2c29ee1b59a34792ceb9adcd2d4b39eac009e0c';
const BASE = 'https://github.com/leduc121/vista_lab/releases/download/v1.0.0/';
const published = {
  tag_name: 'v1.0.0', draft: false, prerelease: false, published_at: '2026-12-18T01:00:00Z', body: 'notes',
  assets: [{ name: 'VISTA.Lab.Station-1.0.0-amd64.deb', size: 136650930, digest: `sha256:${SHA}`, browser_download_url: `${BASE}VISTA.Lab.Station-1.0.0-amd64.deb` }],
};

describe('DesktopDownloadChapter', () => {
  let container: HTMLDivElement; let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
  async function render(response: unknown, ok = true) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok, json: async () => response }));
    await act(async () => { root.render(<DesktopDownloadChapter />); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  }
  const openTab = (label: string) => act(() => [...container.querySelectorAll('[role="tab"]')].find((b) => b.textContent === label)!.dispatchEvent(new MouseEvent('click', { bubbles: true })));

  it('shows only Linux x86_64 from the latest published release: version, size, link, no Windows/macOS/Coming Soon', async () => {
    await render(published);
    expect(container.querySelectorAll('article')).toHaveLength(2); // Linux + previous releases
    expect(container.querySelector('[data-testid="chapter-version"]')?.textContent).toContain('v1.0.0');
    expect(container.textContent).toContain('130.3 MiB');
    expect(container.querySelector('a[download]')?.getAttribute('href')).toBe(`${BASE}VISTA.Lab.Station-1.0.0-amd64.deb`);
    expect(container.textContent).not.toMatch(/Windows|macOS|Coming Soon|0\.1\./i);
    expect(container.querySelector('a[href="https://github.com/leduc121/vista_lab/releases"]')).not.toBeNull();
  });

  it('shows the same install command and SHA-256 as /download, with a working Copy button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await render(published); openTab('Command Line');
    const code = container.querySelector('pre code')?.textContent ?? '';
    expect(code).toContain(`curl -fL "${BASE}VISTA.Lab.Station-1.0.0-amd64.deb" -o vista-lab-station.deb &&`);
    expect(code).toContain(`echo "${SHA}  vista-lab-station.deb" | sha256sum -c - &&`);
    expect(code).toContain('sudo apt install ./vista-lab-station.deb');
    await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent === 'Copy')?.click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith(code);
  });

  it('offers no download and no command while there is no stable release (draft or error)', async () => {
    for (const [response, ok] of [[{ ...published, draft: true }, true], [{ message: 'Not Found' }, false]] as const) {
      await render(response, ok);
      expect(container.querySelector('a[download]')).toBeNull();
      expect([...container.querySelectorAll('button[disabled]')].map((b) => b.textContent)).toEqual(['Download unavailable']);
      openTab('Command Line');
      expect(container.querySelector('pre')).toBeNull();
      act(() => root.unmount()); root = createRoot(container);
    }
  });

  it('switches installation tabs, keeps the navigation anchor and moves tab selection with the keyboard', async () => {
    await render(published);
    openTab('Installation Guide');
    expect(container.textContent).toContain('System requirements');
    expect(container.querySelector('#v2-download')).toBeTruthy();
    const selected = container.querySelector('[role="tab"][aria-selected="true"]')!;
    act(() => selected.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(container.querySelector('#install-tab-command-line')?.getAttribute('aria-selected')).toBe('true');
  });
});
