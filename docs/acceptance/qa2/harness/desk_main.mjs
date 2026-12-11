import { launch, ev, login, A, D, S } from './desk_lib.mjs';
import { execFileSync } from 'node:child_process';
const dbRows = () => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',"select state||':'||coalesce(steps_done::text,'-')||':'||coalesce(result_code,'-')||':'||(device_id is not null) from python_robot_executions where state not in ('CANCELLED') order by created_at desc limit 1"],{encoding:'utf8'}).trim();
const { app, win, t } = await launch();
ev({ step:'build', windowTitle: await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getTitle()), cfgBuild: (await t('getCfg')).v?.build, userData: await app.evaluate(({app})=>app.getPath('userData')) });
// 1. no session: every hardware/config entry point must be denied
const hw = [['programList'],['programPreflight'],['programStart','x',true,false],['lelabStart',true],['lelabPrewarm'],['lelabArm',true],['lelabShow',{x:0,y:0,width:10,height:10}],['edgeConnect',{}],['edgePorts'],['edgeCalibrationStart',{}],['physicalCommissioningArm',true],['teleopConfigurePair',{}],['teleopEnable'],['teleopStep',{}],['safetyReset',true],['recordingStart',{}],['runPolicy',{}],['loadPolicy',{}],['selectRoboticsPython'],['selectRoboticsSource'],['setRuntimeProfile',{}],['selectIotCredential'],['connectIotRuntime'],['onboardingSaveDevices',{}],['onboardingImportCalibration',{}],['onboardingFinalize',{}],['moveCartesianSimulation',[0,0,0]]];
const denied = [];
for (const [fn,...a] of hw) { const r = await t(fn,...a); denied.push({ fn, ok:r.ok, error:r.e||null }); }
ev({ step:'no-session-hardware-matrix', allDenied: denied.every(x=>!x.ok), rows: denied });
const stops = []; for (const [fn,...a] of [['safetyEmergencyStop'],['teleopEmergencyStop'],['teleopDisable'],['teleopDisconnect'],['edgeDisconnect'],['edgeCalibrationStop'],['lelabStop'],['lelabDisarm'],['programStop'],['physicalCommissioningDisarm']]) { const r = await t(fn,...a); stops.push({ fn, ok:r.ok, error:r.e||null }); }
ev({ step:'no-session-stop-paths', rows: stops });
// 2. operator login negatives
for (const who of ['student','instructor_nocontrol','operator_wrong_school']) { const r = await login(t, who); ev({ step:'login-negative', who, ok:r.ok, error:r.e||null, status:(await t('operatorStatus')).v }); }
const bad = await t('operatorLogin', { email: A.operator.email, password: 'wrong-password' }); ev({ step:'login-negative', who:'operator(bad password)', ok:bad.ok, error:bad.e||null });
// 3. real operator
const ok = await login(t, 'operator'); ev({ step:'login-operator', ok:ok.ok, error:ok.e||null, status:(await t('operatorStatus')).v });
const list = await t('programList'); ev({ step:'program-list', ok:list.ok, error:list.e||null, programs:(list.v||[]).map(p=>({ id:p.id, valid:p.valid, otherResource:p.otherResource||false, physical:p.physical, robotId:p.robotId, robot:p.context?.robot?.name, steps:p.steps??p.plan?.steps?.length, sha:(p.planSha256||'').slice(0,12), keys:Object.keys(p) })) });
await win.screenshot({ path: D+'/shots/main-1-after-login.png' });
const opStops = []; for (const [fn,...a] of [['safetyEmergencyStop'],['teleopEmergencyStop'],['teleopDisable'],['teleopDisconnect'],['edgeDisconnect'],['edgeCalibrationStop'],['lelabStop'],['lelabDisarm'],['programStop'],['physicalCommissioningDisarm']]) { const r = await t(fn,...a); opStops.push({ fn, ok:r.ok, error:r.e||null }); }
ev({ step:'operator-only-stop-paths', rows: opStops });
const first = (list.v||[]).find(p=>p.valid);
if (first) {
  const pf = await t('programPreflight'); ev({ step:'preflight', ok:pf.ok, error:pf.e||null, note:'physical preflight needs commissioning; fake follower run is not physical' });
  const noConfirm = await t('programStart', first.id, false, false); ev({ step:'start-without-confirmation', ok:noConfirm.ok, error:noConfirm.e||null });
  const st = await t('programStart', first.id, true, false); ev({ step:'start', ok:st.ok, error:st.e||null, status:st.v });
  let samples = 0, last = null; const t0 = Date.now();
  const seen = new Set(); while (Date.now() - t0 < 180000) { seen.add(dbRows()); const s = (await t('programStatus')).v; const tm = (await t('programTelemetry')).v; if (tm?.sample) samples++; if (s?.last) { last = s.last; break; } await win.waitForTimeout(250); }
  seen.add(dbRows()); ev({ step:'db-states-during-run', seen:[...seen] });
  ev({ step:'run-finished', last: last && { state:last.state, code:last.code, physical:last.physical, stepsDone:last.stepsDone, detail:(last.detail||'').slice(0,300), keys:Object.keys(last) }, telemetrySamplesSeen:samples, seconds:(Date.now()-t0)/1000 });
  await win.screenshot({ path: D+'/shots/main-2-after-run.png' });
}
ev({ step:'logout', v:(await t('operatorLogout')).v });
const after = await t('programList'); ev({ step:'program-list-after-logout', ok:after.ok, error:after.e||null });
await app.close();
