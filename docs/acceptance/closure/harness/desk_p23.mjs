// P2-3: a Station that has only so101-devices.json (just onboarded, calibration pending) vs a finalized so101-pair.json. Same Operator, same device.
import { launch, ev, login, D, S } from './desk_lib.mjs';
import fs from 'node:fs'; import { execFileSync, spawnSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const QA = '/home/quangduc/Code/vista/se-closure/docs/acceptance/closure/harness/qa_api.py';
const py = (...a) => (spawnSync('python3',[QA,...a],{encoding:'utf8',env:process.env}).stdout||'').trim();
const pairF = D+'/userdata/so101-pair.json', devF = D+'/userdata/so101-devices.json'; const pair0 = fs.readFileSync(pairF,'utf8'); const pair = JSON.parse(pair0);
const clear = () => sql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')");
const mode = process.argv[2] || 'devices-only';
try {
  if (mode === 'devices-only') {
    fs.writeFileSync(devF, JSON.stringify({ schema:'vista.so101.devices.v1', pairId:'so101-pair', operatorOrganizationId: pair.operatorOrganizationId, leader:{ usbSerial: pair.leader.usbSerial, calibrationDir: pair.leader.calibrationDir }, follower:{ usbSerial: pair.follower.usbSerial, calibrationDir: pair.follower.calibrationDir } }));
    fs.rmSync(pairF);
  }
  clear(); const a = JSON.parse(py('approve','blockly')); const id = a[1]?.id;
  const { app, t } = await launch(); const lg = await login(t, 'operator'); const list = lg.ok ? await t('programList') : null; const pf = lg.ok ? await t('programPreflight') : null; const st = lg.ok ? await t('programStart', id, true, false) : null;
  let last = null; if (st?.ok) for (let i=0;i<150;i++) { const s=(await t('programStatus')).v; if (s?.last) { last = s.last.state; break; } await new Promise(r=>setTimeout(r,300)); }
  ev({ step:'P2-3', mode, operatorLogin: lg.ok ? 'ok' : lg.e, list: list ? (list.ok ? `ok(${list.v.length})` : list.e) : null, preflight: pf ? (pf.ok ? 'ok' : pf.e) : null, start: st ? (st.ok ? 'ok' : st.e) : null, result: last });
  await app.close();
} finally { fs.writeFileSync(pairF, pair0); fs.rmSync(devF, { force: true }); clear(); }
