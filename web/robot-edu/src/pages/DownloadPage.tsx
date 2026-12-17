import { useEffect, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { LATEST_RELEASE_API, PREVIOUS_RELEASES_URL, buildInstallCommand, desktopRequirements, formatMiB, parseLatestRelease, type DesktopRelease } from '../data/desktop-release';

type LoadState = { status: 'loading' } | { status: 'ready'; release: DesktopRelease } | { status: 'none' };

export function DownloadPage() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(LATEST_RELEASE_API, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => { const release = parseLatestRelease(json); setState(release ? { status: 'ready', release } : { status: 'none' }); })
      .catch(() => { if (!controller.signal.aborted) setState({ status: 'none' }); });
    return () => controller.abort();
  }, []);

  const release = state.status === 'ready' ? state.release : null;
  const deb = release?.artifacts.find((a) => a.packageType === 'DEB');
  const appImage = release?.artifacts.find((a) => a.packageType === 'AppImage');
  const command = deb ? buildInstallCommand(deb) : '';

  async function copy() {
    try { await navigator.clipboard.writeText(command); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { /* the command stays selectable */ }
  }

  return (
    <main className="min-h-screen bg-white text-[#141519]">
      <div className="mx-auto max-w-[1440px] px-5 pb-20 pt-10 sm:px-8 lg:px-16 lg:pt-16">
        <header className="flex flex-wrap items-center justify-between gap-5 border-b border-[#E1E1E4] pb-7">
          <div className="flex min-w-0 items-center gap-3">
            <a href="/" aria-label="VISTA home" className="text-sm font-semibold tracking-[0.12em]">VISTA</a>
            <span aria-hidden="true" className="h-5 w-px bg-[#E1E1E4]" />
            <span className="text-sm text-[#475467]">Lab Station</span>
          </div>
          <a href="/" className="text-sm font-medium text-[#475467] underline decoration-[#d0d0d4] underline-offset-4 hover:text-[#141519]">Back to VISTA</a>
        </header>

        <section aria-labelledby="download-title" className="pt-12 sm:pt-16">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <h1 id="download-title" className="max-w-none text-[clamp(2.5rem,5vw,3.5rem)] font-medium leading-[1.08] tracking-[-0.04em]">Download VISTA Lab Station</h1>
            <a href={PREVIOUS_RELEASES_URL} className="rounded-full bg-[#F6F6F8] px-5 py-3 text-sm font-medium text-[#475467] transition-colors hover:bg-[#ECECEF] hover:text-[#141519]">View previous releases</a>
          </div>
          <p className="mt-6 max-w-[68ch] text-[15px] leading-6 text-[#475467]" data-testid="desktop-audience">VISTA Lab Station is for Instructors and Operators who run the SO-101 robot. Students do not need it: they learn, program, simulate and submit on the VISTA web LMS.</p>
        </section>

        <section aria-labelledby="app-title" className="pb-10 pt-10" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="app-title" className="text-[30px] font-medium tracking-[-0.025em]">Linux (x86_64)</h2>
            {release && <span data-testid="release-version" className="rounded-full bg-[#E8F0FE] px-3 py-1 text-xs font-medium text-[#2455A5]">Version {release.version}</span>}
          </div>

          {state.status === 'loading' && <p className="mt-6 text-sm text-[#667085]">Looking for the latest release…</p>}
          {state.status === 'none' && <p className="mt-6 text-sm text-[#667085]" data-testid="no-release">No stable release is published yet. Check back soon, or see the previous releases.</p>}

          {release && deb && (
            <>
              <div className="mt-6 flex flex-wrap gap-3">
                <a href={deb.url} download data-testid="download-deb" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-[#151619] px-5 text-sm font-semibold text-white"><Download className="h-4 w-4" aria-hidden="true" />Download Ubuntu/Debian (.deb)</a>
                {appImage && <a href={appImage.url} download data-testid="download-appimage" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-[#F6F6F8] px-5 text-sm font-semibold text-[#25262b]"><Download className="h-4 w-4" aria-hidden="true" />Download AppImage</a>}
              </div>

              <dl className="mt-8 grid max-w-[900px] gap-x-8 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
                <dt className="text-[#667085]">Version</dt><dd>{release.version}</dd>
                <dt className="text-[#667085]">Released</dt><dd>{new Date(release.publishedAt).toISOString().slice(0, 10)}</dd>
                {release.artifacts.map((a) => (
                  <div key={a.packageType} className="contents">
                    <dt className="text-[#667085]">{a.packageType === 'DEB' ? '.deb' : 'AppImage'} size</dt><dd>{formatMiB(a.sizeBytes)}</dd>
                    <dt className="text-[#667085]">{a.packageType === 'DEB' ? '.deb' : 'AppImage'} SHA-256</dt><dd><code className="break-all font-mono text-xs" data-testid={`sha-${a.packageType}`}>{a.sha256}</code></dd>
                  </div>
                ))}
              </dl>

              <div className="mt-10 max-w-[900px]">
                <div className="flex items-center justify-between">
                  <h3 className="font-medium">Install via Terminal</h3>
                  <button type="button" onClick={copy} aria-label="Copy install command" className="inline-flex min-h-9 items-center gap-2 rounded-md bg-[#F6F6F8] px-3 text-xs font-medium text-[#25262b] hover:bg-[#ECECEF]">
                    {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="mt-1 text-sm text-[#667085]">Downloads the file, checks its SHA-256 (the install stops if it does not match), then installs it with apt.</p>
                <pre data-testid="install-command" className="mt-3 overflow-x-auto rounded-md bg-[#151619] p-4 font-mono text-xs leading-6 text-[#E6E6EA]">{command}</pre>
              </div>

              {release.notes.trim() && (
                <details className="mt-8 max-w-[900px] text-sm text-[#475467]" data-testid="release-notes">
                  <summary className="w-fit cursor-pointer underline decoration-[#d0d0d4] underline-offset-4">Release notes</summary>
                  <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm leading-6">{release.notes}</pre>
                </details>
              )}
            </>
          )}
        </section>

        <section aria-labelledby="requirements-title" className="border-b border-[#E1E1E4] py-7">
          <h2 id="requirements-title" className="text-lg font-medium">System requirements</h2>
          <p className="mt-2 text-[15px] leading-6 text-[#475467]">{desktopRequirements.platform}</p>
          <p className="mt-1 text-sm text-[#667085]">{desktopRequirements.note}</p>
        </section>
      </div>
    </main>
  );
}
