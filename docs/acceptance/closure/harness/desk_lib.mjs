import { _electron as electron } from '/home/quangduc/Code/vista/se-closure/web/robot-edu/node_modules/playwright/index.mjs';
import fs from 'node:fs';
export const S=process.env.QA2, D=S+'/desk', A=JSON.parse(fs.readFileSync(S+'/desk_accounts.json','utf8'));
export async function launch(extraEnv={}) {
  const app = await electron.launch({ executablePath:process.env.DESK_EXE||'/home/quangduc/Code/vistadesktop/vista-lab-station-sec1/dist/sec1-0.3.5/linux-unpacked/vista-lab-station',
    args:['--no-sandbox',`--user-data-dir=${D}/userdata`], env:{ ...process.env, HOME:D+'/home', XDG_CONFIG_HOME:D+'/home/.config', XDG_DATA_HOME:D+'/home/.local/share', ...extraEnv }, timeout:60000 });
  const win = await app.firstWindow(); await win.waitForLoadState('domcontentloaded'); await win.waitForTimeout(2500);
  const t = (fn,...a) => win.evaluate(async ([fn,a]) => { try { return { ok:true, v: await window.vista[fn](...a) }; } catch (e) { return { ok:false, e:String(e.message||e).replace(/^Error invoking remote method '[^']*': (Error: )?/,'').slice(0,200) }; } }, [fn,a]);
  return { app, win, t };
}
export const ev = (o) => console.log('EVIDENCE ' + JSON.stringify(o));
export const login = (t, who) => t('operatorLogin', { email: A[who].email, password: A.PW });
