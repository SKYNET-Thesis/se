# Desktop session (Operator refresh) acceptance report — 2026-12-03

**Verdict: `BLOCKED` for the real Electron + real Supabase acceptance (needs the owner to log in interactively). Local evidence is green.** Nothing here was run against Production Supabase, and no credential was requested or stored.

| Evidence | Result | Where |
|---|---|---|
| Operator-session refresh harness against the real Education API and a local IdP stand-in (virtual clock, no robot) | **11/11** | Desktop PR #15 commit `63560af`, `tests/` |
| Desktop UI shows session state with automatic renewal and the action-guard counter | implemented | PR #16 commit `e4384b6` |
| Guard unit tests on a fake bus | **18/18** (re-run today) | `lelab-guard/tests` |
| Real Electron window + real Supabase sign-in + token refresh over a real expiry | **NOT RUN — BLOCKED** | needs the owner's interactive login |

## What the owner must do to unblock (no secrets in chat or logs)
1. On the Desktop machine start the app from `~/Code/vistadesktop/vista-lab-station-guard` (`npm start`).
2. Sign in with the **Operator** account in the Electron window (type the password yourself).
3. Leave it open past one access-token lifetime (or set a short lifetime in a test project) and confirm the session chip stays **Operator** and the guard status stays **active**.
4. Tell me the result or the contents of the status chip only — never the token.

Until then the status is **Local Tested, not Accepted**.
