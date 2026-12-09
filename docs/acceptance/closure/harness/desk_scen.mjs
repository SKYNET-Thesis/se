import { launch, ev, login, A, D, S } from './desk_lib.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
const DB = process.env.VISTA_E2E_ADMIN_DATABASE_URL;
const sql = (q) => execFileSync('psql',[DB,'-Atqc',q],{encoding:'utf8'}).trim();
const py = (...a) => { const r = spawnSync('python3',['/home/quangduc/Code/vista/se-closure/docs/acceptance/qa2/harness/qa_api.py',...a],{encoding:'utf8',env:process.env}); return (r.stdout||'').trim(); };
const approve = (lang) => { try { return JSON.parse(py('approve',lang)); } catch { return [0,{}]; } };
const row = (id) => sql(`select state||'|'||coalesce(result_code,'-')||'|'||coalesce(steps_done::text,'-')||'|'||physical||'|'||coalesce(engine,'-') from python_robot_executions where id='${id}'`);
const clear = () => sql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')");
const { app, win, t } = await launch();
const wait = async (ms) => win.waitForTimeout(ms);
const finished = async (ms=60000) => { const t0=Date.now(); while (Date.now()-t0<ms) { const s=(await t('programStatus')).v; if (s?.last) return s.last; await wait(300); } return null; };
const sum = (l) => l && { state:l.state, code:l.code, stepsDone:l.stepsDone, physical:l.physical, detail:(l.detail||'').slice(0,160) };
const lg = await login(t,'operator'); ev({ step:'login', ok:lg.ok });
const only = process.argv[2] || 'all'; const want = (n) => only==='all' || only===n;
// S1 robot busy (server) + program list
if (want('S1')) { clear(); const a = approve('python'); const b = approve('blockly'); ev({ step:'S1 robot busy', firstApprove:a[0], secondApprove:b[0], secondCode:b[1]?.code }); const l=(await t('programList')).v||[]; ev({ step:'S1 desktop list', count:l.length, ids:l.map(x=>x.id.slice(0,8)) }); }
// S2 duplicate start + double claim by another device + Web-initiated STOP
if (want('S2')) { clear(); const a = approve('blockly'); const id = a[1].id; const l=(await t('programList')).v||[]; ev({ step:'S2 listed', has:l.some(x=>x.id===id) });
  const s1 = await t('programStart', id, true, false); await wait(1500); const s2 = await t('programStart', id, true, false);
  ev({ step:'S2 duplicate start', first:s1.ok, second:{ ok:s2.ok, error:s2.e } });
  const other = spawnSync(S+'/edgevenv/bin/python',['-m','vista_edge.robot_execution','--identity',D+'/ident/device-B.json','--run',id],{cwd:'/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent',encoding:'utf8',timeout:60000});
  ev({ step:'S2 double claim by a SECOND device', exit:other.status, out:(other.stdout||'').slice(0,300), err:(other.stderr||'').slice(-300), dbState:row(id) });
  const stop = py('stop-web', id); ev({ step:'S2 Web instructor STOP', resp:stop.slice(0,200) });
  const last = await finished(40000); ev({ step:'S2 result after Web STOP', last:sum(last), db:row(id) }); clear(); }
// S3 desktop STOP
if (want('S3')) { clear(); const a = approve('python'); const id = a[1].id; await t('programList'); await t('programStart', id, true, false); await wait(3000); const st = await t('programStop'); const last = await finished(40000); ev({ step:'S3 Desktop STOP', stopCall:st.v, last:sum(last), db:row(id) }); clear(); }
// S4 invalid hash / expired / session ended
if (want('S4')) { clear(); let a = approve('blockly'); let id = a[1].id; sql(`update python_robot_executions set plan_sha256='${'0'.repeat(64)}' where id='${id}'`);
  let l=(await t('programList')).v||[]; let me=l.find(x=>x.id===id); ev({ step:'S4 tampered plan hash', listed:!!me, valid:me?.valid }); const r = me ? await t('programStart', id, true, false) : null; const last = r?.ok ? await finished(40000) : null; ev({ step:'S4 start tampered', startOk:r?.ok, startError:r?.e, last:sum(last), db:row(id) }); clear();
  a = approve('blockly'); id = a[1].id; sql(`update python_robot_executions set start_before=now()-interval '1 minute' where id='${id}'`);
  l=(await t('programList')).v||[]; me=l.find(x=>x.id===id); const r2 = me ? await t('programStart', id, true, false) : null; const last2 = r2?.ok ? await finished(40000) : null; ev({ step:'S4 expired execution', listed:!!me, valid:me?.valid, startOk:r2?.ok, startError:r2?.e, last:sum(last2), db:row(id) }); clear();
  a = approve('blockly'); id = a[1].id; const sid = sql("select id from classroom_lab_sessions where state='active' order by created_at desc limit 1"); const end = py('end-session', sid);
  l=(await t('programList')).v||[]; me=l.find(x=>x.id===id); const r3 = me ? await t('programStart', id, true, false) : null; const last3 = r3?.ok ? await finished(40000) : null; ev({ step:'S4 Lab Session ended before claim', endResp:end.slice(0,120), listed:!!me, valid:me?.valid, startOk:r3?.ok, startError:r3?.e, last:sum(last3), db:row(id) }); clear(); py('session'); }
// S5 device revoked
if (want('S5')) { clear(); const a = approve('blockly'); const id = a[1].id; const dev = sql("select id from robot_devices where name like 'qa2-desktop-station%' limit 1"); sql(`update robot_devices set status='revoked' where id='${dev}'`);
  const l = await t('programList'); ev({ step:'S5 device revoked: list', ok:l.ok, error:l.e }); const r = await t('programStart', id, true, false); const last = r.ok ? await finished(40000) : null; ev({ step:'S5 device revoked: start', ok:r.ok, error:r.e, last:sum(last), db:row(id) });
  sql(`update robot_devices set status='active' where id='${dev}'`); clear(); }
// S6b revocation detected immediately by a guarded call while the run is in progress
if (want('S6b')) { clear(); const a = approve('blockly'); const id = a[1].id; await t('programList'); await t('programStart', id, true, false); await wait(2000);
  sql(`update memberships set status='suspended' where user_id='${A.operator.userId}'`); const g = await t('programList'); const st = (await t('operatorStatus')).v; const mid = (await t('programStatus')).v;
  ev({ step:'S6b guarded call right after revoke', guardedCall:{ ok:g.ok, error:g.e }, operator:st, runningAfterRevoke:mid.running===id, stopAvailable:true });
  const stopOk = (await t('programStop')); ev({ step:'S6b Stop after revoke', stopCall:stopOk.ok ? stopOk.v : stopOk.e }); const last = await finished(60000); ev({ step:'S6b final', last:sum(last), db:row(id) });
  sql(`update memberships set status='active' where user_id='${A.operator.userId}'`); clear(); }
// S6 revocation of Operator DURING execution
if (want('S6')) { clear(); const a = approve('python'); const id = a[1].id; await t('programList'); await t('programStart', id, true, false); await wait(2000);
  sql(`update memberships set status='suspended' where user_id='${A.operator.userId}'`); const t0 = Date.now(); let revokedAt = null; let st;
  while (Date.now()-t0 < 45000) { st = (await t('operatorStatus')).v; if (!st.authorized) { revokedAt=(Date.now()-t0)/1000; break; } await wait(1000); }
  const mid = (await t('programStatus')).v; ev({ step:'S6 operator revoked mid-run', revokedAfterSeconds:revokedAt, operator:st, programStillRunning:!!mid.running, stopAvailable:(await t('programStop')).ok });
  const list = await t('programList'); ev({ step:'S6 list after revoke', ok:list.ok, error:list.e }); const last = await finished(60000); ev({ step:'S6 final', last:sum(last), db:row(id) });
  sql(`update memberships set status='active' where user_id='${A.operator.userId}'`); clear(); const re = await login(t,'operator'); ev({ step:'S6 re-login after restore', ok:re.ok }); }
await app.close();
