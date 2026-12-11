// F-A on the PACKAGED Desktop: Device Identity x Operator x Station pin. Each case edits only the disposable profile and restores it.
import { launch, ev, login, A, D, S } from './desk_lib.mjs';
import fs from 'node:fs'; import { execFileSync, spawnSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const py = (...a) => (spawnSync('python3',['/home/quangduc/Code/vista/se-closure/docs/acceptance/qa2/harness/qa_api.py',...a],{encoding:'utf8',env:process.env}).stdout||'').trim();
const FX = JSON.parse(fs.readFileSync(process.env.VISTA_E2E_FIXTURE_FILE,'utf8')); const DEV = JSON.parse(fs.readFileSync(S+'/desk_devices.json','utf8'));
const exe = D+'/userdata/execution.json', pairF = D+'/userdata/so101-pair.json'; const ex0 = fs.readFileSync(exe,'utf8'), pair0 = fs.readFileSync(pairF,'utf8');
const clear = () => sql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')");
const row = (id) => sql(`select state||'|'||coalesce(steps_done::text,'-')||'|'||(device_id is not null) from python_robot_executions where id='${id}'`);
const cases = [
  ['A/A/A (device A, operator A, station A)', { who:'operator' }, 'ALLOW'],
  ['Device A, Operator B, Station B', { who:'operator_wrong_school', pin:FX.otherSchoolId }, 'DENY'],
  ['Device A, Operator A, Station B', { who:'operator', pin:FX.otherSchoolId }, 'DENY'],
  ['Device A, Operator B, Station A', { who:'operator_wrong_school' }, 'DENY'],
  ['Device missing (identity file gone)', { who:'operator', identity:'/nonexistent/device.json' }, 'DENY'],
  ['Device revoked', { who:'operator', revoke:true }, 'DENY'],
  ['Device unbound to any robot', { who:'operator', identity:D+'/ident/device-unbound.json' }, 'DENY'],
  ['Device bound to ANOTHER robot of the school', { who:'operator', identity:D+'/ident/device-B.json' }, 'DENY'],
  ['Device of ANOTHER school', { who:'operator', identity:D+'/ident/device-otherschool.json' }, 'DENY'],
  ['Station with NO pinned school', { who:'operator', nopin:true }, 'DENY'],
];
for (const [label, c, expect] of cases) {
  try {
    const ex = JSON.parse(ex0), pr = JSON.parse(pair0);
    if (c.identity) ex.identity = c.identity; if (c.pin) pr.operatorOrganizationId = c.pin; if (c.nopin) delete pr.operatorOrganizationId;
    fs.writeFileSync(exe, JSON.stringify(ex)); fs.writeFileSync(pairF, JSON.stringify(pr));
    clear(); const a = JSON.parse(py('approve','blockly')); const id = a[1]?.id;
    if (c.revoke) sql(`update robot_devices set status='revoked' where id='${DEV.desktop_A}'`);
    const { app, t } = await launch();
    const lg = await login(t, c.who); let list = null, st = null;
    if (lg.ok) { list = await t('programList'); st = await t('programStart', id, true, false); if (st.ok) { for (let i=0;i<120;i++) { const s=(await t('programStatus')).v; if (s?.last) break; await new Promise(r=>setTimeout(r,300)); } } }
    const allowed = Boolean(lg.ok && list?.ok && st?.ok);
    ev({ step:'F-A', case:label, expected:expect, got: allowed ? 'ALLOW' : 'DENY', pass: (allowed ? 'ALLOW' : 'DENY') === expect, login:lg.ok ? 'ok' : lg.e, list: list ? (list.ok ? 'ok' : list.e) : null, start: st ? (st.ok ? 'ok' : st.e) : null, db: id ? row(id) : null });
    await app.close();
  } finally { sql(`update robot_devices set status='active' where id='${DEV.desktop_A}'`); fs.writeFileSync(exe, ex0); fs.writeFileSync(pairF, pair0); clear(); }
}
