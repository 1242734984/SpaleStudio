// The chats of another computer: SpaleChat itself, on that computer's chats. What it asks goes through the methods the
// SpaleStudio there answers with (`lib/remote-chat.ts`), on a made-up native side that stands for that computer.
const { inBrowser } = require('./fixture-browser.cjs');
const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/folder-picker.css';
const f=window.__fixture={native:[],asked:[],older:false,listeners:[]};
const at=Date.now()-3600_000;
const thread=(id,o={})=>({id,title:'New chat',provider:'claude',cwd:'C:\\Users\\harbour\\work',model:null,effort:null,mode:'ask',plan:false,status:'idle',nativeSessionId:null,createdAt:at,updatedAt:at,hasContent:false,blank:true,lastError:null,usage:{inputTokens:0,outputTokens:0,costUsd:null},activeTurnId:null,pendingApprovals:0,...o});
const item=(id,kind,text,o={})=>({id,kind,text,streaming:false,createdAt:at,seq:++f.seq,...o});f.seq=0;
f.there={w1:{...thread('w1',{title:'Plan the week',hasContent:true,blank:false}),items:[item('u1','user','What is first on Monday?'),item('t1','command','C:\\Users\\harbour\\work',{title:'cd work && ls',detail:'List the notes',status:'completed'}),item('a1','assistant','The **harbour walk**, then the paint order.')]},
 w2:{...thread('w2',{title:'Boat names',provider:'codex',hasContent:true,blank:false,updatedAt:at-5000}),items:[item('u2','user','Ten names for a boat')]}};
const summary=({items,...t})=>t;const emit=e=>f.listeners.forEach(l=>l(e));f.emit=emit;
const providers=[{provider:'claude',label:'Claude',installed:true,modelsSource:'catalogue',supportsPlan:true,supportsResume:true,checkedAt:1,modes:['ask','acceptEdits','fullAccess'],models:[{id:'opus',label:'Opus',isDefault:true,efforts:[{id:'high',label:'High',isDefault:true},{id:'xhigh',label:'Extra High'}]},{id:'sonnet',label:'Sonnet',efforts:[]}]},
 {provider:'codex',label:'Codex',installed:true,modelsSource:'catalogue',supportsPlan:false,supportsResume:true,checkedAt:1,modes:['ask'],models:[]}];
let made=0;
const native=async(op,input)=>{f.native.push([op,input]);const t=f.there[input.id];
 if(op==='providers')return{ok:true,providers};if(op==='list')return{ok:true,threads:Object.values(f.there).map(summary)};
 if(op==='create'){const id='n'+(++made);f.there[id]={...thread(id,{provider:input.provider,cwd:input.cwd,model:input.model,effort:input.effort,mode:input.mode,plan:input.plan,createdAt:Date.now(),updatedAt:Date.now()}),items:[]};emit({type:'thread',thread:summary(f.there[id])});return{ok:true,thread:{...f.there[id],moreItems:false,draft:'',draftRevision:0}};}
 if(!t)return{ok:false,error:'This chat is not in the list any more.'};
 if(op==='get')return{ok:true,thread:{...t,moreItems:false,draft:'text from there',draftRevision:3}};
 if(op==='configure'){Object.assign(t,{...input});emit({type:'thread',thread:summary(t)});return{ok:true,thread:summary(t)};}
 if(op==='rename'){t.title=input.title;t.blank=false;emit({type:'thread',thread:summary(t)});return{ok:true,thread:summary(t)};}
 if(op==='delete'){delete f.there[input.id];emit({type:'removed',threadId:input.id});return{ok:true};}
 if(op==='attach'){return{ok:true,attachment:{id:'f1',name:input.name,path:'',mimeType:'text/plain',size:input.data.length}};}
 if(op==='send'){const u=item('s'+f.native.length,'user',input.text,{turnId:'turn1',createdAt:Date.now()});t.items.push(u);t.status='running';t.hasContent=true;t.blank=false;t.title=t.title==='New chat'?input.text.slice(0,30):t.title;
  setTimeout(()=>{emit({type:'item',threadId:t.id,item:u});emit({type:'turn',threadId:t.id,turnId:'turn1',status:'started'});emit({type:'thread',thread:summary(t)});},10);return{ok:true,turnId:'turn1'};}
 if(op==='cancel'||op==='approve')return{ok:true};
 return{ok:false,error:'no '+op};};
const base={getSettings:async()=>null,chatThreads:native,onChatEvent:cb=>{f.listeners.push(cb);return()=>{f.listeners=f.listeners.filter(l=>l!==cb)}},
 cliAccounts:async(op,input)=>{f.native.push(['accounts:'+op,input]);return{ok:true,accounts:[{id:'work',cli:'claude',name:'Work',kind:'login',secret:'never'}],active:{},scopes:{'chat:w1':'own','term-9':'work'},ownNames:{}}},
 usageLimits:async()=>({status:'ok',plan:'Max',windows:[{id:'w',kind:'weekly',label:'Weekly',usedPercent:58}],checkedAt:Date.now()}),
 fsSearch:async(root,q)=>[{name:'week.md',path:root+'\\week.md',isDirectory:false}],
 showConfirmDialog:async()=>true,remoteConnect:async()=>{f.connected=(f.connected??0)+1;return{}},onRemoteEvent:cb=>{const l=e=>cb({computer:'Harbour',event:e});(f.remote??=[]).push(l);return()=>{f.remote=f.remote.filter(x=>x!==l)}},
 remoteCall:async(name,method,params)=>{f.asked.push([method,params]);
  if(method==='sessions.list')return{sessions:[]};if(method==='workspaces.list')return{workspaces:[]};
  if(method==='overview')return{swarms:[],chats:Object.values(f.there).map(summary)};
  if(f.older){if(method==='create.options')return{providers:[{id:'claude',name:'Claude'}],folders:['C:\\Users\\harbour\\work'],roles:[],clis:[],shells:[]};
   if(method==='chat.read'){const t=f.there[params.id];return{id:t.id,title:t.title,provider:t.provider,status:t.status,items:t.items.map(i=>({id:i.id,kind:i.kind,text:i.text,title:i.title??null,at:i.createdAt,streaming:i.streaming}))};}
   if(method==='chat.send'){await native('send',{id:params.id,text:params.text});return{ok:true};}
   if(method.startsWith('chat.'))throw new Error('Error: This SpaleStudio does not do that.');return true;}
  if(method.startsWith('chat.'))return f.methods[method](params,7);return true;}};
window.spalestudio=new Proxy(base,{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {remoteChatMethods}=await import('/lib/remote-chat.ts');
f.methods=remoteChatMethods({push:(conn,event)=>(f.remote??[]).forEach(l=>l(event)),projectFolder:async()=>{throw new Error('Not a project folder.')},knownFolders:()=>['C:\\Users\\harbour\\work']});
const {rememberChatFolder}=await import('/lib/chat-preferences.ts');rememberChatFolder('C:\\Users\\harbour\\work');
const {useSettingsStore}=await import('/stores/settings-store.ts');
const harbour={id:'harbour',name:'Harbour',host:'100.64.0.3',user:'me'},old={id:'old',name:'Harbour',host:'100.64.0.4',user:'me'};
useSettingsStore.setState(s=>({settings:{...s.settings,sshComputers:[harbour]}}));
const {useOtherSpaces}=await import('/lib/other-spaces.ts');
useOtherSpaces.setState({asked:true,computers:[{id:'harbour',name:'Harbour',state:'on',version:'1.8.100',spaces:[],chats:[{id:'w1',title:'Plan the week',provider:'claude',status:'idle',updatedAt:at}]}]});
const {RemoteStudio,useRemoteStudio}=await import('/components/workspace/RemoteStudio.tsx');
const {SidebarChats}=await import('/components/chat/SidebarChats.tsx');
const {remoteChatHost}=await import('/lib/remote-chat-host.ts');
const {useChatDeleteConfirmationStore}=await import('/stores/chat-delete-confirmation-store.ts');
f.confirm=useChatDeleteConfirmationStore;
// This computer has one chat of its own; both computers are played by one native side here, so it hears nothing of it.
const {useChatStore}=await import('/stores/chat-store.ts');
useChatStore.setState({listLoaded:true,handleEvent:()=>{},threads:{m1:thread('m1',{title:'One of mine',hasContent:true,blank:false})}});f.mine=useChatStore;
f.page=useRemoteStudio;f.others=useOtherSpaces;f.harbour=harbour;f.old=old;f.host=remoteChatHost;
const Side=()=>{const computers=useOtherSpaces(s=>s.computers);return React.createElement('aside',{className:'sidebar',style:{width:260,flex:'none'}},React.createElement(SidebarChats,{collapsed:false,computers}));};
const h=React.createElement;
createRoot(document.getElementById('root')).render(h('div',{style:{display:'flex',width:1500,height:860,background:'var(--bg-primary)'}},h(Side),h('div',{className:'app-main',style:{position:'relative',flex:1}},h(RemoteStudio))));
f.ready=true;`;
const press = expression => `(()=>{const n=${expression};if(!n)return false;n.click();return true})()`;
const type = text => `(()=>{const i=document.querySelector('.rst .asg-composer textarea');i.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(i,${JSON.stringify(text)});i.dispatchEvent(new Event('input',{bubbles:true}));return true})()`;
const ops = `__fixture.asked.filter(c=>c[0]==='chat.threads').map(c=>c[1].op)`;

void inBrowser({ name: 'remote-chat', port: 5297, module: module_, viewport: [1520, 880], packages: ['@xterm/xterm', '@xterm/addon-webgl'], run: async ({ check, evaluate, settle, shot, theme, delay }) => {
  await evaluate(`__fixture.page.getState().open(__fixture.harbour,null,{kind:'chat',id:'w1'});true`);
  await settle(`document.querySelector('.rst .chat-transcript')?.textContent.includes('harbour walk')`);
  await check('It is SpaleChat: its list of threads, its transcript, its composer with every chip', `(()=>{const r=document.querySelector('.rst');const chips=[...r.querySelectorAll('.asg-composer .asg-chip')].map(n=>n.getAttribute('aria-label')).join();return (r.textContent.includes('Threads')&&!!r.querySelector('.chat-user-row')&&!!r.querySelector('.chat-markdown strong')&&chips.includes('Provider')&&chips.includes('Model')&&chips.includes('Permissions')&&chips.includes('Working folder'))||chips})()`);
  await check('Nothing of the old page is left beside it', `!document.querySelector('.rst-list, .rst-detail, .rst-compose, .rst-item')`);
  await check('The answer stands once', `document.querySelectorAll('.rst .chat-assistant-row').length===1`);
  await settle(`document.querySelector('.rst .chat-meta')?.textContent.includes('58%')`);
  await check('The limits are those of the account there', `document.querySelector('.rst .chat-meta').textContent.includes('Weekly')`);
  await check('The chats of this computer are not among them, and stay as they were', `!document.querySelector('.rst').textContent.includes('One of mine')&&document.querySelector('.sb-chats').textContent.includes('One of mine')&&Object.keys(__fixture.mine.getState().threads).join()==='m1'`);
  await check('A draft being written there is left alone', `document.querySelector('.rst .asg-composer textarea').value===''`);
  await delay(300);
  await shot('thread', '.app-main');

  await evaluate(type('And on Tuesday?'));
  await evaluate(press(`document.querySelector('.rst .asg-send')`));
  await settle(`__fixture.there.w1.status==='running'`);
  await settle(`[...document.querySelectorAll('.rst .chat-user-row')].some(n=>n.textContent.includes('And on Tuesday?'))`);
  await evaluate(`(()=>{const e=__fixture.emit;e({type:'item',threadId:'w1',item:{id:'a2',kind:'assistant',text:'',streaming:true,createdAt:Date.now(),seq:900,turnId:'turn1'}});for(const p of ['The ','paint ','order.'])e({type:'delta',threadId:'w1',itemId:'a2',text:p});return true})()`);
  await settle(`[...document.querySelectorAll('.rst .chat-assistant-row')].at(-1)?.textContent.includes('The paint order.')`);
  await check('What the agent there writes comes as it is written', `document.querySelectorAll('.rst .chat-user-row').length===2`);
  await evaluate(`(()=>{const t=__fixture.there.w1;t.status='idle';t.items.push({id:'a2',kind:'assistant',text:'The paint order.',streaming:false,createdAt:Date.now(),seq:900});__fixture.emit({type:'turn',threadId:'w1',turnId:'turn1',status:'completed'});return true})()`);

  await evaluate(press(`document.querySelector('.rst .cth-panel [aria-label^="New"], .rst [aria-label="New thread"]')`));
  await settle(`document.querySelector('.rst')?.textContent.includes('on your mind?')`);
  await check('A new chat there is the empty SpaleChat page, not a form', `!document.querySelector('.rst-form')&&!!document.querySelector('.rst .chat-draft-hero')`);
  await delay(250);
  await shot('new', '.app-main');
  const created = await evaluate(`${ops}.filter(o=>o==='create').length`);
  await check('Pressed again it opens the same empty one, and no list shows it', `(async()=>{await __fixture.host(__fixture.harbour).startNew();await __fixture.host(__fixture.harbour).startNew();return (${ops}.filter(o=>o==='create').length===${created}&&${created}===1&&!document.querySelector('.rst .cth-panel')?.textContent.includes('New chat')&&!document.querySelector('.sb-chats').textContent.includes('New chat'))||document.querySelector('.sb-chats').textContent})()`);
  await evaluate(type('Names for a harbour cat'));
  await settle(`document.querySelector('.rst .cth-panel')?.textContent.includes('New chat')??true`);
  await evaluate(press(`document.querySelector('.rst .asg-send')`));
  await settle(`document.querySelector('.sb-chats').textContent.includes('Names for a harbour cat')`);
  await check('Once something is said it stands in the sidebar under that computer at once', `__fixture.asked.filter(c=>c[0]==='overview').length<=2`);
  await check('It works in the folder chats go to there', `__fixture.native.find(c=>c[0]==='create')[1].cwd==='C:\\\\Users\\\\harbour\\\\work'`);

  await evaluate(`document.querySelector('.sb-chat-delete[aria-label="Delete Names for a harbour cat"]').click();true`);
  await settle(`!!__fixture.confirm.getState().selected`);
  await check('It is deleted from the sidebar here, after a question that says where', `__fixture.confirm.getState().selected.message.includes('on Harbour')`);
  await evaluate(`(()=>{const s=__fixture.confirm.getState();s.finish(s.selected.id,true);return true})()`);
  await settle(`!document.querySelector('.sb-chats').textContent.includes('Names for a harbour cat')`);
  await check('And is gone there, in the sidebar and on the page', `!Object.values(__fixture.there).some(t=>t.title.startsWith('Names'))&&!document.querySelector('.rst').textContent.includes('Names for a harbour cat')`);

  await check('Only what SpaleChat needs may be asked: no file there is written or read by a path', `(async()=>{const no=async(m,p)=>{try{await __fixture.methods[m](p,7);return null}catch(e){return e.message}};const said=[await no('chat.threads',{op:'saveAttachment',input:{id:'w1',path:'C:/x'}}),await no('chat.threads',{op:'attach',input:{id:'w1',path:'C:/secret.txt'}}),await no('chat.accounts',{op:'add',input:{}}),await no('chat.accounts',{op:'assign',input:{scope:'term-9',id:'work'}}),await no('chat.files',{cwd:'C:/Windows',query:'x'})];return said.every(Boolean)||JSON.stringify(said)})()`);
  await check('An account is told by name, with nothing of its sign-in and of terminals', `(async()=>{const a=await __fixture.methods['chat.accounts']({op:'list'},7);return (!JSON.stringify(a).includes('never')&&!a.scopes['term-9']&&a.scopes['chat:w1']==='own')||JSON.stringify(a)})()`);

  await evaluate(`(()=>{__fixture.asked.length=0;__fixture.older=true;__fixture.page.getState().open(__fixture.old,null,{kind:'chat',id:'w1'});return true})()`);
  await settle(`document.querySelector('.rst .chat-transcript')?.textContent.includes('harbour walk')`);
  await check('An older SpaleStudio there has the same page, through what it can do', `!!document.querySelector('.rst .asg-composer textarea')&&__fixture.asked.some(c=>c[0]==='chat.read')`);
  await evaluate(type('Still there?'));
  await evaluate(press(`document.querySelector('.rst .asg-send')`));
  await settle(`__fixture.asked.some(c=>c[0]==='chat.send'&&c[1].text==='Still there?')`);
  await evaluate(`(()=>{__fixture.remote.forEach(l=>l({kind:'chat'}));return true})()`);
  await settle(`[...document.querySelectorAll('.rst .chat-user-row')].filter(n=>n.textContent.includes('Still there?')).length===1`);
  await check('What it cannot do is refused with the reason', `(async()=>{const h=__fixture.host(__fixture.old);await h.store.getState().rename('w1','x');return h.store.getState().errors.w1.includes('an older version')||h.store.getState().errors.w1})()`);
  await theme('light');
  await delay(200);
  await shot('older-light', '.app-main');
} });
