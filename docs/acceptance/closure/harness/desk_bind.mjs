import { launch, ev, login, A, D, S } from './desk_lib.mjs';
import fs from 'node:fs'; import { execFileSync, spawnSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const py = (...a) => (spawnSync('python3',[S+'/qa_api.py',...a],{encoding:'utf8',env:process.env}).stdout||'').trim();
const FX = JSON.parse(fs.readFileSync(process.env.VISTA_E2E_FIXTURE_FILE,'utf8'));
const variant = process.argv[2]; const exe = D+'/userdata/execution.json', dev = D+'/userdata/so101-devices.json';
const ex0 = fs.readFileSync(exe,'utf8'), dv0 = fs.readFileSync(dev,'utf8');
const ex = JSON.parse(ex0), dv = JSON.parse(dv0);
let who = 'operator';
if (variant==='correct') ex.boundRobotId = FX.allocatedRobotId;
if (variant==='wrong') ex.boundRobotId = FX.replacementRobotId;
if (variant==='org-pinned-other') { dv.operatorOrganizationId = FX.otherSchoolId; }
if (variant==='org-pinned-other-opB') { dv.operatorOrganizationId = FX.otherSchoolId; who = 'operator_wrong_school'; }
fs.writeFileSync(exe, JSON.stringify(ex)); fs.writeFileSync(dev, JSON.stringify(dv));
try {
  sql("update python_robot_executions set state='CANCELLED' where state in ('APPROVED','CLAIMED','RUNNING')");
  const a = JSON.parse(py('approve','blockly')); const id = a[1].id;
  const { app, win, t } = await launch();
  const lg = await login(t, who); ev({ step:`bind:${variant} login(${who})`, ok:lg.ok, error:lg.e||null });
  if (lg.ok) {
    const l = await t('programList'); const me = (l.v||[]).find(x=>x.id===id);
    ev({ step:`bind:${variant} list`, ok:l.ok, error:l.e||null, listed:!!me, valid:me?.valid, otherResource:me?.otherResource||false });
    if (variant==='wrong' || variant==='org-pinned-other-opB') { const r = await t('programStart', id, true, false); ev({ step:`bind:${variant} start`, ok:r.ok, error:r.e||null, note: variant==='org-pinned-other-opB' ? 'NOT run further: start refused or would execute (see ok)' : '' }); if (r.ok) { await t('programStop'); } }
    if (variant==='correct') { const r = await t('programStart', id, true, false); ev({ step:'bind:correct start', ok:r.ok, error:r.e||null }); if (r.ok) { let n=0; for (;;) { const s=(await t('programStatus')).v; if (s?.last) { ev({ step:'bind:correct finished', state:s.last.state, steps:s.last.stepsDone }); break; } if (++n>200) break; await win.waitForTimeout(300);} } }
  }
  await app.close();
} finally { fs.writeFileSync(exe, ex0); fs.writeFileSync(dev, dv0); sql("update python_robot_executions set state='CANCELLED' where state in ('APPROVED','CLAIMED','RUNNING')"); }
