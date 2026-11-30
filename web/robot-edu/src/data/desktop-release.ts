export type DesktopArtifact = {
  os: 'macos' | 'windows' | 'linux';
  architecture: 'x64' | 'arm64';
  packageType: 'AppImage' | 'DEB' | 'EXE' | 'DMG' | 'PKG';
  artifactUrl?: string | null;
  sizeBytes?: number;
  sha256?: string;
  availability: 'available' | 'release-candidate' | 'unavailable';
};

/** Current verified candidate metadata; no artifact is public until approval and hosting are verified. */
export const desktopRelease = {
  version: '0.1.1',
  releaseDate: '2026-11-29',
  status: 'release-candidate-not-publicly-approved',
  previousReleasesUrl: 'https://github.com/leduc121/vista_lab/releases',
  artifacts: [
    { os: 'linux', architecture: 'x64', packageType: 'AppImage', artifactUrl: null, sizeBytes: 188535322, sha256: '9a83dca09df7bdece0e6d91f036a782e11690b03ff554a46df511b917a4e91d1', availability: 'release-candidate' },
    { os: 'linux', architecture: 'x64', packageType: 'DEB', artifactUrl: null, sizeBytes: 131403906, sha256: '7d1b910575bc8663061426e4d22f167fceb50da99dace98a26905646bb16b452', availability: 'release-candidate' },
    { os: 'windows', architecture: 'arm64', packageType: 'EXE', artifactUrl: null, availability: 'unavailable' },
    { os: 'linux', architecture: 'arm64', packageType: 'AppImage', artifactUrl: null, availability: 'unavailable' },
    { os: 'macos', architecture: 'arm64', packageType: 'DMG', artifactUrl: null, availability: 'unavailable' },
    { os: 'macos', architecture: 'x64', packageType: 'DMG', artifactUrl: null, availability: 'unavailable' },
  ] as readonly DesktopArtifact[],
  minimumRequirements: {
    linux: 'Linux x86_64; the DEB declares and installs its runtime libraries. Minimum OS version, RAM, and storage are not verified on a clean system.',
    windows: 'Windows x64; no verified installer is available. Minimum Windows version, RAM, and storage are unknown.',
    macos: 'No macOS installer exists, so minimum requirements are not available.',
  },
} as const;

export type DesktopOS = 'macos' | 'windows' | 'linux' | 'unknown';
export type DesktopArchitecture = 'x64' | 'arm64' | 'unknown';

export function isSafePublicDownloadUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export function detectDesktopOS(userAgent: string, platform: string, maxTouchPoints = 0): DesktopOS {
  const value = `${userAgent} ${platform}`.toLowerCase();
  if (/iphone|ipad|ipod|android/.test(value)) return 'unknown';
  if (maxTouchPoints > 1 && /macintosh|macintel|mac os/.test(value)) return 'unknown';
  if (/windows|win32|win64/.test(value)) return 'windows';
  if (/macintosh|mac os|macintel|macppc|mac68k/.test(value)) return 'macos';
  if (/linux|x11/.test(value)) return 'linux';
  return 'unknown';
}

export function detectDesktopArchitecture(architecture: string, platform: string, bitness = ''): DesktopArchitecture {
  const value = `${architecture} ${platform}`.toLowerCase();
  const arch = architecture.toLowerCase();
  if (/arm64|aarch64/.test(value) || (arch === 'arm' && bitness === '64')) return 'arm64';
  if (/x86_64|amd64|x64/.test(value) || (arch === 'x86' && bitness === '64')) return 'x64';
  return 'unknown';
}
