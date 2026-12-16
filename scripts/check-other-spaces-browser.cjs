// The sidebar says which computer each SpaleSpace is on: the ones here under "This computer", the ones open on the
// person's other computers under that computer's name; Settings turns it off. Which computers are asked, and how, is
// tested in src-tauri/src/other_spaces.rs.
const { inBrowser } = require('./fixture-browser.cjs');

const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';
const f=window.__fixture={asked:[],remote:[],saved:{},answer:{computers:[]}};
const base={otherSpaces:async again=>{f.asked.push(again);return structuredClone(f.answer);},getSettings:async()=>null,
 remoteConnect:async(reach,name)=>{f.remote.push(['connect',reach.host,name]);return{};},
 remoteCall:async(name,method,params)=>{f.remote.push([method,name]);return method==='terminal.list'?[{id:'h1',name:'Rey',type:'agent',cliId:'claude',isActive:true},{id:'h2',name:'Pip',type:'agent',cliId:'codex',isActive:true},{id:'h9',name:'Another',type:'shell',isActive:true}]:method==='overview'?{swarms:[],chats:[]}:true;}};
window.spalestudio=new Proxy(base,{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {useSettingsStore}=await import('/stores/settings-store.ts');
useSettingsStore.setState(s=>({settings:{...s.settings,sshComputers:[{id:'harbour',name:'Harbour',host:'192.168.50.9',user:'me'},{id:'lab',name:'LAB-PC',host:'lab-pc',user:'me'}]},updateSettings:async over=>{Object.assign(f.saved,over);useSettingsStore.setState(n=>({settings:{...n.settings,...over}}));}}));
const {useOpenWorkspacesStore}=await import('/stores/open-workspaces-store.ts');
const {useTerminalStore}=await import('/stores/terminal-store.ts');
const {useTerminalRemoteStore}=await import('/stores/terminal-remote-store.ts');
const {useOtherSpaces,lookForOtherSpaces,joined,runsOn}=await import('/lib/other-spaces.ts');
const entry=(key,id,name)=>({key,kind:'terminals',name,workspaceId:id,workspaceName:name,contents:['terminals'],renamed:false});
useOpenWorkspacesStore.setState({entries:[entry('e1','w1','SpaleStudio'),entry('e2','w2','Website on the lab computer')],activeKey:'e1'});
const tile=(id,ws,name)=>({id,name,type:'shell',isActive:true,workspaceId:ws,cwd:'C:/work',createdAt:1});
useTerminalStore.setState({sessions:[tile('t1','w1','Shell'),tile('t2','w1','Shell 2'),tile('t3','w2','ssh'),tile('t4','w2','ssh 2')],activeId:'t1'});
const ssh=(host,seen={})=>({remote:{kind:'ssh',processId:'p',host},seen});
useTerminalRemoteStore.setState({byId:{t3:ssh('LAB-PC'),t4:ssh('lab-pc')}});
const {Sidebar}=await import('/components/layout/Sidebar.tsx');
const {RemoteStudio,useRemoteStudio}=await import('/components/workspace/RemoteStudio.tsx');
const {OtherSpacesSection}=await import('/components/workspace/OtherSpacesSection.tsx');
await import('/components/workspace/ssh-settings.css');
f.studio=useRemoteStudio;f.look=lookForOtherSpaces;f.store=useOtherSpaces;f.settings=useSettingsStore;f.joined=joined;f.runsOn=runsOn;f.ssh=ssh;
f.on={computers:[{id:'harbour',name:'Harbour',state:'on',spaces:[{id:'s1',name:'Harbour notes',terminals:['h1','h2']},{id:'s2',name:'A much longer name than the sidebar has room for',terminals:['h9']}]},{id:'lab',name:'LAB-PC',state:'off',spaces:[]}]};
const root=createRoot(document.getElementById('root'));
f.draw=({collapsed=false,settings=false}={})=>{root.render(React.createElement('div',{style:{display:'flex',height:640}},
 React.createElement('div',{id:'side',style:{display:'flex',height:640,width:collapsed?56:260}},React.createElement(Sidebar,{collapsed,width:260,onCollapsedChange(){},onWidthChange(){}})),
 settings&&React.createElement('div',{id:'set',className:'sss',style:{width:620,padding:20}},React.createElement(OtherSpacesSection)),
 React.createElement(RemoteStudio)));return true;};
f.draw();
f.ready=true;`;

void inBrowser({ name: 'other-spaces', port: 5244, module: module_, viewport: [1100, 760], packages: ['@xterm/xterm', '@xterm/addon-webgl'], run: async ({ check, click, evaluate, settle, shot, theme }) => {
  const heads = `[...document.querySelectorAll('.sb-computer-name')].map(n=>n.textContent).join('|')`;
  await settle(`__fixture.asked.length>0&&document.querySelectorAll('.sb-row').length===2`);
  await check('While no other computer answers, nothing is added over the SpaleSpaces here', `${heads}===''&&!document.querySelector('.sb-elsewhere')`);
  await check('A SpaleSpace whose terminals are all on one other computer says so, the others do not', `(()=>{const on=[...document.querySelectorAll('.sb-runs-on')];return on.length===1&&on[0].textContent==='LAB-PC'&&on[0].closest('.sb-row').textContent.includes('Website')})()`);
  await evaluate(`__fixture.answer=__fixture.on;__fixture.look().then(()=>true)`);
  await settle(`document.querySelectorAll('.sb-elsewhere').length===2`);
  await check('This computer stands over the ones here, the other computer over its own, and one that is off is not there', `${heads}==='This computer|Harbour'||${heads}`);
  await check('Each of its SpaleSpaces has its name, and its terminals are counted', `[...document.querySelectorAll('.sb-elsewhere')].map(n=>n.textContent).join('|')==='Harbour notes2|A much longer name than the sidebar has room for'`);
  await check('Nothing is wider than the sidebar', `(()=>{const side=document.querySelector('#side .sidebar').getBoundingClientRect();return [...document.querySelectorAll('.sb-computer,.sb-elsewhere,.sb-runs-on,.sb-row')].every(n=>n.getBoundingClientRect().right<=side.right+.5)})()`);
  await shot('side-dark', '#side');
  await theme('light');
  await shot('side-light', '#side');
  await theme('graphite');
  await click('.sb-computer.is-other');
  await check('A press on the computer folds its list and says how many', `!document.querySelector('.sb-elsewhere')&&document.querySelector('.sb-computer-said').textContent==='2'`);
  await click('.sb-computer.is-other');
  await click('.sb-elsewhere');
  await settle(`!!document.querySelector('.rst-space')&&document.querySelectorAll('.rst-list li').length===2`);
  await check('A press on one opens it here, with its own terminals alone and the first one on', `document.querySelector('.rst-hd b').textContent==='SpaleStudio on Harbour'&&document.querySelector('.rst-space b').textContent==='Harbour notes'&&[...document.querySelectorAll('.rst-list li b')].map(n=>n.textContent).join()==='Rey,Pip'&&document.querySelector('.rst-list button.is-on b')?.textContent==='Rey'`);
  await shot('opened-dark', '.rst');
  await click('.rst-space button');
  await check('All terminals shows the others there too', `document.querySelectorAll('.rst-list li').length===3`);
  await evaluate(`__fixture.studio.getState().close();__fixture.draw({collapsed:true})`);
  await settle(`!!document.querySelector('.sb-computer-tile')`);
  await check('Folded to the narrow bar, one mark stands for that computer', `document.querySelectorAll('.sb-computer-tile').length===1&&document.querySelector('.sb-computer-tile').getAttribute('aria-label').includes('Harbour notes')`);
  await shot('rail-dark', '#side');
  await evaluate(`__fixture.draw({settings:true})`);
  await settle(`document.querySelectorAll('#set .sss-line').length===4`);
  await check('Settings says what each saved computer answered, and who may ask', `(()=>{const t=document.querySelector('#set').textContent;return t.includes('2 SpaleSpaces open: Harbour notes')&&t.includes('Off, or out of reach now.')&&t.includes('secret token')&&document.querySelector('#set .sss-switch').checked})()`);
  await shot('settings-dark', '#set');
  await evaluate(`__fixture.asked.length=0;document.querySelector('#set .sss-btn').click();true`);
  await settle(`__fixture.asked.includes(true)`);
  await check('Ask again also asks the ones that were left alone', `__fixture.asked.includes(true)`);
  await click('#set .sss-switch');
  await settle(`!document.querySelector('.sb-elsewhere')`);
  await check('Turned off, the sidebar is as before and the choice is kept', `${heads}===''&&!document.querySelector('.sb-elsewhere')&&__fixture.saved.otherComputersSpaces===false`);
  await evaluate(`__fixture.asked.length=0;window.dispatchEvent(new Event('focus'));true`);
  await check('And no computer is asked any more', `__fixture.asked.length===0`);
  await check('A computer that misses one answer keeps its rows for a moment, and one that goes off does not', `(()=>{const on=__fixture.on.computers,seen=new Map([['harbour',1000]]),now=state=>[{id:'harbour',name:'Harbour',state,spaces:[]}];return __fixture.joined(on,now('quiet'),seen,60000)[0].spaces.length===2&&__fixture.joined(on,now('quiet'),seen,200000)[0].spaces.length===0&&__fixture.joined(on,now('off'),seen,2000)[0].state==='off'})()`);
  await check('A SpaleSpace on several computers, or partly here, is not said to be on one', `(()=>{const {runsOn,ssh}=__fixture,saved=[{id:'x',name:'Harbour',host:'192.168.50.9',user:''}],two=[{id:'a'},{id:'b'}];return runsOn(two,{a:ssh('192.168.50.9')},saved)===null&&runsOn(two,{a:ssh('192.168.50.9'),b:ssh('lab-pc')},saved)===null&&runsOn(two,{a:ssh('192.168.50.9'),b:ssh('192.168.50.9')},saved)==='Harbour'&&runsOn([],{},saved)===null})()`);
} });
