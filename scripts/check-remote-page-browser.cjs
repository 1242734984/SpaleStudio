// The page of another computer in the main area: the terminals of a SpaleSpace there as live tiles like the ones here,
// its Edit SpaleSpace menu, which opens and closes terminals there, its Swarms and chats, and when the page leaves.
const { inBrowser } = require('./fixture-browser.cjs');
const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/terminal.css';import '/styles/folder-picker.css';
import '@xterm/xterm/css/xterm.css';
const f=window.__fixture={calls:[],events:[],hear:new Set(),emit:e=>[...f.hear].forEach(l=>l(e))};
f.held=new Promise(r=>{f.letIn=r;});
const now=Date.now();
const sess=(id,name,cliId,state,ws,cwd='C:\\work\\harbour')=>({id,name,cliId,kind:cliId?'agent':'terminal',state,cwd,workspaceId:ws,question:state==='asking'?'Run npm test?':null});
f.sessions=[sess('h1','Rey','claude','working','s1'),sess('h2','Pip','codex','asking','s1'),sess('h3','Shell',null,'idle','s1'),sess('h9','Sol','gemini','idle','s2')];
f.spaces=[{id:'s1',name:'Harbour notes',sessionIds:['h1','h2','h3']},{id:'s2',name:'Second one',sessionIds:['h9']}];
const screen=n=>'\x1b[38;5;209m● \x1b[0m\x1b[1m'+n+'\x1b[0m\r\n\r\n  Reading the notes of the harbour, then the plan for the week.\r\n\r\n\x1b[32m+\x1b[0m const boats = await list();\r\n\x1b[31m-\x1b[0m const boats = [];\r\n\r\n> ';
const base={getSettings:async()=>null,
 remoteConnect:async()=>{await f.held;return{};},remoteSeen:async()=>({'sessions.list':{sessions:f.sessions},'workspaces.list':{workspaces:f.spaces}}),onRemoteEvent:cb=>{const l=e=>cb({computer:'Harbour',event:e});f.hear.add(l);return()=>f.hear.delete(l);},
 showConfirmDialog:async()=>true,
 sshAgentClis:async()=>['claude','codex','gemini'],
 sshFilesList:async(reach,key,path)=>{f.calls.push(['files',path]);const at=path||'/C:/Users/me';return{path:at,entries:[{name:'Documents',dir:true,size:0},{name:'harbour',dir:true,size:0},{name:'.config',dir:true,size:0},{name:'note.txt',dir:false,size:3}]};},
 remoteCall:async(name,method,params)=>{f.calls.push([method,params]);
  if(method==='sessions.list')return{sessions:f.sessions};if(method==='workspaces.list')return{workspaces:f.spaces};
  if(method==='overview')return{swarms:[{workspaceId:'w9',name:'Docs crew',status:'running',agents:[{id:'a',label:'Lead'},{id:'b',label:'Builder'}]}],chats:[{id:'c1',title:'Plan the week',provider:'claude',status:'idle'},{id:'c2',title:'Boat names',provider:'codex',status:'running'}]};
  if(method==='chat.read'&&params.id!=='c1')throw new Error('No such chat.');if(['chat.watch','chat.unwatch','chat.threads','chat.accounts','chat.limits','chat.commands','chat.files'].includes(method))throw new Error('Error: This SpaleStudio does not do that.');
  if(method==='chat.read')return{id:params.id,title:'Plan the week',status:'idle',items:[{id:'1',kind:'user',text:'What is first on Monday?'},{id:'2',kind:'assistant',text:'The harbour walk, then the paint order.'}]};
  if(method==='create.options')return{providers:[{id:'claude',name:'Claude'}],folders:['C:\\work\\harbour'],roles:['coordinator','builder'],clis:[{id:'claude',name:'Claude'}],shells:[{id:'powershell',label:'Windows PowerShell',default:true}]};
  if(method==='terminal.watch'&&!f['seen'+params.sessionId]){f['seen'+params.sessionId]=1;setTimeout(()=>f.emit({kind:'terminal',sessionId:params.sessionId,screen:screen(f.sessions.find(s=>s.id===params.sessionId)?.name),cols:100,rows:30}),20);return true;}
  if(method==='session.create'){const id='n'+f.calls.length;f.sessions.push(sess(id,'New',params.cli??null,'idle',params.workspaceId));f.spaces.find(s=>s.id===params.workspaceId).sessionIds.push(id);return{sessionId:id};}
  if(method==='workspaces.rename'){f.spaces.find(s=>s.id===params.workspaceId).name=params.name;return{ok:true};}
  if(method==='session.close'){f.sessions=f.sessions.filter(s=>s.id!==params.sessionId);f.spaces.forEach(s=>s.sessionIds=s.sessionIds.filter(i=>i!==params.sessionId));return{ok:true};}
  return true;}};
window.spalestudio=new Proxy(base,{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {useSettingsStore}=await import('/stores/settings-store.ts');
const harbour={id:'harbour',name:'Harbour',host:'192.168.50.9',user:'me'};
useSettingsStore.setState(s=>({settings:{...s.settings,sshComputers:[harbour,{id:'lab',name:'LAB-PC',host:'lab-pc',user:'me'}]}}));
const {useOtherSpaces}=await import('/lib/other-spaces.ts');
useOtherSpaces.setState({asked:true,computers:[{id:'harbour',name:'Harbour',state:'on',version:'1.8.96',spaces:[],chats:[]}]});
const {RemoteStudio,useRemoteStudio}=await import('/components/workspace/RemoteStudio.tsx');
const {useDestinationStore}=await import('/stores/destination-store.ts');
f.XTerm=(await import('@xterm/xterm')).Terminal;f.destination=useDestinationStore;f.page=useRemoteStudio;f.did=m=>f.calls.filter(c=>c[0]===m).map(c=>c[1]);f.others=useOtherSpaces;f.harbour=harbour;
const root=createRoot(document.getElementById('root'));
root.render(React.createElement('div',{className:'app-main',style:{position:'relative',width:1180,height:760,background:'var(--bg-primary)'}},React.createElement(RemoteStudio)));
f.ready=true;`;
const step = (name, which) => `document.querySelector('.stg-step[aria-label="${name} count"] button:${which}')`;
const press = expression => `(()=>{const n=${expression};if(!n)return false;n.click();return true})()`;
const button = (inside, text) => `[...document.querySelectorAll('${inside} button')].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;

void inBrowser({ name: 'remote-page', port: 5292, module: module_, viewport: [1200, 800], packages: ['@xterm/xterm', '@xterm/addon-webgl'], run: async ({ check, evaluate, settle, shot, theme, delay }) => {
  const open = space => evaluate(`__fixture.page.getState().open(__fixture.harbour,${space});true`);
  await open(`{id:'s1',name:'Harbour notes',terminals:['h1','h2','h3']}`);
  await settle(`document.querySelectorAll('.rst-tile').length===3`);
  await check('What that computer said last is shown at once, before the link to it is there, and nothing is asked of it until then', `__fixture.calls.length===0||JSON.stringify(__fixture.calls)`);
  await evaluate(`__fixture.letIn();true`);
  await settle(`document.querySelectorAll('.rst-tile').length===3&&__fixture.did('terminal.watch').length>=3`);
  await check('It fills the main area under the title bar, not a window over it', `(()=>{const p=document.querySelector('.rst').getBoundingClientRect(),m=document.querySelector('.app-main').getBoundingClientRect();return (Math.abs(p.width-m.width)<3&&Math.abs(p.bottom-m.bottom)<3&&Math.abs(p.top-m.top-40)<3)||JSON.stringify([p,m])})()`);
  await check('The terminals of that SpaleSpace alone, side by side, with the agent and what it asks', `(()=>{const t=[...document.querySelectorAll('.rst-tile')];return (t.map(n=>n.querySelector('.terminal-session-name').textContent).join()==='Rey,Pip,Shell'&&t[1].textContent.includes('waiting for you')&&t[1].textContent.includes('Run npm test?')&&new Set(t.map(n=>Math.round(n.getBoundingClientRect().top))).size===1)||t.map(n=>n.textContent).join('|')})()`);
  await settle(`!document.querySelector('.rst-tile')?.textContent.includes('connecting')`);
  await delay(500);
  await shot('space', '.rst');
  await evaluate(press(`document.querySelectorAll('.rst-tile')[1].querySelector('[aria-label="Show Pip alone"]')`));
  await check('One may be shown alone, and the others stay open behind it', `(()=>{const seen=[...document.querySelectorAll('.rst-tile')].filter(n=>n.getBoundingClientRect().width>0);return document.querySelectorAll('.rst-tile').length===3&&seen.length===1&&seen[0].textContent.includes('Pip')&&seen[0].getBoundingClientRect().width>1000})()`);
  await evaluate(press(`document.querySelector('[aria-label="Show all terminals"]')`));

  await evaluate(press(button('.rst-acts', 'Edit SpaleSpace')));
  await settle(`!!document.querySelector('.wed')&&!${step('Claude', 'last-child')}?.disabled`);
  await check('Edit SpaleSpace is the menu of this computer, with that one named and what is open filled in', `(()=>{const w=document.querySelector('.wed'),n=k=>w.querySelector('.stg-step[aria-label="'+k+' count"]')?.querySelector('input,b,span');return (w.textContent.includes('Edit SpaleSpace')&&w.textContent.includes('On Harbour')&&w.querySelector('.wed-input').value==='Harbour notes'&&[n('Claude'),n('Codex')].every(x=>(x?.value??x?.textContent)==='1')&&w.querySelector('.stg-count-input').value==='3')||w.textContent})()`);
  await check('An agent that computer does not have cannot be asked for', `document.querySelector('.wed').textContent.includes('Not on Harbour')`);
  await delay(300);
  await shot('edit', '.rst');
  await evaluate(press(button('.wed-folder', 'Change…') + `??document.querySelector('.wed-folder .wed-btn')`));
  await settle(`document.querySelectorAll('.fdp-row').length>0`);
  await check('Its folder is picked among the folders of that computer', `document.querySelector('.fdp-dialog').textContent.includes('Folder on Harbour')&&__fixture.calls.some(c=>c[0]==='files')`);
  await shot('folder', '.fdp-dialog');
  await evaluate(press(button('.fdp-dialog', 'Cancel')));
  await evaluate(press(button('.wed', 'Auto')));
  await evaluate(press(step('Claude', 'last-child')));
  await evaluate(press(step('Claude', 'last-child')));
  await evaluate(press(step('PowerShell', 'last-child')));
  await evaluate(press(step('Codex', 'first-child')));
  await evaluate(`(()=>{const i=document.querySelector('.wed-input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Boats');i.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
  await delay(100);
  await evaluate(press(button('.wed', 'Apply changes')));
  await settle(`!document.querySelector('.wed')`);
  await check('Applied, the new ones are opened there, in its folder and with the permissions chosen', `(()=>{const m=__fixture.did('session.create'),agents=m.filter(p=>p.kind==='agent'),shell=m.filter(p=>p.shell);return (agents.length===2&&agents.every(p=>p.cli==='claude'&&p.permission==='auto'&&p.workspaceId==='s1'&&p.cwd==='C:\\\\work\\\\harbour')&&shell.length===1&&shell[0].shell==='powershell')||JSON.stringify(m)})()`);
  await check('That SpaleSpace is brought to the front there first, where a terminal can be added to it', `(()=>{const order=__fixture.calls.map(c=>c[0]);return __fixture.did('workspaces.show')[0]?.workspaceId==='s1'&&order.indexOf('workspaces.show')<order.indexOf('session.create')})()`);
  await check('Only the one that was taken out is closed, the rest go on', `(()=>{const c=__fixture.did('session.close').map(p=>p.sessionId);return (!c.includes('h1')&&c.includes('h2'))||c.join()})()`);
  await check('And it has the new name', `(__fixture.did('workspaces.rename')[0]?.name==='Boats'&&document.querySelector('.rst-title b').textContent==='Boats')||document.querySelector('.rst-title').textContent`);

  await evaluate(`(()=>{__fixture.others.setState(s=>({computers:s.computers.map(c=>({...c,version:'1.8.95'}))}));return true})()`);
  const before = await evaluate(`__fixture.did('workspaces.rename').length`);
  await evaluate(press(button('.rst-acts', 'Edit SpaleSpace')));
  await settle(`!!document.querySelector('.wed')`);
  await check('On a computer with an older SpaleStudio the menu leaves out what that one cannot do, and says why', `(()=>{const w=document.querySelector('.wed');return w.querySelector('.wed-input').readOnly&&w.textContent.includes('Update SpaleStudio on Harbour')&&!w.textContent.includes('Agents added now start')})()`);
  await evaluate(press(button('.wed', 'Cancel')));
  await check('Cancelled, nothing is asked of it', `__fixture.did('workspaces.rename').length===${before}`);

  await evaluate(press(button('.rst-views', 'Chats')));
  await settle(`document.querySelectorAll('.rst .cth-row').length===2`);
  await evaluate(`__fixture.page.getState().go({kind:'chat',id:'c1'});true`);
  await settle(`document.querySelector('.rst .chat-transcript')?.textContent.includes('The harbour walk')`);
  await check('Its chats are SpaleChat, with what is written there and the composer to answer', `[...document.querySelectorAll('.rst .cth-row')].some(n=>n.textContent.includes('Plan the week'))&&!!document.querySelector('.rst .asg-composer textarea')`);
  await check('And SpaleChat only: no head of that computer above it', `!document.querySelector('.rst .rst-hd')`);
  await shot('chat', '.rst');
  await evaluate(`__fixture.page.getState().go({kind:'new',what:'swarm'});true`);
  await settle(`!!document.querySelector('.rst-form')`);
  await shot('new-swarm', '.rst');
  await evaluate(press(button('.rst-views', 'Terminals')));
  await evaluate(press(`document.querySelector('.rst-crumbs button')`));
  await settle(`[...document.querySelectorAll('.rst-tile')].some(n=>n.textContent.includes('Sol'))`);
  await check('Its name in the head shows everything open on it', `document.querySelectorAll('.rst-tile').length===__fixture.sessions.length`);
  await evaluate(`(()=>{__fixture.sessions=[];__fixture.spaces=[];__fixture.emit({kind:'session-closed',sessionId:'h1'});return true})()`);
  await settle(`!!document.querySelector('.rst-none')`);
  await check('With nothing open it offers a new SpaleSpace there', `document.querySelector('.rst-none button').textContent.includes('New SpaleSpace on Harbour')`);
  await shot('empty', '.rst');
  await theme('light');
  await evaluate(`import('/stores/theme-store.ts').then(m=>{m.useThemeStore.setState({resolved:'light'});return true})`);
  await shot('empty-light', '.rst');
  await evaluate(`__fixture.emit({kind:'closed'});true`);
  await settle(`!!document.querySelector('.rst-error')`);
  await check('When the connection ends it says so and offers to try again', `document.querySelector('.rst-error').textContent.includes('ended')&&!!document.querySelector('.rst-error button')`);
  // The other half: what the SpaleStudio there does with these calls, on its own stores.
  await check('There a SpaleSpace is renamed and shown by its id, and what makes no sense is refused', `(async()=>{
    const {remoteSessionMethods}=await import('/lib/remote-sessions.ts');const {useOpenWorkspacesStore}=await import('/stores/open-workspaces-store.ts');
    const entry=(key,name)=>({key,kind:'terminals',name,workspaceId:null,workspaceName:name,contents:['terminals'],renamed:false});
    useOpenWorkspacesStore.setState({entries:[entry('e1','One'),entry('e2','Two')],activeKey:'e1'});
    const m=remoteSessionMethods({push(){},requireFolder:async f=>f,features:()=>[]}),no=async(name,p)=>{try{await m[name](p,0);return null;}catch(e){return e.message;}};
    await m['workspaces.rename']({workspaceId:'e2',name:'  Boats  '},0);await m['workspaces.show']({workspaceId:'e2'},0);
    const s=useOpenWorkspacesStore.getState();
    const said=[await no('workspaces.rename',{workspaceId:'e9',name:'x'}),await no('workspaces.rename',{workspaceId:'e2',name:' '}),await no('workspaces.show',{workspaceId:'e9'}),await no('session.create',{kind:'agent',cli:'claude',cwd:'C:/work',permission:'everything'})];
    return (s.entries.find(e=>e.key==='e2').name==='Boats'&&s.activeKey==='e2'&&said.every(Boolean)&&said[3].includes('permission is one of'))||JSON.stringify([s.entries,s.activeKey,said]);})()`);
  await evaluate(`__fixture.page.getState().open(__fixture.harbour);true`);
  await settle(`!!document.querySelector('.rst')`);
  await evaluate(`__fixture.destination.getState().show('dashboard');true`);
  await settle(`!document.querySelector('.rst')`);
  await check('Going to another page here leaves it', `__fixture.page.getState().computer===null`);
  // A browser keeps 16 WebGL contexts and drops the oldest past that: a terminal of this computer then drew nothing for
  // 3 s, the wait xterm gives a lost context, so it could not be scrolled after coming back from the page.
  await evaluate(String.raw`(async()=>{const f=__fixture;const Terminal=f.XTerm;const {attachTerminalWebgl}=await import('/lib/terminal-webgl.ts');
    const el=document.createElement('div');el.style.cssText='position:fixed;left:0;bottom:0;width:640px;height:180px;z-index:0';document.body.appendChild(el);
    const t=new Terminal({fontSize:13,scrollback:1000});t.open(el);f.lostHere=[];
    f.here={t,el,webgl:attachTerminalWebgl(t,()=>f.lostHere.push(performance.now()))};
    f.here.gl=[...el.querySelectorAll('.xterm-screen > canvas')].find(c=>!c.className.includes('-layer')).getContext('webgl2');
    await new Promise(r=>t.write(Array.from({length:80},(_,i)=>'Here row '+i+'\r\n').join(''),r));return true;})()`);
  for (let visit = 0; visit < 6; visit++) {
    await evaluate(`(()=>{const f=__fixture;f.sessions=[['h1','Rey'],['h2','Pip'],['h3','Shell']].map(([id,name])=>({id,name,cliId:null,kind:'terminal',state:'idle',cwd:'C:\\\\work',workspaceId:'s1'}));f.spaces=[{id:'s1',name:'Harbour notes',sessionIds:['h1','h2','h3']}];f.page.getState().open(f.harbour,{id:'s1',name:'Harbour notes',terminals:['h1','h2','h3']});return true})()`);
    await settle(`document.querySelectorAll('.rst-tile .xterm-screen > canvas:not([class*="-layer"])').length===3`);
    await evaluate(`__fixture.page.getState().close();true`);
    await settle(`!document.querySelector('.rst')`);
  }
  await check('A terminal of this computer keeps its WebGL context however often the page is opened and closed', `(!__fixture.here.gl.isContextLost()&&__fixture.lostHere.length===0)||JSON.stringify([__fixture.here.gl.isContextLost(),__fixture.lostHere])`);
  await evaluate(`(()=>{const f=__fixture;f.lossAt=performance.now();f.here.gl.getExtension('WEBGL_lose_context').loseContext();return true})()`);
  await settle(`__fixture.lostHere.length===1`, 2500);
  await check('A context the browser drops anyway is given up at once, not after xterm waits 3 s for it', `(__fixture.lostHere.length===1&&__fixture.lostHere[0]-__fixture.lossAt<1000)||JSON.stringify([__fixture.lostHere,__fixture.lossAt])`);
  await evaluate(String.raw`new Promise(r=>__fixture.here.t.write('Drawn without WebGL\r\n',()=>{__fixture.here.t.scrollLines(-3);requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)));}))`);
  await check('It is drawn and scrolled the plain way then', `(()=>{const rows=__fixture.here.el.querySelector('.xterm-rows');return (!!rows&&rows.textContent.includes('Here row')&&__fixture.here.t.buffer.active.viewportY<__fixture.here.t.buffer.active.baseY)||String(rows?.textContent.slice(0,80))})()`);
} });
