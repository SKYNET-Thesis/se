# Desktop v0.1.1 — verification and owner publish guide

Nothing is published. The Download page links to no file, and the Deep Link stays OFF, until the owner completes this page.

## Verified (2026-11-30, read-only)
| Check | Result |
|---|---|
| Canonical build | `dist/v0.1.1-main-23e4870-canonical/` in the Desktop checkout; source `23e48708…`, CI run 46327273326 |
| `sha256sum -c SHA256SUMS` | AppImage, DEB, Windows EXE, macOS DMG, robotics tarball: all OK |
| Desktop `main` `install.sh` pins | AppImage `9a83dca0…`, DEB `7d1b9105…`, robotics `dfc2542e…` = SHA256SUMS |
| Web manifest (`web/robot-edu/src/data/desktop-release.ts`) | AppImage `9a83dca0…` 188535322 B, DEB `7d1b9105…` 131403906 B (fixed in #300; was stale) |
| `install.sh` in the package vs `main` | differs only by `RELEASE_STATUS='approved'` and one comment (the publishable variant) |
| GitHub Release v0.1.1 | **does not exist** (only the v0.1.0 pre-release) → every web `artifactUrl` is `null` |
| Windows EXE / macOS DMG | built but unsigned and not install-accepted → keep "Coming soon" |
| Desktop tests | `npm test` 49/49; deep-link 4/4; `APP_PROTOCOL_ENABLED=0` in `install.sh` on #12's branch |

## Owner steps to publish (in `leduc121/vista_lab`)
1. Merge Desktop PR #12 only if you want the Deep Link code in the repo; it is inert while `APP_PROTOCOL_ENABLED=0` and the web flag `VITE_VISTA_LAB_DEEP_LINK_ENABLED=false`.
2. GitHub → Releases → *Draft a new release*, tag `v0.1.1` on commit `23e4870…`, title "VISTA Lab Station 0.1.1". Attach from the canonical folder: `VISTA-Lab-Station-0.1.1-x86_64.AppImage`, `vista-lab-station_0.1.1_amd64.deb`, `vista-lab-station-robotics-runtime-0.1.1.tar.gz`, `install.sh`, `SHA256SUMS`, `manifest.json`. Do not attach the EXE/DMG unless you accept them unsigned. Mark as pre-release until the physical acceptance (01/12) passes.
3. Publish, then download each asset from its public URL and run `sha256sum -c SHA256SUMS`.
4. Tell me the asset URLs. I then open one web PR that sets `artifactUrl` for the two Linux artifacts and `availability: 'available'` (the guard test `desktop-release.guard.spec.ts` fails if an artifact is marked available without a public https URL, SHA-256 and size).
5. Deep Link: enable only after a Desktop build with the handler (`APP_PROTOCOL_ENABLED=1`) is released and accepted on a clean Linux machine; then set `VITE_VISTA_LAB_DEEP_LINK_ENABLED=true` in the web build.
