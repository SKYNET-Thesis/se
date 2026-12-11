// F-C confirmation (policy A stays): revoked Operator -> new Start/List blocked, running execution continues, STOP works. For comparison: an explicit Operator LOGOUT already stops the run.
import { launch, ev, login, A } from './desk_lib.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const py = (...a) => (spawnSync('python3',['/home/quangduc/Code/vista/se-closure/docs/acceptance/closure/harness/qa_api.py',...a],{encoding:'utf8',env:process.env}).stdout||'').trim();
const clear = () => sql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')");
const finish = async (t) => { for (let i=0;i<200;i++) { const s=(await t('programStatus')).v; if (s?.last) return s.last; await new Promise(r=>setTimeout(r,300)); } return null; };
const { app, t } = await launch(); await login(t, 'operator');
clear(); let id = JSON.parse(py('approve','python'))[1].id; await t('programList'); await t('programStart', id, true, false); await new Promise(r=>setTimeout(r,1500));
sql(`update memberships set status='suspended' where user_id='${A.operator.userId}'`);
const list = await t('programList'); const start2 = await t('programStart', 'x', true, false); const mid = (await t('programStatus')).v;
ev({ step: 'F-C A: revoked while RUNNING', listBlocked: !list.ok, newStartBlocked: !start2.ok, runningAtCheck: Boolean(mid.running) });
const last = await finish(t); ev({ step: 'F-C A: the run itself', last: last && { state: last.state, stepsDone: last.stepsDone }, db: sql(`select state from python_robot_executions where id='${id}'`) });
sql(`update memberships set status='active' where user_id='${A.operator.userId}'`); await login(t, 'operator');
clear(); id = JSON.parse(py('approve','blockly'))[1].id; await t('programList'); await t('programStart', id, true, false); await new Promise(r=>setTimeout(r,1500));
await t('operatorLogout'); const l2 = await finish(t); ev({ step: 'F-C reference: Operator LOGOUT while RUNNING', last: l2 && { state: l2.state, code: l2.code }, db: sql(`select state||\'|\'||coalesce(result_code,\'-\') from python_robot_executions where id=\'${id}\'`) });
clear(); await app.close();
