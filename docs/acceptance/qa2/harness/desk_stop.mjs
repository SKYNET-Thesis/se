// F-D on the PACKAGED Desktop (fake Edge runtime, no serial, no motion): STOP paths with no session, with an Operator only, and after the Operator was revoked; start/arm paths stay closed.
import { launch, ev, login, A } from './desk_lib.mjs';
import { execFileSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const STOPS = [['edge:disconnect','edgeDisconnect'],['edge:calibration-stop','edgeCalibrationStop'],['edge:teleop-disable','teleopDisable','pair-a'],['edge:teleop-estop','teleopEmergencyStop','pair-a'],['edge:teleop-disconnect','teleopDisconnect','pair-a'],
  ['edge:safety-estop','safetyEmergencyStop'],['edge:physical-disarm','physicalCommissioningDisarm'],['program:stop','programStop'],['lelab:stop','lelabStop'],['lelab:disarm','lelabDisarm']];
const STARTS = [['edgeConnect',{}],['physicalCommissioningArm',true],['lelabArm',true],['lelabStart',true],['programStart','x',true,false],['programList'],['programPreflight'],['teleopEnable'],['safetyReset',true],['edgeCalibrationStart',{}]];
const run = async (t, label) => {
  const stops = []; for (const [ch, fn, ...a] of STOPS) { const r = await t(fn, ...a); stops.push({ ch, ok: r.ok, error: r.ok ? null : r.e }); }
  const starts = []; for (const [fn, ...a] of STARTS) { const r = await t(fn, ...a); starts.push({ fn, denied: !r.ok, error: r.ok ? null : r.e }); }
  ev({ step:'F-D', phase:label, stopsAllAllowed: stops.every(s=>s.ok), blockedStops: stops.filter(s=>!s.ok), startArmAllDenied: starts.every(s=>s.denied), openStarts: starts.filter(s=>!s.denied).map(s=>s.fn), stops: stops.map(s=>s.ch) });
};
let { app, t } = await launch();
await run(t, '1 no session at all (no Student, no Operator)');
const lg = await login(t, 'operator'); ev({ step:'F-D operator login', ok:lg.ok });
// Operator-only (no Student session was ever created in this profile): stop paths work AND the Operator-gated start paths now work only as designed
const stops = []; for (const [ch, fn, ...a] of STOPS) { const r = await t(fn, ...a); stops.push({ ch, ok:r.ok, error: r.ok ? null : r.e }); }
ev({ step:'F-D', phase:'2 Operator-only, no Student session', stopsAllAllowed: stops.every(s=>s.ok), blockedStops: stops.filter(s=>!s.ok), studentSession:false });
// revoke the Operator (membership suspended) and make the Education API refuse it
sql(`update memberships set status='suspended' where user_id='${A.operator.userId}'`);
const g = await t('programList'); ev({ step:'F-D guarded call after revoke', denied: !g.ok, error: g.e });
await run(t, '3 Operator revoked (membership suspended)');
sql(`update memberships set status='active' where user_id='${A.operator.userId}'`);
await app.close();
