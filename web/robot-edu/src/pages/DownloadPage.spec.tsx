// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadPage } from './DownloadPage';
import { buildInstallCommand, parseLatestRelease } from '../data/desktop-release';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHA_DEB = '09c5bf87b82a5bdf1e3ff25ee2c29ee1b59a34792ceb9adcd2d4b39eac009e0c';
const SHA_APP = 'a'.repeat(64);
const BASE = 'https://github.com/leduc121/vista_lab/releases/download/v1.0.0/';
function release(over: Record<string, unknown> = {}) {
  return {
    tag_name: 'v1.0.0', draft: false, prerelease: false, published_at: '2026-12-18T01:00:00Z', body: '# VISTA Lab Station 1.0.0\n- one sign-in',
    assets: [
      { name: 'VISTA.Lab.Station-1.0.0-amd64.deb', size: 136650930, digest: `sha256:${SHA_DEB}`, browser_download_url: `${BASE}VISTA.Lab.Station-1.0.0-amd64.deb` },
      { name: 'SHA256SUMS', size: 848, digest: `sha256:${'b'.repeat(64)}`, browser_download_url: `${BASE}SHA256SUMS` },
    ],
    ...over,
  };
}

describe('parseLatestRelease', () => {
  it('accepts a published stable release with a verifiable .deb', () => {
    const r = parseLatestRelease(release());
    expect(r?.version).toBe('1.0.0');
    expect(r?.artifacts.map((a) => a.packageType)).toEqual(['DEB']);
    expect(r?.artifacts[0].sha256).toBe(SHA_DEB);
  });
  it('lists the AppImage only when it is an official, digest-carrying asset, after the .deb', () => {
    const withApp = release({ assets: [
      { name: 'VISTA.Lab.Station-1.0.0-x86_64.AppImage', size: 5, digest: `sha256:${SHA_APP}`, browser_download_url: `${BASE}VISTA.Lab.Station-1.0.0-x86_64.AppImage` },
      ...release().assets,
    ] });
    expect(parseLatestRelease(withApp)?.artifacts.map((a) => a.packageType)).toEqual(['DEB', 'AppImage']);
  });
  it('refuses drafts, pre-releases, candidate tags, missing digests, foreign hosts and a missing .deb', () => {
    expect(parseLatestRelease(release({ draft: true }))).toBeNull();
    expect(parseLatestRelease(release({ prerelease: true }))).toBeNull();
    expect(parseLatestRelease(release({ tag_name: 'v1.1.0-rc.1' }))).toBeNull();
    expect(parseLatestRelease(release({ assets: [{ ...release().assets[0], digest: null }] }))).toBeNull();
    expect(parseLatestRelease(release({ assets: [{ ...release().assets[0], browser_download_url: 'https://evil.example/VISTA.Lab.Station-1.0.0-amd64.deb' }] }))).toBeNull();
    expect(parseLatestRelease(release({ assets: [{ ...release().assets[0], browser_download_url: `${BASE}VISTA.Lab.Station-1.0.0-amd64.deb?x=1` }] }))).toBeNull();
    expect(parseLatestRelease(release({ assets: [release().assets[1]] }))).toBeNull();
    expect(parseLatestRelease(null)).toBeNull();
  });
  it('builds the install command from the public URL: download, verify SHA-256, then apt', () => {
    const cmd = buildInstallCommand(parseLatestRelease(release())!.artifacts[0]);
    expect(cmd.split('\n')).toEqual([
      `curl -fL "${BASE}VISTA.Lab.Station-1.0.0-amd64.deb" -o vista-lab-station.deb &&`,
      `echo "${SHA_DEB}  vista-lab-station.deb" | sha256sum -c - &&`,
      'sudo apt install ./vista-lab-station.deb',
    ]);
    expect(cmd).not.toMatch(/\/home\/|quangduc/);
  });
});

describe('DownloadPage', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  async function render(response: unknown, ok = true) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok, json: async () => response }));
    await act(async () => { root.render(<DownloadPage />); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  }

  it('shows only Linux x86_64: no macOS, Windows, ARM64 or Coming soon', async () => {
    await render(release());
    expect(container.textContent).toContain('Linux (x86_64)');
    expect(container.querySelector('[data-platform]')).toBeNull();
    expect(container.textContent).not.toMatch(/macOS|Windows|ARM64|Coming soon/i);
  });

  it('shows the latest published version, date, size, SHA-256, notes, the .deb as the main button and the previous-releases link', async () => {
    await render(release());
    expect(container.querySelector('[data-testid="release-version"]')?.textContent).toBe('Version 1.0.0');
    expect(container.textContent).toContain('2026-12-18');
    expect(container.textContent).toContain('130.3 MiB');
    expect(container.querySelector('[data-testid="sha-DEB"]')?.textContent).toBe(SHA_DEB);
    expect(container.querySelector<HTMLAnchorElement>('[data-testid="download-deb"]')?.href).toBe(`${BASE}VISTA.Lab.Station-1.0.0-amd64.deb`);
    expect(container.querySelector('[data-testid="download-appimage"]')).toBeNull();
    expect(container.querySelector('[data-testid="release-notes"]')?.textContent).toContain('one sign-in');
    expect(container.querySelector('a[href="https://github.com/leduc121/vista_lab/releases"]')?.textContent).toBe('View previous releases');
    expect(container.textContent).not.toContain('0.1.1');
  });

  it('shows the install command with a Copy button that copies exactly it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await render(release());
    const shown = container.querySelector('[data-testid="install-command"]')?.textContent ?? '';
    expect(shown).toContain('sha256sum -c -');
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Copy install command"]')?.click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith(shown);
  });

  it('offers no download while no stable release is published (draft, error or network failure)', async () => {
    for (const [response, ok] of [[release({ draft: true }), true], [{ message: 'Not Found' }, false]] as const) {
      await render(response, ok);
      expect(container.querySelector('[data-testid="no-release"]')).not.toBeNull();
      expect(container.querySelector('a[download]')).toBeNull();
      expect(container.querySelector('[data-testid="install-command"]')).toBeNull();
      act(() => root.unmount()); root = createRoot(container);
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await act(async () => { root.render(<DownloadPage />); await Promise.resolve(); await Promise.resolve(); });
    expect(container.querySelector('[data-testid="no-release"]')).not.toBeNull();
  });

  it('says the Desktop app is for Instructors and Operators', async () => {
    await render(release());
    expect(container.querySelector('[data-testid="desktop-audience"]')?.textContent).toMatch(/Instructors and Operators.*Students do not need it/);
    expect(container.querySelector('header a[href="/"]')).not.toBeNull();
  });
});
