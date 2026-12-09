// P2-2: Lab Session ended while an approval is waiting: it must no longer be offered to the Operator; a fresh approval in a new session is.
import { launch, ev, login } from './desk_lib.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const QA = '/home/quangduc/Code/vista/se-closure/docs/acceptance/closure/harness/qa_api.py';
const py = (...a) => (spawnSync('python3',[QA,...a],{encoding:'utf8',env:process.env}).stdout||'').trim();
const clear = () => sql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')");
clear(); py('session'); const id = JSON.parse(py('approve','blockly'))[1].id;
const { app, t } = await launch(); await login(t, 'operator');
const before = (await t('programList')).v || [];
const sid = sql("select id from classroom_lab_sessions where state='active' order by created_at desc limit 1"); py('end-session', sid);
const after = await t('programList');
const stale = await t('programStart', id, true, false);
ev({ step:'P2-2', listedWhileSessionOpen: before.some(p=>p.id===id), listedAfterSessionEnded: (after.v||[]).some(p=>p.id===id), startStale: stale.ok ? 'started' : stale.e, db: sql(`select state from python_robot_executions where id='${id}'`) });
clear(); py('session'); const id2 = JSON.parse(py('approve','python'))[1].id; const again = (await t('programList')).v || [];
ev({ step:'P2-2 new session + new approval', listed: again.some(p=>p.id===id2) }); clear(); await app.close();
