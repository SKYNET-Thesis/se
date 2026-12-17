import { useState } from 'react';
import { useReveal } from '../home/useReveal';
import { PREVIOUS_RELEASES_URL, buildInstallCommand, desktopRequirements, formatMiB } from '../../data/desktop-release';
import { useLatestDesktopRelease } from '../../data/useLatestDesktopRelease';

export type InstallTab = 'apps' | 'command-line' | 'guide';

const TABS: Array<{ id: InstallTab; label: string }> = [
  { id: 'apps', label: 'Apps' }, { id: 'command-line', label: 'Command Line' }, { id: 'guide', label: 'Installation Guide' },
];

function CommandBlock({ label, command, enabled }: { label: string; command: string; enabled: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(command); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); } };
  return <div className="mt-5">
    <p className="text-xs font-medium text-[var(--v2-text)]">{label}</p>
    <div className="mt-2 flex items-start gap-2">
      <pre className="v2-mono min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all border border-[var(--v2-line-strong)] bg-[var(--v2-graphite-2)] p-3 text-xs text-[var(--v2-soft)]"><code>{command}</code></pre>
      <button type="button" disabled={!enabled} onClick={() => void copy()} aria-label={`Copy command: ${label}`} className="inline-flex min-h-11 shrink-0 items-center border border-[var(--v2-line-strong)] px-3 text-xs font-medium text-[var(--v2-text)] disabled:cursor-not-allowed disabled:text-[var(--v2-muted)]">{copied ? 'Copied' : 'Copy'}</button>
    </div>
  </div>;
}

function moveTabFocus(event: React.KeyboardEvent<HTMLDivElement>, current: InstallTab, setTab: (tab: InstallTab) => void) {
  const currentIndex = TABS.findIndex((item) => item.id === current);
  const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (!direction) return;
  event.preventDefault();
  const next = TABS[(currentIndex + direction + TABS.length) % TABS.length];
  setTab(next.id);
  document.getElementById(`install-tab-${next.id}`)?.focus();
}

/** Same source as /download: the latest published, stable GitHub Release. Linux x86_64 only. */
export function DesktopDownloadChapter() {
  const reveal = useReveal<HTMLElement>(0.15);
  const [tab, setTab] = useState<InstallTab>('apps');
  const state = useLatestDesktopRelease();
  const release = state.status === 'ready' ? state.release : null;
  const deb = release?.artifacts.find((a) => a.packageType === 'DEB');
  const appImage = release?.artifacts.find((a) => a.packageType === 'AppImage');

  return (
    <section id="v2-download" ref={reveal} aria-labelledby="v2-download-title" className="v2-anchor v2-reveal relative z-10 border-t border-[var(--v2-line)] px-[var(--v2-margin)] py-[var(--v2-section)]">
      <div className="mx-auto max-w-[1400px]">
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="v2-mono text-[12px] uppercase tracking-[0.16em] text-[var(--v2-teal)]">Quick Start</p>
            <h2 id="v2-download-title" data-reveal className="v2-display mt-4 text-[var(--v2-head)] font-medium">Download VISTA Desktop</h2>
          </div>
          <p data-reveal className="max-w-[46ch] text-[15px] leading-6 text-[var(--v2-muted)]">VISTA Lab Station for Linux x86_64, for Instructors and Operators who run the SO-101. Students use the VISTA web LMS and need no download.</p>
        </div>

        <div className="mt-10 flex flex-wrap gap-2 border-b border-[var(--v2-line-strong)]" role="tablist" aria-label="Installation options" onKeyDown={(event) => moveTabFocus(event, tab, setTab)}>
          {TABS.map((item) => (
            <button key={item.id} id={`install-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls="install-panel" tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)}
              className={`min-h-11 border-b-2 px-4 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--v2-teal)] ${tab === item.id ? 'border-[var(--v2-teal)] text-[var(--v2-text)]' : 'border-transparent text-[var(--v2-muted)] hover:text-[var(--v2-text)]'}`}>
              {item.label}
            </button>
          ))}
        </div>

        <div id="install-panel" role="tabpanel" aria-labelledby={`install-tab-${tab}`} className="pt-7">
          {tab === 'apps' && <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <article className="relative flex min-h-[244px] flex-col border border-[var(--v2-teal)]/70 bg-[var(--v2-graphite)] p-5">
              <h3 className="text-lg font-medium text-[var(--v2-text)]">Linux (x86_64)</h3>
              <p className="v2-mono mt-4 text-xs text-[var(--v2-soft)]" data-testid="chapter-version">{release ? `Ubuntu / Debian · .deb · v${release.version}` : 'Ubuntu / Debian · .deb'}</p>
              {release && deb && <p className="v2-mono mt-1 text-xs text-[var(--v2-soft)]">{formatMiB(deb.sizeBytes)} · {new Date(release.publishedAt).toISOString().slice(0, 10)}</p>}
              <p className="mt-2 text-sm leading-5 text-[var(--v2-muted)]">VISTA Lab Station: the Desktop app for Instructors and Operators (not required for students).</p>
              <div className="mt-auto pt-6">
                {deb
                  ? <div className="flex flex-wrap gap-2">
                      <a href={deb.url} download className="inline-flex min-h-11 flex-1 items-center justify-center border border-[var(--v2-teal)] bg-[var(--v2-teal)]/10 px-4 text-sm font-medium text-[var(--v2-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--v2-teal)]">Download DEB</a>
                      {appImage && <a href={appImage.url} download className="inline-flex min-h-11 items-center justify-center border border-[var(--v2-line-strong)] px-4 text-sm font-medium text-[var(--v2-text)]">AppImage</a>}
                    </div>
                  : <><button type="button" disabled aria-describedby="unavailable-linux" className="inline-flex min-h-11 w-full items-center justify-center border border-[var(--v2-line-strong)] bg-[var(--v2-graphite-2)] px-4 text-sm font-medium text-[var(--v2-muted)] disabled:cursor-not-allowed">{state.status === 'loading' ? 'Checking latest release…' : 'Download unavailable'}</button>
                    {state.status === 'none' && <p id="unavailable-linux" className="mt-2 text-xs text-[var(--v2-muted)]">No stable release is published yet.</p>}</>}
              </div>
            </article>
            <article className="flex min-h-[244px] flex-col justify-between border border-[var(--v2-line-strong)] bg-[var(--v2-graphite)] p-5">
              <div>
                <h3 className="text-lg font-medium text-[var(--v2-text)]">Previous releases</h3>
                <p className="mt-2 text-sm leading-5 text-[var(--v2-muted)]">Older versions and release notes are on GitHub.</p>
              </div>
              <a href={PREVIOUS_RELEASES_URL} className="inline-flex min-h-11 items-center justify-center border border-[var(--v2-line-strong)] px-4 text-sm font-medium text-[var(--v2-text)]">View previous releases</a>
            </article>
          </div>}
          {tab === 'command-line' && <div className="max-w-3xl border border-[var(--v2-line-strong)] bg-[var(--v2-graphite)] p-5 md:p-7">
            <h3 className="text-base font-medium">Command-line installation (Linux x86_64)</h3>
            {deb
              ? <>
                  <p className="mt-3 text-sm text-[var(--v2-muted)]">Downloads the file, checks its SHA-256 (the install stops if it does not match), then installs it with apt.</p>
                  <CommandBlock label="Download, verify and install" command={buildInstallCommand(deb)} enabled />
                  <p className="mt-4 text-xs text-[var(--v2-muted)]">SHA-256: <code className="v2-mono break-all text-[var(--v2-text)]">{deb.sha256}</code></p>
                </>
              : <p className="mt-3 text-sm text-[var(--v2-muted)]" role="status">{state.status === 'loading' ? 'Checking the latest release…' : 'The command appears here once a stable release is published.'}</p>}
          </div>}
          {tab === 'guide' && <div className="max-w-3xl space-y-6 border border-[var(--v2-line-strong)] bg-[var(--v2-graphite)] p-5 text-sm leading-6 text-[var(--v2-muted)] md:p-7">
            <h3 className="text-base font-medium text-[var(--v2-text)]">Installation guide</h3>
            <div><h4 className="font-medium text-[var(--v2-text)]">System requirements</h4><ul className="mt-2 list-disc space-y-1 pl-5">
              <li>{desktopRequirements.platform}</li>
              <li>{desktopRequirements.note}</li>
              <li>Internet access for the download and for APT to fetch dependencies.</li>
            </ul></div>
            <div><h4 className="font-medium text-[var(--v2-text)]">Steps</h4><ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Copy the command from the Command Line tab and run it in a terminal.</li>
              <li>Launch “VISTA Lab Station” from the application menu.</li>
              <li>Sign in with your Instructor or Operator account; assignments, grading and evidence stay in the VISTA web app.</li>
            </ol></div>
          </div>}
        </div>
      </div>
    </section>
  );
}
