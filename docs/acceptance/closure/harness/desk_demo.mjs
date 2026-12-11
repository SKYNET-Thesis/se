import { _electron as electron } from '/home/quangduc/Code/vista/se-closure/web/robot-edu/node_modules/playwright/index.mjs';
const S=process.env.QA2, D=S+'/desk-demo';
const app = await electron.launch({ executablePath:process.env.DESK_EXE||'/home/quangduc/Code/vistadesktop/vista-lab-station-sec1/dist/sec1-0.3.5/linux-unpacked/vista-lab-station', args:['--no-sandbox',`--user-data-dir=${D}/userdata`], env:{ ...process.env, HOME:D+'/home', XDG_CONFIG_HOME:D+'/home/.config', XDG_DATA_HOME:D+'/home/.local/share' }, timeout:60000 });
const win = await app.firstWindow(); await win.waitForLoadState('domcontentloaded'); await win.waitForTimeout(2500);
const t = (fn,...a) => win.evaluate(async ([fn,a]) => { try { return { ok:true, v: await window.vista[fn](...a) }; } catch (e) { return { ok:false, e:String(e.message||e).replace(/^Error invoking remote method '[^']*': (Error: )?/,'').slice(0,160) }; } }, [fn,a]);
const cfg = (await t('getCfg')).v; console.log('EVIDENCE '+JSON.stringify({ step:'demo-mode config', mock:cfg.mock, educationApi:cfg.educationApi||null }));
const hw = [['programList'],['programPreflight'],['programStart','x',true,false],['lelabStart',true],['lelabArm',true],['edgeConnect',{}],['edgeCalibrationStart',{}],['physicalCommissioningArm',true],['teleopConfigurePair',{}],['teleopEnable'],['teleopStep',{}],['safetyReset',true],['runPolicy',{}],['selectRoboticsPython'],['selectRoboticsSource'],['setRuntimeProfile',{}],['selectIotCredential'],['onboardingSaveDevices',{}],['onboardingImportCalibration',{}],['onboardingFinalize',{}]];
const rows=[]; for (const [fn,...a] of hw) { const r = await t(fn,...a); rows.push({ fn, ok:r.ok, error:r.e||null }); }
console.log('EVIDENCE '+JSON.stringify({ step:'demo-mode hardware matrix', allDenied: rows.every(r=>!r.ok), rows }));
const lg = await t('operatorLogin',{ email:'x@y.test', password:'p' }); console.log('EVIDENCE '+JSON.stringify({ step:'demo-mode operator login', ok:lg.ok, error:lg.e }));
await app.close();
