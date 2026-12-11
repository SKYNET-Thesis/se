// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadPage } from './DownloadPage';
import { desktopRelease, detectDesktopArchitecture, detectDesktopOS, isSafePublicDownloadUrl } from '../data/desktop-release';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('DownloadPage', () => {
  it('detects desktop platforms while excluding mobile devices and unknown architecture hints', () => {
    expect(detectDesktopOS('Windows NT 10.0', 'Win32')).toBe('windows');
    expect(detectDesktopOS('Macintosh; Intel Mac OS X', 'MacIntel')).toBe('macos');
    expect(detectDesktopOS('X11; Linux x86_64', 'Linux x86_64')).toBe('linux');
    expect(detectDesktopOS('iPhone; CPU iPhone OS 18_0 like Mac OS X', 'iPhone')).toBe('unknown');
    expect(detectDesktopOS('Macintosh; Intel Mac OS X', 'MacIntel', 5)).toBe('unknown');
    expect(detectDesktopOS('Linux; Android 14', 'Linux armv8l')).toBe('unknown');
    expect(detectDesktopArchitecture('', 'Linux')).toBe('unknown');
    expect(detectDesktopArchitecture('arm', 'Linux')).toBe('unknown');
    expect(detectDesktopArchitecture('arm64', 'Linux')).toBe('arm64');
    expect(detectDesktopArchitecture('x86', 'Linux', '64')).toBe('x64');
  });

  it('accepts only clean HTTPS artifact URLs', () => {
    expect(isSafePublicDownloadUrl('https://downloads.example.test/vista.AppImage')).toBe(true);
    expect(isSafePublicDownloadUrl('http://downloads.example.test/vista.AppImage')).toBe(false);
    expect(isSafePublicDownloadUrl('https://user:secret@downloads.example.test/vista.AppImage')).toBe(false);
    expect(isSafePublicDownloadUrl('https://downloads.example.test/vista.AppImage?token=secret')).toBe(false);
  });

  it('uses the checksums of the locally verified 0.1.1 Linux artifacts without inventing public URLs', () => {
    expect(desktopRelease.version).toBe('0.1.1');
    expect(desktopRelease.previousReleasesUrl).toBe('https://github.com/leduc121/vista_lab/releases');
    const linux = desktopRelease.artifacts.filter((artifact) => artifact.os === 'linux' && artifact.availability === 'release-candidate');
    expect(linux.map((artifact) => artifact.sha256)).toEqual([
      '9a83dca09df7bdece0e6d91f036a782e11690b03ff554a46df511b917a4e91d1',
      '7d1b910575bc8663061426e4d22f167fceb50da99dace98a26905646bb16b452',
    ]);
    expect(linux.every((artifact) => artifact.artifactUrl === null)).toBe(true);
  });

  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render() {
    await act(async () => {
      root.render(<DownloadPage />);
      await Promise.resolve();
    });
  }

  it('shows all desktop operating systems and starts with safe unavailable artifacts', async () => {
    await render();
    expect(container.textContent).toContain('Download VISTA Lab Station');
    for (const platform of ['macOS', 'Windows', 'Linux']) {
      expect(container.querySelector(`[data-platform="${platform.toLowerCase()}"]`)).not.toBeNull();
    }
    expect(container.querySelectorAll('a[download]')).toHaveLength(0);
    expect(container.textContent).toContain('Coming soon');
  });

  it('says the Desktop app is for Instructors and Operators, and has no student Lab return link', async () => {
    window.history.replaceState({}, '', `/download?returnTo=${encodeURIComponent('/my-learning/7fef64a0-04be-44fb-9fa2-c42cf949f865')}`);
    await render();
    expect(container.querySelector('[data-testid="desktop-audience"]')?.textContent).toMatch(/Instructors and Operators.*Students do not need it/);
    expect(container.querySelector('header a[href*="my-learning"]')).toBeNull(); // the old "back to the assigned Lab" link is gone
    expect(container.querySelector('header a[href="/"]')).not.toBeNull();
    expect(container.textContent).not.toMatch(/student Simulation Lab|assigned Lab/i);
    window.history.replaceState({}, '', '/');
  });

  it('selects desktop OS after mount and preserves manual selection', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      platform: 'Linux x86_64',
      userAgentData: { platform: 'Linux', getHighEntropyValues: vi.fn().mockResolvedValue({ architecture: 'x86' }) },
    });
    await render();
    const linux = container.querySelector<HTMLButtonElement>('[data-platform="linux"]');
    expect(linux?.getAttribute('aria-pressed')).toBe('true');
    const windows = container.querySelector<HTMLButtonElement>('[data-platform="windows"]');
    act(() => windows?.click());
    expect(windows?.getAttribute('aria-pressed')).toBe('true');
    expect(linux?.getAttribute('aria-pressed')).toBe('false');
  });

  it('does not classify mobile systems as desktop Linux or macOS', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14)', platform: 'Linux armv8l' });
    await render();
    expect(container.querySelector('[data-platform="linux"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(container.textContent).toContain('Choose an operating system');
  });

  it('does not show an installer command until its endpoint and installer source are verified', async () => {
    await render();
    act(() => container.querySelector<HTMLButtonElement>('[data-platform="linux"]')?.click());
    expect(container.textContent).not.toContain('VISTA Quick Install');
    expect(container.textContent).not.toContain('curl -fsSL');
    expect(container.querySelector('button[aria-label="Copy installer command"]')).toBeNull();
    expect(container.querySelector('a[href*="install-linux.sh"]')).toBeNull();
  });

  it('does not show a Linux command while Windows or macOS is selected', async () => {
    await render();
    for (const platform of ['windows', 'macos']) {
      act(() => container.querySelector<HTMLButtonElement>(`[data-platform="${platform}"]`)?.click());
      expect(container.textContent).not.toContain('VISTA Quick Install');
      expect(container.textContent).not.toContain('curl -fsSL');
    }
  });
});
