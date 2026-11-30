import { describe, expect, it } from 'vitest';
import { desktopRelease, isSafePublicDownloadUrl } from './desktop-release';

// The Download page must never link to a file that is not published and verified.
describe('desktop release manifest guard', () => {
  it('only an artifact marked available has a public https URL, and then it also has a SHA-256 and a size', () => {
    for (const artifact of desktopRelease.artifacts) {
      const label = `${artifact.os}/${artifact.architecture}/${artifact.packageType}`;
      if (artifact.availability === 'available') {
        expect(isSafePublicDownloadUrl(artifact.artifactUrl), label).toBe(true);
        expect(artifact.sha256, label).toMatch(/^[0-9a-f]{64}$/);
        expect(artifact.sizeBytes, label).toBeGreaterThan(0);
      } else {
        expect(artifact.artifactUrl ?? null, label).toBeNull();
      }
    }
  });
  it('every release candidate carries a SHA-256 and a size', () => {
    for (const artifact of desktopRelease.artifacts.filter((a) => a.availability === 'release-candidate')) {
      expect(artifact.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(artifact.sizeBytes).toBeGreaterThan(0);
    }
  });
});
