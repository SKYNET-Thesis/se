/**
 * VISTA Lab Station download metadata.
 *
 * Nothing about a version is hardcoded here: the Download page reads the latest *published, stable* GitHub Release of the
 * public repository at run time (drafts and pre-releases are never returned by `/releases/latest`), so publishing a new
 * release updates the page without a Web deploy. Only Linux x86_64 is distributed.
 */
export const DESKTOP_REPO = 'leduc121/vista_lab';
export const LATEST_RELEASE_API = `https://api.github.com/repos/${DESKTOP_REPO}/releases/latest`;
export const PREVIOUS_RELEASES_URL = `https://github.com/${DESKTOP_REPO}/releases`;
const DOWNLOAD_PREFIX = `https://github.com/${DESKTOP_REPO}/releases/download/`;

export type DesktopPackageType = 'DEB' | 'AppImage';

export interface DesktopArtifact {
  packageType: DesktopPackageType;
  name: string;
  url: string;
  sizeBytes: number;
  sha256: string;
}

export interface DesktopRelease {
  version: string;
  publishedAt: string;
  notes: string;
  artifacts: readonly DesktopArtifact[];
}

export const desktopRequirements = {
  platform: 'Linux x86_64 (amd64): Ubuntu or Debian with apt. The .deb installs its own runtime libraries.',
  note: 'Minimum RAM and disk space have not been measured on a clean system.',
} as const;

export function isSafePublicDownloadUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

interface GithubAsset { name?: unknown; size?: unknown; digest?: unknown; browser_download_url?: unknown; state?: unknown }

/** Accepts only a published, stable release and only assets that are verifiable: pinned host, size and a SHA-256 digest. */
export function parseLatestRelease(raw: unknown): DesktopRelease | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; published_at?: unknown; body?: unknown; assets?: unknown };
  if (r.draft !== false || r.prerelease !== false) return null;
  const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
  const match = /^v(\d+\.\d+\.\d+)$/.exec(tag);
  if (!match) return null;
  const version = match[1];
  const published = typeof r.published_at === 'string' ? r.published_at : '';
  if (Number.isNaN(Date.parse(published))) return null;
  const artifacts: DesktopArtifact[] = [];
  for (const item of Array.isArray(r.assets) ? (r.assets as GithubAsset[]) : []) {
    const name = typeof item.name === 'string' ? item.name : '';
    const url = typeof item.browser_download_url === 'string' ? item.browser_download_url : '';
    const digest = typeof item.digest === 'string' ? /^sha256:([0-9a-f]{64})$/.exec(item.digest) : null;
    const packageType: DesktopPackageType | null = /^VISTA[.\- ]Lab[.\- ]Station-[\d.]+-amd64\.deb$/.test(name) ? 'DEB'
      : /^VISTA[.\- ]Lab[.\- ]Station-[\d.]+-x86_64\.AppImage$/.test(name) ? 'AppImage' : null;
    if (!packageType || !digest || typeof item.size !== 'number' || item.size <= 0) continue;
    if (!isSafePublicDownloadUrl(url) || url !== `${DOWNLOAD_PREFIX}${tag}/${name}`) continue;
    artifacts.push({ packageType, name, url, sizeBytes: item.size, sha256: digest[1] });
  }
  if (!artifacts.some((a) => a.packageType === 'DEB')) return null; // the .deb is the primary package; without it nothing is offered
  artifacts.sort((a, b) => (a.packageType === 'DEB' ? -1 : 1) - (b.packageType === 'DEB' ? -1 : 1));
  return { version, publishedAt: published, notes: typeof r.body === 'string' ? r.body.slice(0, 6000) : '', artifacts };
}

/** Download, verify the SHA-256, then install with apt. Uses only the public release URL. */
export function buildInstallCommand(artifact: DesktopArtifact): string {
  return [
    `curl -fL "${artifact.url}" -o vista-lab-station.deb &&`,
    `echo "${artifact.sha256}  vista-lab-station.deb" | sha256sum -c - &&`,
    'sudo apt install ./vista-lab-station.deb',
  ].join('\n');
}

export function formatMiB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}
