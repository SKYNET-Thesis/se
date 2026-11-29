import { useEffect, useState } from 'react';
import { Apple, Check, Copy, Laptop, MonitorDown, Terminal } from 'lucide-react';
import { desktopRelease, detectDesktopArchitecture, detectDesktopOS, isSafePublicDownloadUrl, type DesktopArchitecture, type DesktopOS } from '../data/desktop-release';

const PLATFORMS: Array<{ id: Exclude<DesktopOS, 'unknown'>; label: string; Icon: typeof Apple }> = [
  { id: 'macos', label: 'macOS', Icon: Apple },
  { id: 'windows', label: 'Windows', Icon: MonitorDown },
  { id: 'linux', label: 'Linux', Icon: Terminal },
];
interface UserAgentDataLike {
  platform?: string;
  architecture?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ platform?: string; architecture?: string; bitness?: string }>;
}

function readBrowserHints(): { os: DesktopOS; architecture: DesktopArchitecture; uaData?: UserAgentDataLike } {
  if (typeof navigator === 'undefined') return { os: 'unknown' as DesktopOS, architecture: 'unknown' as DesktopArchitecture };
  const uaData = (navigator as Navigator & { userAgentData?: UserAgentDataLike }).userAgentData;
  return {
    os: detectDesktopOS(navigator.userAgent, `${navigator.platform} ${uaData?.platform ?? ''}`, navigator.maxTouchPoints),
    architecture: detectDesktopArchitecture(uaData?.architecture ?? '', navigator.platform),
    uaData,
  };
}

export function DownloadPage() {
  const initial = readBrowserHints();
  const [selectedOS, setSelectedOS] = useState<DesktopOS>(initial.os);
  const [architecture, setArchitecture] = useState<DesktopArchitecture>(initial.architecture);
  const [manuallySelected, setManuallySelected] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    const hints = readBrowserHints();
    if (!hints.uaData?.getHighEntropyValues) return () => { active = false; };
    void hints.uaData.getHighEntropyValues(['platform', 'architecture', 'bitness']).then((values) => {
      if (!active) return;
      setArchitecture(detectDesktopArchitecture(values.architecture ?? '', navigator.platform, values.bitness ?? ''));
      if (!manuallySelected) {
        setSelectedOS(detectDesktopOS(navigator.userAgent, `${navigator.platform} ${values.platform ?? ''}`, navigator.maxTouchPoints));
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [manuallySelected]);

  const candidates = desktopRelease.artifacts.filter((artifact) => artifact.os === selectedOS);
  const copyInstallerCommand = async () => {
    if (!desktopRelease.installerCommandVerified) return;
    try {
      await navigator.clipboard.writeText(desktopRelease.proposedInstallerCommand);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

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
            <a href={desktopRelease.previousReleasesUrl} className="rounded-full bg-[#F6F6F8] px-5 py-3 text-sm font-medium text-[#475467] transition-colors hover:bg-[#ECECEF] hover:text-[#141519]">View previous releases</a>
          </div>

          <div className="mt-10 flex flex-wrap gap-2" role="group" aria-label="Operating system">
            {PLATFORMS.map(({ id, label, Icon }) => {
              const active = selectedOS === id;
              return (
                <button key={id} type="button" data-platform={id} aria-pressed={active} onClick={() => { setManuallySelected(true); setSelectedOS(id); }} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#151619] ${active ? 'border-[#151619] bg-[#151619] text-white' : 'border-[#D5D5D9] bg-white text-[#25262b] hover:bg-[#f7f7f8]'}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />{label}
                </button>
              );
            })}
          </div>

          <div className="mt-8 min-h-10 text-sm text-[#475467]" aria-live="polite">
            {selectedOS === 'unknown' ? 'Choose an operating system to view release availability.' : manuallySelected ? `Showing ${PLATFORMS.find((platform) => platform.id === selectedOS)?.label}. You can switch platforms at any time.` : `Detected ${PLATFORMS.find((platform) => platform.id === selectedOS)?.label}. You can switch platforms at any time.`}
          </div>
        </section>

        <section aria-labelledby="app-title" className="pb-10 pt-2">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="app-title" className="text-[30px] font-medium tracking-[-0.025em]">VISTA Lab Station</h2>
            <span className="rounded-full bg-[#E8F0FE] px-3 py-1 text-xs font-medium text-[#2455A5]">Version {desktopRelease.version} · release candidate</span>
          </div>
          <p className="mt-3 max-w-[68ch] text-[15px] leading-6 text-[#475467]">This candidate has not been approved for public distribution. Download links will be enabled after release review and publication.</p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {(selectedOS === 'macos' ? [
              { arch: 'arm64' as const, label: 'Apple Silicon' },
              { arch: 'x64' as const, label: 'Intel' },
            ] : selectedOS === 'windows' ? [
              { arch: 'x64' as const, label: 'x64' },
              { arch: 'arm64' as const, label: 'ARM64' },
            ] : selectedOS === 'linux' ? [
              { arch: 'x64' as const, label: 'x64' },
              { arch: 'arm64' as const, label: 'ARM64' },
            ] : []) .map(({ arch, label }) => {
              const candidate = candidates.filter((artifact) => artifact.architecture === arch);
              const isCandidate = candidate.some((artifact) => artifact.availability === 'release-candidate');
              const availableArtifacts = candidate.filter((artifact) => artifact.availability === 'available' && isSafePublicDownloadUrl(artifact.artifactUrl));
              const isRecommended = architecture === arch && availableArtifacts.length > 0;
              return (
                <div key={arch} className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E1E1E4] py-5">
                  <div>
                    <h3 className="font-medium">{selectedOS === 'macos' ? `Download for ${label}` : `Download for ${label}`}</h3>
                    <p className="mt-1 text-sm text-[#667085]">{isCandidate ? `${candidate.map((artifact) => artifact.packageType).join(' and ')} · release candidate` : 'No verified public artifact'}</p>
                  </div>
                  {availableArtifacts.length > 0 ? <div className="flex flex-wrap gap-2">{availableArtifacts.map((artifact, index) => <a key={artifact.packageType} href={artifact.artifactUrl ?? undefined} download className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-5 text-sm font-semibold ${isRecommended && index === 0 ? 'bg-[#151619] text-white' : 'bg-[#F6F6F8] text-[#595b62]'}`}><Laptop className="h-4 w-4" aria-hidden="true" />Download for {label} · {artifact.packageType}</a>)}</div> : <button type="button" disabled aria-disabled="true" className="inline-flex min-h-11 min-w-40 cursor-not-allowed items-center justify-center gap-2 rounded-md bg-[#F6F6F8] px-5 text-sm font-semibold text-[#595b62]"><Laptop className="h-4 w-4" aria-hidden="true" />{isCandidate ? 'Coming soon' : 'Unavailable'}</button>}
                </div>
              );
            })}
            {selectedOS === 'unknown' && <p className="col-span-full text-sm text-[#667085]">Choose an operating system to see its download options.</p>}
          </div>
          {selectedOS === 'linux' && <p className="mt-4 text-sm text-[#667085]">The Linux x64 candidate includes both AppImage and DEB packages. Neither is publicly downloadable yet.</p>}
          {candidates.some((artifact) => artifact.availability === 'release-candidate') && <details className="mt-5 text-sm text-[#667085]">
            <summary className="w-fit cursor-pointer underline decoration-[#d0d0d4] underline-offset-4">Candidate package metadata</summary>
            <ul className="mt-3 grid gap-3">
              {candidates.filter((artifact) => artifact.availability === 'release-candidate').map((artifact) => <li key={`${artifact.architecture}-${artifact.packageType}`} className="border-l-2 border-[#E1E1E4] pl-3">
                <p className="font-medium text-[#25262b]">{artifact.architecture} · {artifact.packageType} · {artifact.sizeBytes === undefined ? 'size unknown' : `${(artifact.sizeBytes / 1024 / 1024).toFixed(1)} MiB`}</p>
                <code className="mt-1 block break-all font-mono text-xs">SHA-256: {artifact.sha256}</code>
              </li>)}
            </ul>
          </details>}
        </section>

        <section aria-labelledby="requirements-title" className="border-b border-[#E1E1E4] py-7">
          <h2 id="requirements-title" className="text-lg font-medium">Minimum Requirements</h2>
          <p className="mt-2 text-[15px] leading-6 text-[#475467]">{selectedOS === 'unknown' ? 'Choose an operating system to view verified requirements.' : desktopRelease.minimumRequirements[selectedOS]}</p>
        </section>

        {selectedOS === 'linux' && <section aria-labelledby="quick-install-title" className="pt-9">
          <h2 id="quick-install-title" className="text-[30px] font-medium tracking-[-0.025em]">VISTA Quick Install</h2>
          <p className="mt-3 max-w-[72ch] text-[15px] leading-6 text-[#475467]">Install VISTA Lab Station directly from your terminal. The installer checks your system and guides you through each optional setup step.</p>
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-[#E1E1E4] bg-[#F6F6F8] px-4 py-4 sm:px-5">
            <code className="min-w-0 flex-1 overflow-x-auto font-mono text-sm text-[#475467]">{desktopRelease.proposedInstallerCommand}</code>
            <button type="button" aria-label="Copy installer command" disabled={!desktopRelease.installerCommandVerified} onClick={() => void copyInstallerCommand()} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#D5D5D9] px-3 text-sm font-medium text-[#595b62] disabled:cursor-not-allowed disabled:opacity-60">
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="mt-3 text-sm text-[#667085]">Not published: the HTTPS endpoint and installer source are not verified yet. Do not run this command until release approval.</p>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-[#667085]"><span>Installer source is not publicly available yet.</span></div>
        </section>}
      </div>
    </main>
  );
}
