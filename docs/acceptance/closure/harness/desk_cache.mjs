// P2-4 safety: the reused device ACCESS token must not keep a revoked/suspended device authorised inside one app session.
import { launch, ev, login } from './desk_lib.mjs';
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const sql = (q) => execFileSync('psql',[process.env.VISTA_E2E_ADMIN_DATABASE_URL,'-Atqc',q],{encoding:'utf8'}).trim();
const DEV = JSON.parse(fs.readFileSync(process.env.QA2+'/desk_devices.json','utf8')).desktop_A;
const { app, t } = await launch(); await login(t, 'operator');
const rows = [];
rows.push(['list (device active)', (await t('programList')).ok]);
for (const status of ['suspended','revoked']) { sql(`update robot_devices set status='${status}' where id='${DEV}'`); const r = await t('programList'); rows.push([`list right after device ${status}`, r.ok ? 'ALLOWED' : r.e]); }
sql(`update robot_devices set status='active' where id='${DEV}'`); rows.push(['list after restore', (await t('programList')).ok]);
ev({ step: 'P2-4 reused token vs revoked device', rows }); await app.close();
