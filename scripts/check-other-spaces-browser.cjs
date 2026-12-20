// The sidebar says which computer each SpaleSpace and chat is on: the ones here under "This computer", the ones on the
// person's other computers under that computer's name, which stays in the list with the reason when nothing can be said
// of it; Settings turns it off. Which computers are asked, and how, is tested in src-tauri/src/other_spaces.rs; the page
// of another computer in check-remote-page-browser.cjs.
const { inBrowser } = require('./fixture-browser.cjs');

const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/components/browser/browser.css';
const f=window.__fixture={asked:[],remote:[],saved:{},answer:{computers:[]},events:[]};
const base={otherSpaces:async again=>{f.asked.push(again);return structuredClone(f.answer);},getSettings:async()=>null,
 remoteConnect:async(reach,name)=>{f.remote.push(['connect',reach.host,name]);return{};},
 onRemoteEvent:cb=>{f.events.push(cb);return()=>{f.events=f.events.filter(one=>one!==cb);};},
 remoteCall:async(name,method,params)=>{f.remote.push([method,name]);return method==='terminal.list'?[{id:'h1',name:'Rey',type:'agent',cliId:'claude',isActive:true},{id:'h2',name:'Pip',type:'agent',cliId:'codex',isActive:true},{id:'h9',name:'Another',type:'shell',isActive:true}]:method==='overview'?{swarms:[],chats:[]}:method==='sessions.list'?{sessions:f.on.computers[0].spaces.flatMap(s=>s.shells.map(({cli,...t})=>({...t,cliId:cli,workspaceId:s.id})))}:method==='workspaces.list'?{workspaces:f.on.computers[0].spaces.map(s=>({id:s.id,name:s.name,sessionIds:s.terminals}))}:method==='chat.read'?{id:params.id,title:'Plan the week',items:[]}:true;}};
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
f.on={computers:[{id:'harbour',name:'Harbour',state:'on',version:'1.8.96',spaces:[{id:'s1',name:'Harbour notes',terminals:['h1','h2'],shells:[{id:'h1',name:'Rey',cli:'claude',state:'working'},{id:'h2',name:'Pip',cli:'codex',state:'asking'}],swarm:null},{id:'s2',name:'A much longer name than the sidebar has room for',terminals:['h9'],shells:[{id:'h9',name:'Sol',cli:'gemini',state:'idle'}],swarm:null}],chats:[{id:'c1',title:'Plan the week',provider:'claude',status:'idle',updatedAt:1}]},
 {id:'lab',name:'LAB-PC',state:'off',spaces:[],chats:[]},{id:'known:192.168.50.77',name:'Quay',state:'on',spaces:[],chats:[],known:{host:'192.168.50.77',port:22,user:'me'}}]};
const {useChatStore}=await import('/stores/chat-store.ts');
useChatStore.setState({listLoaded:true,threads:{a:{id:'a',title:'Why the build is slow',provider:'claude',status:'idle',updatedAt:2,hasContent:true}}});
f.rows=useOpenWorkspacesStore;f.terminals=useTerminalStore;f.entry=entry;f.tile=tile;f.stages=(await import('/stores/space-stage-store.ts')).useSpaceStageStore;f.launch=await import('/stores/space-launch-store.ts');
f.newOn=[];window.addEventListener('spalestudio:new-space-on',e=>f.newOn.push(e.detail.computerId));
const root=createRoot(document.getElementById('root'));
f.draw=({collapsed=false,settings=false}={})=>{root.render(React.createElement('div',{style:{display:'flex',height:640}},
 React.createElement('div',{id:'side',style:{display:'flex',height:640,width:collapsed?56:260}},React.createElement(Sidebar,{collapsed,width:260,onCollapsedChange(){},onWidthChange(){}})),
 settings&&React.createElement('div',{id:'set',className:'sss',style:{width:620,padding:20}},React.createElement(OtherSpacesSection)),
 React.createElement(RemoteStudio)));return true;};
f.draw();
f.ready=true;`;

void inBrowser({ name: 'other-spaces', port: 5244, module: module_, viewport: [1100, 760], packages: ['@xterm/xterm', '@xterm/addon-webgl'], run: async ({ check, click, evaluate, settle, shot, theme }) => {
  const heads = `[...document.querySelectorAll('.sb-entries .sb-computer-name, .sb-list .sb-computer-name')].filter((n,i,all)=>all.indexOf(n)===i).map(n=>n.textContent).join('|')`;
  const group = name => `document.querySelector('[role=group][aria-label="SpaleSpaces on ${name}"]')`;
  const says = name => `${group(name)}.querySelector('.sb-computer-state').textContent`;
  await settle(`__fixture.asked.length>0&&document.querySelectorAll('.sb-row').length===2`);
  await check('Once asked, a saved computer that said nothing is not made up', `!document.querySelector('.sb-elsewhere')`);
  await evaluate(`__fixture.answer=__fixture.on;__fixture.look().then(()=>true)`);
  await settle(`document.querySelectorAll('.sb-elsewhere').length===2`);
  await check('This computer stands over the ones here, then every other computer, also one that is off and one only an ssh from here knows', `${heads}==='This computer|Harbour|LAB-PC|Quay'||${heads}`);
  await check('One that is off says so, one with nothing open says that', `(${says('LAB-PC')}==='Off or out of reach'&&${says('Quay')}==='Nothing open'&&${says('Harbour')}==='Connected')||[${says('LAB-PC')},${says('Quay')},${says('Harbour')}].join()`);
  await check('A SpaleSpace made here whose terminals are all on one other computer stands under it', `(()=>{const g=${group('LAB-PC')};return g.textContent.includes('Website on the lab computer')&&[...document.querySelectorAll('.sb-row')].filter(n=>n.textContent.includes('Website')).length===1})()`);
  await check('Each of its SpaleSpaces has its name and its terminals, with the agent and what it is doing', `(()=>{const g=${group('Harbour')};return ([...g.querySelectorAll('.sb-row-label')].map(n=>n.textContent).join('|')==='Harbour notes|A much longer name than the sidebar has room for'&&[...g.querySelectorAll('.sb-sub-label')].map(n=>n.textContent).join()==='Rey,Pip,Sol'&&[...g.querySelectorAll('.sb-sub-state')].map(n=>n.dataset.state).join()==='running,asking')||g.textContent})()`);
  await check('Nothing is wider than the sidebar', `(()=>{const side=document.querySelector('#side .sidebar').getBoundingClientRect();return [...document.querySelectorAll('.sb-computer,.sb-elsewhere,.sb-runs-on,.sb-row,.sb-sub-item')].every(n=>n.getBoundingClientRect().right<=side.right+.5)})()`);
  await check('The chats are divided the same way', `(()=>{const t=document.querySelector('.sb-chats').textContent;return (t.indexOf('This computer')<t.indexOf('Why the build is slow')&&t.indexOf('Why the build is slow')<t.indexOf('Harbour')&&t.indexOf('Harbour')<t.indexOf('Plan the week'))||t})()`);
  await shot('side-dark', '#side');
  await theme('light');
  await shot('side-light', '#side');
  await theme('graphite');
  // browser.css is in the page here, as it is once the Browser was open: its names once took a folded row apart.
  await evaluate(`document.querySelectorAll('.sb-row-chev.is-open').forEach(n=>n.click());true`);
  await settle(`!document.querySelector('.sb-row-chev.is-open')`);
  await check('A folded SpaleSpace keeps its name and its buttons beside the logos of what is in it', `(()=>{const rows=[...document.querySelectorAll('.sb-row')].map(n=>{const row=n.getBoundingClientRect(),w=q=>n.querySelector(q)?.getBoundingClientRect();return [n.textContent,Math.round(w('.sb-row-label').width),!!w('.sb-inside')&&w('.sb-inside').width<90,w('.sb-row-chev').right<=row.right,!w('.sb-row-more')||w('.sb-row-more').right<=row.right]});return (rows.length===4&&rows.every(x=>x[1]>60&&x[2]&&x[3]&&x[4]))||JSON.stringify(rows)})()`);
  await check('The heading of a computer without chats is its name alone', `(()=>{const t=[...document.querySelectorAll('.sb-chats-of')].map(n=>n.textContent).join('|');return t==='This computer1|Harbour1|Quay'||t})()`);
  await shot('folded-dark', '#side');
  await evaluate(`document.querySelectorAll('.sb-row-chev').forEach(n=>n.click());true`);
  await settle(`document.querySelectorAll('.sb-row-chev.is-open').length===4`);

  // A new SpaleSpace on another computer, from the setup to its open terminals: never under this computer.
  const boats = `(()=>{const at=[...document.querySelectorAll('.sb-entry')].filter(n=>n.textContent.includes('Boats')).map(n=>n.closest('[role=group]')?.getAttribute('aria-label')??'This computer');return at.join('|')==='SpaleSpaces on Harbour'||at.join('|')||'nowhere'})()`;
  await evaluate(`(()=>{const f=__fixture;f.stages.getState().setDrafts([{draftId:'d1',name:'Boats',step:'Setup · 2 shells',mode:'create',workspaceId:null,computer:'harbour'}]);f.rows.setState(s=>({entries:[...s.entries,{...f.entry('e3',undefined,'Boats'),spaceDraftId:'d1'}]}));return true})()`);
  await check('While it is being set up it stands under that computer', boats);
  await evaluate(`(()=>{const f=__fixture;f.token=f.launch.beginSpaceLaunch({workspaceId:null,ownerRowKey:'e3',projectId:null,name:'Boats',computer:'harbour',rows:[{key:'0',name:'Claude'},{key:'1',name:'Shell'}]});f.stages.getState().setDrafts([]);f.rows.setState(s=>({entries:s.entries.map(e=>e.key==='e3'?{...e,spaceDraftId:undefined}:e)}));return true})()`);
  await check('While its terminals open it does too', boats);
  await evaluate(`(()=>{const f=__fixture;f.rows.setState(s=>({entries:s.entries.map(e=>e.key==='e3'?{...e,workspaceId:'w3'}:e)}));f.terminals.setState(s=>({sessions:[...s.sessions,{...f.tile('t5','w3','Rey'),ssh:{computer:'harbour',cli:'claude'}}]}));f.launch.finishSpaceLaunch(f.token,'w3');f.launch.dismissSpaceLaunch(f.token);return true})()`);
  await check('And with its terminals open, before any ssh was seen running', boats);
  await evaluate(`__fixture.terminals.setState(s=>({sessions:s.sessions.filter(t=>t.id!=='t5')}));true`);
  await settle(`!document.querySelector('.sb-list').textContent.includes('Boats')`);
  await evaluate(`__fixture.rows.setState(s=>({entries:[...s.entries,__fixture.entry('e4','w3','Boats')]}));true`);
  await check('In the list again, as after a restart, it stands there before its terminals are open', boats);
  await evaluate(`__fixture.terminals.setState(s=>({sessions:[...s.sessions,__fixture.tile('t6','w3','Here')]}));true`);
  await check('With a terminal of this computer in it, it stands under this computer', `(()=>{const said=${boats};return said==='This computer'||said})()`);
  await evaluate(`(()=>{const f=__fixture;f.terminals.setState(s=>({sessions:s.sessions.filter(t=>t.id!=='t6')}));f.rows.setState(s=>({entries:s.entries.filter(e=>e.key!=='e4')}));return true})()`);
  await settle(`document.querySelectorAll('.sb-row').length===4`);
  await evaluate(`${group('Harbour')}.querySelector('.sb-computer-fold').click();true`);
  await settle(`!document.querySelector('.sb-elsewhere')`);
  await check('A press on the computer folds its list and says how many', `${group('Harbour')}.querySelector('.sb-computer-said').textContent==='2'`);
  await evaluate(`${group('Harbour')}.querySelector('.sb-computer-fold').click();true`);
  await settle(`document.querySelectorAll('.sb-elsewhere').length===2`);
  await check('One that is off has no "+", only a way to ask it again', `!${group('LAB-PC')}.querySelector('.is-add')&&!!${group('LAB-PC')}.querySelector('[aria-label="Ask LAB-PC again"]')`);
  await evaluate(`${group('Harbour')}.querySelector('.is-add').click();true`);
  await settle(`__fixture.newOn.length===1`);
  await check('"+" on a computer opens the menu for a SpaleSpace there', `__fixture.newOn.join()==='harbour'`);
  await evaluate(`${group('Quay')}.querySelector('.is-add').click();true`);
  await settle(`__fixture.newOn.length===2`);
  await check('One only an ssh knew is saved the first time it is used, and then has its own place', `(()=>{const saved=__fixture.settings.getState().settings.sshComputers.find(c=>c.name==='Quay');return (saved?.host==='192.168.50.77'&&saved.user==='me'&&__fixture.newOn[1]===saved.id&&__fixture.store.getState().computers.some(c=>c.id===saved.id&&!c.known))||JSON.stringify(saved??null)})()`);
  await evaluate(`__fixture.answer={computers:__fixture.on.computers.map(c=>c.known?{id:__fixture.newOn[1],name:'Quay',state:'on',spaces:[],chats:[]}:c)};__fixture.look(true).then(()=>true)`);
  await check('It is in the list once', `${heads}==='This computer|Harbour|LAB-PC|Quay'||${heads}`);
  await evaluate(`[...${group('Harbour')}.querySelectorAll('.sb-sub-item')].find(n=>n.textContent.includes('Pip')).click();true`);
  await check('A press on a terminal there opens its SpaleSpace with that terminal on', `(()=>{const s=__fixture.studio.getState();return s.computer.id==='harbour'&&s.space.id==='s1'&&s.pick.kind==='terminals'&&s.pick.id==='h2'&&!!document.querySelector('.sb-elsewhere.is-active')})()`);
  await evaluate(`[...document.querySelectorAll('.sb-chats button')].find(n=>n.textContent.includes('Plan the week')).click();true`);
  await check('A press on a chat there opens that chat', `(()=>{const s=__fixture.studio.getState();return s.computer.id==='harbour'&&s.pick.kind==='chat'&&s.pick.id==='c1'})()`);
  await evaluate(`[...document.querySelectorAll('.sb-row')].find(n=>n.textContent.includes('SpaleStudio')).click();true`);
  await check('A press on a SpaleSpace here leaves that page', `__fixture.studio.getState().computer===null`);
  await evaluate(`__fixture.draw({collapsed:true})`);
  await settle(`!!document.querySelector('.sb-computer-tile')`);
  await check('Folded to the narrow bar, one mark stands for each computer', `(()=>{const t=[...document.querySelectorAll('.sb-computer-tile')].map(n=>n.getAttribute('aria-label'));return (t.length===3&&t[0].includes('Harbour notes')&&t[1].includes('Off'))||t.join('|')})()`);
  await shot('rail-dark', '#side');
  await evaluate(`__fixture.draw({settings:true})`);
  await settle(`document.querySelectorAll('#set .sss-line').length>=4`);
  await check('Settings says what each saved computer answered, and who may ask', `(()=>{const t=document.querySelector('#set').textContent;return t.includes('2 SpaleSpaces open: Harbour notes')&&t.includes('Off, or out of reach now.')&&t.includes('secret token')&&document.querySelector('#set .sss-switch').checked})()`);
  await shot('settings-dark', '#set');
  const tell = `__fixture.events.forEach(cb=>cb({computer:'Harbour',event:{kind:'spaces'}}))`;
  await evaluate(`(()=>{const f=__fixture;f.asked.length=0;f.remote.length=0;f.keep=f.on.computers[0].spaces;f.on.computers[0].spaces=f.keep.slice(0,1);${tell};return true})()`);
  await settle(`${group('Harbour')}.querySelectorAll('.sb-row-label').length===1`);
  await check('A SpaleSpace closed on another computer is gone here as soon as that computer tells, not with the next round', `(()=>{const g=${group('Harbour')};return ([...g.querySelectorAll('.sb-row-label')].map(n=>n.textContent).join('|')==='Harbour notes'&&__fixture.asked.length===0&&__fixture.remote.some(r=>r[0]==='workspaces.list'&&r[1]==='Harbour'))||g.textContent})()`);
  await evaluate(`(()=>{const f=__fixture,s=f.keep[0];f.on.computers[0].spaces=[{...s,terminals:['h1'],shells:s.shells.slice(0,1)}];${tell};return true})()`);
  await settle(`${group('Harbour')}.querySelectorAll('.sb-sub-label').length===1`);
  await check('So is a terminal closed there', `[...${group('Harbour')}.querySelectorAll('.sb-sub-label')].map(n=>n.textContent).join()==='Rey'&&__fixture.asked.length===0`);
  await evaluate(`(()=>{const f=__fixture;f.on.computers[0].spaces=f.keep;${tell};return true})()`);
  await settle(`${group('Harbour')}.querySelectorAll('.sb-row-label').length===2&&${group('Harbour')}.querySelectorAll('.sb-sub-label').length===3`);
  await check('And what opens there is back as soon as it is told', `__fixture.asked.length===0`);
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
