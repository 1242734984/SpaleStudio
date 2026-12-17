// SpaleStudio updating itself: what Settings > General and the sidebar's card show at every step, that nothing is
// downloaded or closed before the person asks, and that a window that stays open installs nothing.
const { inBrowser } = require('./fixture-browser.cjs');

const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/settings.css';
const f=window.__fixture={calls:[],saved:[],opened:[]};
let tell=()=>{};
const base={installed:'1.8.98',canInstall:true,page:'https://example.com/releases',checkedAt:null,error:null};
const release={version:'1.8.99',published:'2026-12-18',notes:['A SpaleSpace opens twice as fast.','The sidebar keeps its width after a restart, also when the window was made smaller in the meantime and the list is long enough to scroll.','Codex asks less often.'],size:20541345,received:0};
let now={...base,phase:'idle'};
f.set=next=>{now={...base,...next};tell(now);return true;};
f.release=release;
const native={
 getSettings:async()=>({}),saveSettings:async p=>{f.saved.push(p);return true;},
 appUpdateState:async()=>now,appUpdateOutcome:async()=>f.outcome??null,
 appUpdateCheck:async()=>{f.calls.push('check');tell({...now,phase:'checking'});await new Promise(r=>{f.answer=r});return now;},
 appUpdateDownload:async()=>{f.calls.push('download');if(f.refuse)throw Error(f.refuse);now={...base,...release,phase:'downloading'};tell(now);return now;},
 appUpdateCancel:async()=>{f.calls.push('cancel');now={...base,...release,phase:'available'};return now;},
 appUpdateArm:async project=>{f.calls.push('arm '+project);return now;},
 appUpdateDisarm:async()=>{f.calls.push('disarm');return now;},
 onAppUpdate:cb=>{tell=cb;return()=>{};},
 openExternalUrl:async url=>{f.opened.push(url);},
 isFloatingWindow:()=>false,
};
window.spalestudio=new Proxy(native,{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const update=await import('/stores/app-update-store.ts');
const {useSettingsStore}=await import('/stores/settings-store.ts');
const {useToastStore}=await import('/stores/toast-store.ts');
const {useTerminalStore}=await import('/stores/terminal-store.ts');
const {useChatStore}=await import('/stores/chat-store.ts');
const close=await import('/lib/app-close.ts');
const {useProjectStore}=await import('/stores/project-store.ts');
f.reopened=[];useProjectStore.setState({currentFilePath:'C:/boats/Boats.spv',requestOpenProjectFromPath:async file=>{f.reopened.push(file);return true;}});
f.nothingOpen=()=>{useProjectStore.setState({currentFilePath:null});return true;};
const {UpdateSettings,SidebarUpdate}=await import('/components/update/AppUpdate.tsx');
const {SidebarFooter}=await import('/components/layout/SidebarFooter.tsx');
await useSettingsStore.getState().loadSettings();
f.settings=useSettingsStore;f.toasts=()=>useToastStore.getState().toasts.map(t=>t.type+':'+t.message);
f.chats=n=>{useChatStore.setState({threads:Object.fromEntries(Array.from({length:n},(_,i)=>['t'+i,{id:'t'+i,status:'running'}]))});return true;};
f.follow=()=>{f.stop?.();f.stop=update.followAppUpdate();return true;};
// What App.tsx hands over: 'stays' is a person who kept the window open, 'fails' a session that could not be saved.
f.closing='closes';
close.setAppCloser(async beforeEnd=>{f.calls.push('close');if(f.closing==='fails')throw Error('Project session save failed.');if(f.closing==='stays')return false;await beforeEnd();if(f.closing==='late')throw Error('Another native window close is still in progress.');return true;});
const h=React.createElement;
createRoot(document.getElementById('root')).render(h('div',{style:{display:'flex',gap:28,padding:24,alignItems:'flex-start'}},
 h('div',{id:'side',className:'sidebar',style:{position:'relative',width:262,height:340,display:'flex',flexDirection:'column',justifyContent:'flex-end',background:'var(--bg-secondary)'}},h(SidebarUpdate,{collapsed:false}),h(SidebarFooter,{collapsed:false})),
 h('div',{id:'rail',className:'sidebar is-collapsed',style:{position:'relative',width:52,height:340,display:'flex',flexDirection:'column',justifyContent:'flex-end',background:'var(--bg-secondary)'}},h(SidebarUpdate,{collapsed:true}),h(SidebarFooter,{collapsed:true})),
 h('div',{id:'settings',className:'settings-section',style:{width:640}},h(UpdateSettings))));
f.side=()=>document.querySelector('#side .upd-side')?.innerText??null;
f.card=()=>document.querySelector('#settings .upd-card')?.innerText??null;
f.press=(where,text)=>{const b=[...document.querySelectorAll(where+' button')].find(n=>(n.textContent.trim()||n.title)===text);if(!b)return 'no '+text;if(b.disabled)return 'off';b.click();return true;};
f.gear=()=>[...document.querySelectorAll('.sb-foot-gear')].map(n=>n.classList.contains('has-update')+':'+n.title);
f.took=()=>f.calls.splice(0).join();
f.follow();
f.ready=true;`;

void inBrowser({ name: 'app-update', port: 5297, module: module_, viewport: [1060, 640], packages: ['@xterm/xterm', '@xterm/addon-webgl'], run: async ({ check, evaluate, settle, shot, theme }) => {
  const press = (where, text) => evaluate(`__fixture.press(${JSON.stringify(where)},${JSON.stringify(text)})`);
  await settle(`!!__fixture.card()`);
  await check('Settings say which version runs, and the sidebar says nothing when there is nothing to say', `(__fixture.card().includes('SpaleStudio 1.8.98')&&__fixture.card().includes('Not checked')&&__fixture.side()===null&&__fixture.gear().every(g=>g==='false:Settings'))||[__fixture.card(),__fixture.side(),__fixture.gear()]`);
  await check('Nothing was asked by itself in the first moments', `__fixture.took()===''`);

  await press('#settings', 'Check for updates');
  await settle(`__fixture.card().includes('Looking for a newer version')`);
  await check('While it looks the button cannot be pressed again', `__fixture.press('#settings','Checking\u2026')==='off'`);
  await evaluate(`(__fixture.set({phase:'current',checkedAt:Date.now()}),__fixture.answer(),true)`);
  await settle(`__fixture.card().includes('newest version')`);
  await check('With nothing newer it says so and when it looked', `(/This is the newest version\\. Checked at \\d/.test(__fixture.card())&&__fixture.side()===null&&__fixture.took()==='check')||__fixture.card()`);
  await shot('current', '#settings');

  await evaluate(`__fixture.set({...__fixture.release,phase:'available',checkedAt:Date.now()})`);
  await settle(`!!__fixture.side()`);
  await check('A newer version has a card in the sidebar, a mark on the gear in both widths, and what is new in Settings', `(__fixture.side().includes('SpaleStudio 1.8.99')&&__fixture.side().includes('You have 1.8.98')&&__fixture.gear().every(g=>g==='true:Settings: SpaleStudio 1.8.99 is out')&&!document.querySelector('#rail .upd-side')&&__fixture.card().includes('What is new in 1.8.99')&&document.querySelectorAll('.upd-news li').length===3)||[__fixture.side(),__fixture.gear(),__fixture.card()]`);
  await check('It is only said: nothing was downloaded', `__fixture.took()===''`);
  await shot('available', '#root');
  await press('#side', 'What is new');
  await check('"What is new" opens Settings at General', `__fixture.settings.getState().isOpen&&__fixture.settings.getState().activeSection==='general'`);

  await press('#side', 'Update now');
  await settle(`__fixture.side().includes('Downloading')`);
  await evaluate(`__fixture.set({...__fixture.release,phase:'downloading',received:7200000})`);
  await settle(`__fixture.side().includes('7.2 MB of 20.5 MB')`);
  await check('The download shows what has arrived, the same in both places', `(__fixture.took()==='download'&&__fixture.card().includes('7.2 MB of 20.5 MB')&&[...document.querySelectorAll('[role=progressbar]')].map(n=>n.getAttribute('aria-valuenow')).join()==='35,35')||[__fixture.side(),__fixture.card()]`);
  await shot('downloading', '#root');
  await press('#settings', 'Cancel');
  await settle(`__fixture.side().includes('You have')`);
  await check('A cancelled download can be started again', `__fixture.took()==='cancel'&&__fixture.side().includes('Update now')`);

  await evaluate(`__fixture.set({...__fixture.release,phase:'available',error:'GitHub could not be reached. Check the internet connection and try again.'})`);
  await settle(`__fixture.side().includes('could not be reached')`);
  await shot('failed', '#root');
  await press('#settings', 'Open the releases page');
  await check('A download that failed says why, can be tried again, and the page is one click away', `(__fixture.side().includes('Update now')&&__fixture.opened.join()==='https://example.com/releases')||__fixture.opened`);

  await evaluate(`__fixture.set({...__fixture.release,phase:'ready',received:20541345})&&__fixture.chats(2)`);
  await settle(`__fixture.side().includes('2 agents are working')`);
  await check('Before the restart it says what happens and which work would stop', `(__fixture.card().includes('opens again with what is open now')&&__fixture.card().includes('2 agents are working now and would be stopped.')&&__fixture.took()==='')||__fixture.card()`);
  await shot('ready', '#root');
  await theme('light');
  await shot('ready-light', '#root');
  await theme('graphite');
  await evaluate(`__fixture.chats(0)`);
  await settle(`!__fixture.side().includes('working')`, 5000);
  await check('When they are done the warning goes away by itself', `!__fixture.side().includes('working')&&!__fixture.card().includes('working')`);

  await evaluate(`(__fixture.closing='stays',true)`);
  await press('#side', 'Restart and update');
  await settle(`__fixture.calls.includes('disarm')&&__fixture.side().includes('Restart and update')`);
  await check('When the person keeps the window open, the installer is never prepared', `(t=>t==='close,disarm'||t)(__fixture.took())`);
  await evaluate(`(__fixture.closing='fails',true)`);
  await press('#side', 'Restart and update');
  await settle(`__fixture.side().includes('Project session save failed.')`);
  await check('When the session cannot be saved it stays open and says so', `(t=>(t==='close,disarm'&&__fixture.card().includes('Project session save failed.'))||t)(__fixture.took())`);
  await evaluate(`(__fixture.closing='late',true)`);
  await press('#side', 'Restart and update');
  await settle(`__fixture.side().includes('still in progress')`);
  await check('A close that fails at the very end takes the installer back', `(t=>t==='close,arm C:/boats/Boats.spv,disarm'||t)(__fixture.took())`);
  await evaluate(`(__fixture.closing='closes',true)`);
  await press('#settings', 'Restart and update');
  await settle(`__fixture.side().includes('Closing')`);
  await check('A close that goes through prepares the installer once and nothing can be pressed any more', `(t=>(t==='close,arm C:/boats/Boats.spv'&&__fixture.press('#side','Closing\u2026')==='off')||t)(__fixture.took())`);
  await evaluate(`(async()=>{const u=await import('/stores/app-update-store.ts');u.useAppUpdateStore.setState({restarting:false});return true})()`);

  await press('#side', 'Not now');
  await settle(`__fixture.side()===null`);
  await check('Closed, the card stays closed for this version, kept in the settings; the gear keeps its mark', `(__fixture.saved.some(s=>s.dismissedNotices?.join()==='update-1.8.99')&&__fixture.gear()[0].startsWith('true')&&__fixture.card().includes('1.8.99'))||__fixture.saved`);
  await evaluate(`__fixture.set({...__fixture.release,version:'1.9.0',phase:'available'})`);
  await settle(`!!__fixture.side()`);
  await check('A later version has a card again', `__fixture.side().includes('SpaleStudio 1.9.0')`);

  await evaluate(`__fixture.set({...__fixture.release,phase:'available',canInstall:false})`);
  await settle(`__fixture.card().includes('was not put here by the installer')`);
  await check('A copy the installer did not put in place offers the page, never an update', `(!document.body.innerText.includes('Update now')&&__fixture.card().includes('Open its page'))||document.body.innerText`);

  await evaluate(`(document.querySelector('#settings [role=switch]').click(),true)`);
  await settle(`document.querySelector('#settings [role=switch]').getAttribute('aria-checked')==='false'`);
  await check('Looking by itself can be turned off', `(__fixture.saved.at(-1)?.checkForUpdates===false&&document.querySelector('#settings [role=switch]').getAttribute('aria-checked')==='false')||__fixture.saved`);

  const { releaseManifest } = await import('./release-manifest.mjs');
  const made = { name: 'SpaleStudio_1.9.0_x64-setup.exe', bytes: Buffer.from('setup'), version: '1.9.0', published: '2026-12-18',
    notes: 'A sentence.\n\n- **Faster**: a SpaleSpace opens\n  twice as fast.\n- See [the page](https://example.com).\n\nSHA-256: `12`' };
  const refused = (() => { try { releaseManifest({ ...made, version: '1.9.1' }); return false; } catch { return true; } })();
  await check('The file a release carries names its own installer, and what is new in plain words', JSON.stringify(releaseManifest(made)) === JSON.stringify({
    v: 1, version: '1.9.0', published: '2026-12-18', notes: ['Faster: a SpaleSpace opens twice as fast.', 'See the page.'],
    installer: { name: made.name, size: 5, sha256: require('node:crypto').createHash('sha256').update('setup').digest('hex') },
  }) && refused ? 'true' : JSON.stringify(JSON.stringify(releaseManifest(made))));

  await evaluate(`(__fixture.outcome={from:'1.8.98',to:'1.8.99',installed:true,project:'C:/boats/Boats.spv'},__fixture.nothingOpen(),__fixture.follow())`);
  await settle(`__fixture.toasts().length===1`);
  await evaluate(`(__fixture.outcome={from:'1.8.98',to:'1.8.99',installed:false,project:null},__fixture.follow())`);
  await settle(`__fixture.toasts().length===2`);
  await check('The next start says whether the update was really installed', `JSON.stringify(__fixture.toasts())===JSON.stringify(['success:SpaleStudio was updated to 1.8.99','error:The update to 1.8.99 was not installed. This is still 1.8.98.'])||__fixture.toasts()`);
  await check('and opens the project that was open', `__fixture.reopened.join()==='C:/boats/Boats.spv'||__fixture.reopened`);
} });
