// P2-4: repeated guarded calls (each reconcile = challenge + token + /devices/me). Find when/why edge_identity_unverifiable appears.
import { launch, ev, login } from './desk_lib.mjs';
const { app, t } = await launch(); await login(t, 'operator');
const seen = {}; let firstFail = null; const t0 = Date.now();
for (let i = 1; i <= 30; i++) { const r = await t('programList'); const k = r.ok ? 'ok' : r.e; seen[k] = (seen[k] || 0) + 1; if (!r.ok && firstFail === null) firstFail = { call: i, afterMs: Date.now() - t0, error: r.e }; }
ev({ step: 'P2-4 30 sequential programList', seen, firstFail, seconds: (Date.now() - t0) / 1000 });
await new Promise((r) => setTimeout(r, 65000));
const again = await t('programList'); ev({ step: 'P2-4 after 65 s pause', ok: again.ok, error: again.e || null });
await app.close();
