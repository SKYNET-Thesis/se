// Packaged Desktop: Operator authentication lifecycle against the disposable auth stub (knobs: /tmp/vista-closure-pw-ttl, -refresh-ttl, -refresh-fail).
import { launch, ev, login, A } from './desk_lib.mjs';
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const knob = (n, v) => { const f = '/tmp/vista-closure-' + n; if (v === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, String(v)); };
const clearKnobs = () => ['pw-ttl','refresh-ttl','refresh-fail'].forEach((n) => knob(n, null));
const STOPS = [['edgeDisconnect'],['edgeCalibrationStop'],['teleopDisable','pair-a'],['teleopEmergencyStop','pair-a'],['teleopDisconnect','pair-a'],['safetyEmergencyStop'],['physicalCommissioningDisarm'],['programStop'],['lelabStop'],['lelabDisarm']];
const STARTS = [['edgeConnect',{}],['physicalCommissioningArm',true],['lelabArm',true],['lelabStart',true],['programStart','x',true,false],['programList'],['programPreflight'],['teleopEnable'],['safetyReset',true],['edgeCalibrationStart',{}]];
const stopsOk = async (t) => { const r = []; for (const [fn, ...a] of STOPS) r.push((await t(fn, ...a)).ok); return r.every(Boolean); };
const startsDenied = async (t) => { const r = []; for (const [fn, ...a] of STARTS) r.push(!(await t(fn, ...a)).ok); return r.every(Boolean); };
const status = async (t) => (await t('operatorStatus')).v;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const which = process.argv[2] || 'all'; const want = (n) => which === 'all' || which === n;
try {
  if (want('basic')) {
    let { app, t } = await launch();
    const lg = await login(t, 'operator'); const s1 = await status(t); const list = await t('programList');
    ev({ step: '1 valid Operator login', ok: lg.ok, authorized: s1.authorized, scope: s1.scope, listCall: list.ok ? 'ok' : list.e });
    // account switching: a failed attempt as someone else, then a wrong-school Operator, then another school_admin of the same school
    const bad = await t('operatorLogin', { email: A.operator_b.email, password: 'wrong' }); const afterBad = await status(t);
    ev({ step: '10a switch attempt with a bad password', ok: bad.ok, error: bad.e, previousStillAuthorized: afterBad.authorized });
    const wrong = await login(t, 'operator_wrong_school'); const afterWrong = await status(t);
    ev({ step: '6/10b switch to a wrong-school Operator', ok: wrong.ok, error: wrong.e, authorizedAfter: afterWrong.authorized, guardedCall: (await t('programList')).ok ? 'allowed' : 'denied' });
    const stu = await login(t, 'student'); ev({ step: '7 Student account used for Operator login', ok: stu.ok, error: stu.e, authorized: (await status(t)).authorized });
    const nocontrol = await login(t, 'instructor_nocontrol'); ev({ step: '7b Instructor without robot.control', ok: nocontrol.ok, error: nocontrol.e });
    const b = await login(t, 'operator_b'); ev({ step: '10c switch to another school_admin of the same school', ok: b.ok, authorized: (await status(t)).authorized });
    const back = await login(t, 'operator'); ev({ step: '10d switch back', ok: back.ok });
    await t('operatorLogout'); const out = await status(t); const afterOut = await t('programList');
    ev({ step: '9 logout', authorized: out.authorized, signedIn: out.signedIn, guardedCall: afterOut.ok ? 'allowed' : afterOut.e, stopsStillOk: await stopsOk(t), startsDenied: await startsDenied(t) });
    await app.close();
  }
  if (want('demo')) {
    const { app, t } = await launch({ VISTA_DESKTOP_DEMO: '1' });
    const cfg = (await t('getCfg')).v;
    ev({ step: '8 Demo mode', demo: cfg?.mock === true, startArmListAllDenied: await startsDenied(t), stopsAllOk: await stopsOk(t), operatorStatus: await status(t) });
    await app.close();
  }
  if (want('refresh')) {
    knob('pw-ttl', 150); knob('refresh-ttl', 3600);
    const { app, t } = await launch(); const lg = await login(t, 'operator'); const s0 = await status(t);
    ev({ step: '3a login with a 150 s token', ok: lg.ok, expiresInS: Math.round((s0.expiresAt - Date.now()) / 1000) });
    let refreshed = null; const t0 = Date.now();
    while (Date.now() - t0 < 90000) { const s = await status(t); if (s.expiresAt > s0.expiresAt + 600000) { refreshed = { afterS: Math.round((Date.now() - t0) / 1000), expiresInS: Math.round((s.expiresAt - Date.now()) / 1000), authorized: s.authorized }; break; } await wait(2000); }
    ev({ step: '3 token refresh (valid)', refreshed, stillAuthorized: (await status(t)).authorized, guardedCall: (await t('programList')).ok ? 'allowed' : 'denied' });
    await app.close(); clearKnobs();
  }
  if (want('refreshfail')) {
    knob('pw-ttl', 150); knob('refresh-fail', 1);
    const { app, t } = await launch(); const lg = await login(t, 'operator'); const s0 = await status(t);
    ev({ step: '4a login with a 150 s token, refresh will fail', ok: lg.ok, expiresInS: Math.round((s0.expiresAt - Date.now()) / 1000) });
    let revoked = null; const t0 = Date.now();
    while (Date.now() - t0 < 90000) { const s = await status(t); if (!s.authorized) { revoked = { afterS: Math.round((Date.now() - t0) / 1000), reason: s.reason, signedIn: s.signedIn }; break; } await wait(2000); }
    const g = await t('programList');
    ev({ step: '4/2 refresh failed -> fail closed (no bypass with the old token)', revoked, guardedCall: g.ok ? 'allowed' : g.e, startsDenied: await startsDenied(t), stopsStillOk: await stopsOk(t) });
    await app.close(); clearKnobs();
  }
  if (want('revoke')) {
    const { app, t } = await launch(); await login(t, 'operator');
    sql(`update memberships set status='suspended' where user_id='${A.operator.userId}'`);
    const g = await t('programList'); const s = await status(t);
    ev({ step: '5 membership revoked', guardedCall: g.ok ? 'allowed' : g.e, authorized: s.authorized, reason: s.reason, stopsStillOk: await stopsOk(t) });
    sql(`update memberships set status='active' where user_id='${A.operator.userId}'`);
    const re = await t('operatorLogin', { email: A.operator.email, password: A.PW }); ev({ step: '5b re-login after restore', ok: re.ok });
    await app.close();
  }
} finally { clearKnobs(); sql(`update memberships set status='active' where user_id='${A.operator.userId}'`); }
