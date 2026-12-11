import { launch, ev, login, A, D, S } from './desk_lib.mjs';
import fs from 'node:fs'; import { execFileSync, spawnSync, spawn } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const py = (...a) => (spawnSync('python3',['/home/quangduc/Code/vista/se-closure/docs/acceptance/qa2/harness/qa_api.py',...a],{encoding:'utf8',env:process.env}).stdout||'').trim();
const row = (id) => sql(`select state||'|'||coalesce(result_code,'-')||'|'||coalesce(steps_done::text,'-') from python_robot_executions where id='${id}'`);
sql("update python_robot_executions set state='CANCELLED' where state in ('APPROVED','CLAIMED','RUNNING')");
const id = JSON.parse(py('approve','python'))[1].id;
const { app, win, t } = await launch();
const w = (ms) => win.waitForTimeout(ms);
await login(t,'operator'); await t('programList');
const st = await t('programStart', id, true, false); ev({ step:'outage: start', ok:st.ok, error:st.e||null });
await w(2000);
const apiPid = Number(fs.readFileSync(S+'/api.pid','utf8').trim()); process.kill(apiPid, 'SIGTERM'); await w(1500);
ev({ step:'outage: API stopped (explicit PID)', pid:apiPid, health:spawnSync('curl',['-s','-o','/dev/null','-w','%{http_code}','--max-time','2','http://127.0.0.1:3101/api/v1/health'],{encoding:'utf8'}).stdout });
const t0 = Date.now(); let failClosedAfter = null, authAtGuard = null;
while (Date.now()-t0 < 40000) { const l = await t('programList'); if (!l.ok) { failClosedAfter = (Date.now()-t0)/1000; authAtGuard = l.e; break; } await w(1000); }
ev({ step:'outage: guarded call while API is down', failClosedAfterSeconds:failClosedAfter, error:authAtGuard, operator:(await t('operatorStatus')).v });
const stop = await t('programStop'); ev({ step:'outage: Stop (ungated) while API down', ok:stop.ok, v:stop.v });
let last=null; for (let i=0;i<150;i++) { const s=(await t('programStatus')).v; if (s?.last) { last=s.last; break; } await w(300); }
ev({ step:'outage: Desktop view of the run', last: last && { state:last.state, code:last.code, stepsDone:last.stepsDone, detail:(last.detail||'').slice(0,160) } });
const env = fs.readFileSync('/tmp/vista-qa2-api.env','utf8'); 
const p = spawn('bash',['-c','set -a; . /tmp/vista-qa2-api.env; set +a; exec node dist/main.js >> /tmp/vista-qa2-api.log 2>&1'],{cwd:'/home/quangduc/Code/vista/se-closure/services/education-api',detached:true,stdio:'ignore'}); p.unref(); fs.writeFileSync(S+'/api.pid', String(p.pid));
await w(9000);
ev({ step:'outage: API restarted', pid:p.pid, health:spawnSync('curl',['-s','-o','/dev/null','-w','%{http_code}','--max-time','3','http://127.0.0.1:3101/api/v1/health'],{encoding:'utf8'}).stdout });
const re = await login(t,'operator'); ev({ step:'outage: operator login after recovery', ok:re.ok, error:re.e||null });
ev({ step:'outage: server state of the execution after recovery', db:row(id) });
await w(3000); ev({ step:'outage: server state 3s later (expiry/lost-device sweep)', db:row(id) });
await app.close(); sql("update python_robot_executions set state='CANCELLED' where state in ('APPROVED','CLAIMED','RUNNING')");
