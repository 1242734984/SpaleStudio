const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const repo = path.resolve(__dirname, '..');
const artifactArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-chat-threads-'));
fs.mkdirSync(artifact, { recursive: true });
const port = 5214;
const candidates = process.platform === 'win32'
  ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')]
  : ['/usr/bin/google-chrome', '/usr/bin/chromium'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const fixtureHtml = String.raw`<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><title>Chat threads</title>
<style>html,body{height:100%;margin:0}#root{display:flex;align-items:center;gap:16px;height:100%;background:var(--bg-void,#050505)}
#pane{flex:1;min-width:0;height:100%}#tile{position:relative;display:flex;flex:none;width:420px;height:600px;margin:0 auto}
body[data-show=pane] #tile,body[data-show=tile] #pane{display:none}</style></head>
<body data-show="pane"><main id="root"><div id="pane"></div><div id="tile"></div></main><div id="dialogs"></div><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/terminal.css';
const f=window.__fixture={calls:[],lists:[],reads:[],sends:[],unexpected:[],listeners:new Set(),hooks:new Set(),seq:500,made:0};
const now=Date.now(),H=3600000,D=86400000;
const efforts=[{id:'low',label:'Low'},{id:'high',label:'High',isDefault:true}];
const cap=(provider,label)=>({provider,label,installed:true,modelsSource:'help',models:[{id:provider+'-1',label:label+' One',isDefault:true,efforts}],modes:['ask','acceptEdits','fullAccess','readOnly'],supportsPlan:true,supportsResume:true,checkedAt:1});
f.providers=[cap('claude','Claude'),cap('codex','Codex')];
const mk=(id,over)=>({id,provider:'claude',cwd:'D:/fixture/spalestudio',model:null,effort:null,mode:'ask',plan:false,title:'Chat '+id,status:'idle',nativeSessionId:null,createdAt:now-D,updatedAt:now-2*H,hasContent:true,lastError:null,usage:{inputTokens:1200,outputTokens:300,costUsd:null},activeTurnId:null,pendingApprovals:0,...over});
f.threads={
 a:mk('a',{title:'Threads drawer for Space tiles',updatedAt:now-40000}),
 b:mk('b',{title:'Usage limits per CLI',provider:'codex',status:'running',activeTurnId:'turn-b',updatedAt:now-5000}),
 c:mk('c',{title:'Fix the login redirect',cwd:'D:/fixture/spale-docs',updatedAt:now-3*H}),
 d:mk('d',{title:'Approve the migration',cwd:'D:/fixture/spale-docs',provider:'codex',status:'waiting',pendingApprovals:1,updatedAt:now-12*60000}),
 e:mk('e',{title:'Release notes for 1.8.33',updatedAt:now-26*H}),
 g:mk('g',{title:'Homework grader timeouts',cwd:'D:/fixture/homework-submit',status:'error',lastError:'The agent could not finish this turn.',updatedAt:now-9*D}),
 h:mk('h',{title:'New chat',cwd:'D:/fixture/homework-submit',hasContent:false,updatedAt:now-2*D}),
};
const item=(id,kind,text,over={})=>({id,kind,text,streaming:false,createdAt:now-60000,seq:++f.seq,turnId:'turn-1',...over});
f.items=Object.fromEntries(Object.keys(f.threads).map(id=>[id,id==='h'?[]:[item(id+'-u','user','Question in '+id),item(id+'-a','assistant','Answer in '+id+'.')]]));
f.emit=e=>{for(const cb of [...f.listeners])cb(e);};
f.turn=(id,status)=>{const t=f.threads[id];Object.assign(t,{status:status==='started'?'running':'idle',activeTurnId:status==='started'?'turn-x':null,updatedAt:Date.now()});f.emit({type:'turn',threadId:id,turnId:'turn-x',status});return true;};
// A tile's CLI and what it has saved: one live conversation, older ones, and a second page.
const say=(id,role,text)=>({id,role,text});
f.conversations={'conv-live':[say('l1','user','LIVE_QUESTION'),say('l2','assistant','LIVE_ANSWER')],'conv-old':[say('o1','user','OLD_QUESTION'),say('o2','assistant','OLD_ANSWER')]};
const entry=(id,title,age)=>({id,provider:'claude',title,cwd:'D:/fixture/spalestudio',createdAt:now-age-H,updatedAt:now-age});
f.history=[entry('conv-live','Wire the threads drawer',30000),entry('conv-old','Fix the login redirect',5*H),entry('conv-y','Release checklist',27*H),entry('conv-w','Sentry null guards',4*D),
 ...Array.from({length:28},(_,i)=>entry('conv-'+i,'Older conversation '+i,(12+i)*D))];
const base={
 fsListNames:async()=>['package.json'],fsSearch:async()=>[],
 usageLimits:async()=>({status:'ok',plan:'Pro',checkedAt:Date.now(),windows:[{id:'week',kind:'weekly',label:'Weekly',usedPercent:9,windowMinutes:10080,resetsAt:Date.now()+H}]}),
 cliAccounts:async()=>({ok:true,accounts:[],active:{},scopes:{}}),
 chatThreads:async(op,input)=>{f.calls.push({op,input});await new Promise(r=>setTimeout(r,5));
  switch(op){
   case 'providers':return {ok:true,providers:structuredClone(f.providers)};
   case 'list':return {ok:true,threads:Object.values(f.threads).sort((x,y)=>y.updatedAt-x.updatedAt),more:false,nextBefore:null};
   case 'get':return {ok:true,thread:{...f.threads[input.id],items:(f.items[input.id]??[]).slice(),moreItems:false,draft:'',draftRevision:0}};
   case 'create':{const id='new'+(++f.made);f.threads[id]=mk(id,{provider:input.provider,cwd:input.cwd,title:'New chat',hasContent:false,createdAt:Date.now(),updatedAt:Date.now()});f.items[id]=[];return {ok:true,thread:{...f.threads[id],items:[],moreItems:false,draft:'',draftRevision:0}};}
   case 'rename':{f.threads[input.id].title=input.title;return {ok:true,thread:{...f.threads[input.id]}};}
   case 'delete':{delete f.threads[input.id];return {ok:true};}
   case 'draft':return {ok:true,draftRevision:(f.revision=(f.revision||0)+1)};
   case 'configure':{const t=f.threads[input.id];for(const k of ['model','effort','mode','plan','cwd','provider'])if(k in input)t[k]=input[k];return {ok:true,thread:{...t}};}
   default:return {ok:true};
  }},
 onChatEvent:cb=>{f.listeners.add(cb);return ()=>f.listeners.delete(cb);},
 onResourceUpdate:()=>()=>{},
 showConfirmDialog:async()=>true,
 agentSessionHistory:async(op,input)=>op==='get'&&input.id==='arch-1'?{ok:true,entry:{id:'arch-1',sessionId:'t1',provider:'claude',title:'',cwd:'D:/fixture/spalestudio',createdAt:1,updatedAt:1,mode:'terminal',nativeSessionId:'conv-live'},draft:'',draftRevision:0}:{ok:false,error:'Session is not in Studio history'},
 providerHistoryList:async input=>{f.lists.push(input);await new Promise(r=>setTimeout(r,5));const offset=input.offset||0;const rows=f.history.filter(e=>!input.cwd||e.cwd.toLowerCase()===String(input.cwd).replaceAll('\\','/').toLowerCase());
  return {entries:rows.slice(offset,offset+input.limit),more:offset+input.limit<rows.length,nextOffset:offset+input.limit<rows.length?offset+input.limit:undefined};},
 providerHistoryRead:async input=>{f.reads.push(input.id);await new Promise(r=>setTimeout(r,5));const messages=f.conversations[input.id];if(!messages)throw Error('Provider conversation not found');return {messages,more:false};},
 onClaudeHookEvent:cb=>{f.hooks.add(cb);return ()=>f.hooks.delete(cb);},
};
// Anything else the chat reaches for is recorded: a list must never start or resume a session.
window.spalestudio=new Proxy(base,{get(target,key){if(key in target)return target[key];if(typeof key!=='string'||key==='then'||key==='toJSON')return undefined;
 return(...args)=>{f.unexpected.push(key);return key.startsWith('on')?()=>{}:Promise.resolve(null);};}});
const store=await import('/stores/chat-store.ts');f.store=store.useChatStore;
const settings=await import('/stores/settings-store.ts');settings.useSettingsStore.setState(s=>({settings:{...s.settings,chat:{folder:'D:/fixture/spalestudio'}}}));
const destination=await import('/stores/destination-store.ts');destination.useDestinationStore.getState().show('chat');
f.marks=(await import('/lib/chat-thread-marks.ts')).useThreadMarks;
const {SpaleChatPanel}=await import('/components/panels/SpaleChatPanel.tsx');
const {ChatDeleteConfirmation}=await import('/components/chat/ChatDeleteConfirmation.tsx');
const {TileChat}=await import('/components/terminal/TileChat.tsx');
createRoot(document.getElementById('pane')).render(React.createElement(SpaleChatPanel));
createRoot(document.getElementById('dialogs')).render(React.createElement(ChatDeleteConfirmation));
f.session={id:'t1',type:'agent',name:'Claude',cwd:'D:/fixture/spalestudio',shell:'pwsh.exe',createdAt:1,isActive:true,cliId:'claude',archiveId:'arch-1',historyKey:'hk-1'};
f.mountTile=()=>{createRoot(document.getElementById('tile')).render(React.createElement(TileChat,{session:f.session,visible:true,asking:false,onSend:async text=>{f.sends.push(text);},onInterrupt:()=>{},onShowTerminal:()=>{}}));return true;};
f.row=id=>document.querySelector('#pane .cth-entry[data-thread="'+id+'"]');
f.rows=scope=>[...document.querySelectorAll(scope+' .cth-entry')].map(e=>e.dataset.thread);
f.groups=scope=>[...document.querySelectorAll(scope+' .cth-group')].map(g=>g.querySelector('.cth-fold span').textContent+':'+g.querySelectorAll('.cth-entry').length);
f.trail=id=>f.row(id)?.querySelector('.cth-trail')?.textContent??null;
f.group=(scope,label)=>[...document.querySelectorAll(scope+' .cth-group')].find(g=>g.querySelector('.cth-fold span').textContent===label);
f.count=(scope,label)=>f.group(scope,label)?.querySelectorAll('.cth-entry').length??null;
f.saved=()=>JSON.parse(localStorage.getItem('spale.chat-threads.v1')||'{}');
f.ready=true;
</script></body></html>`;
const openStub = require('./fixture-browser.cjs').openNewChatStub('D:/fixture/spalestudio') + "import {useChatStore} from '../stores/chat-store';export function openSpaleChat(id){if(id!==undefined)useChatStore.getState().select(id);}"
  + "export async function closeSpaleChat(){return true;}";
const explorerStub = "const state={rootPath:'D:/fixture/spalestudio'};const hook=sel=>sel?sel(state):state;hook.getState=()=>state;hook.subscribe=()=>()=>{};export const useFileExplorerStore=hook;";

const results = { at: new Date().toISOString(), checks: [], errors: [] };
let server, browser, client;
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const packet = JSON.parse(event.data);
    if (packet.id) {
      const waiter = pending.get(packet.id);
      if (waiter) { pending.delete(packet.id); clearTimeout(waiter.timer); packet.error ? waiter.reject(Error(packet.error.message)) : waiter.resolve(packet.result); }
    } else if (packet.method === 'Runtime.exceptionThrown') results.errors.push(packet.params.exceptionDetails.exception?.description || packet.params.exceptionDetails.text);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout ' + method)); }, 15000); pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result?.value;
  };
  return { call, evaluate, close: () => ws.close() };
}
async function until(expression, label) { for (let n = 0; n < 100; n++) { if (await client.evaluate(expression) === true) return; await delay(50); } throw Error('Timeout: ' + label + ' [' + JSON.stringify(await client.evaluate(expression)) + ']'); }
async function check(name, expression) { const value = await client.evaluate(expression); assert.equal(value, true, name + ' [' + JSON.stringify(value) + ']'); results.checks.push(name); console.log('PASS ' + name); }
const CODES = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, Delete: 46, F2: 113, h: 72, o: 79 };
const key = async (name, modifiers = 0) => {
  const params = { key: name, code: name.length === 1 ? 'Key' + name.toUpperCase() : name, windowsVirtualKeyCode: CODES[name] ?? 0, modifiers };
  await client.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...params });
  await client.call('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
};
const click = selector => client.evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)throw Error("missing "+' + JSON.stringify(selector) + ');e.click();return true})()');
const typeInto = (selector, text) => client.evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)throw Error("missing "+' + JSON.stringify(selector) + ');e.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value").set.call(e,' + JSON.stringify(text) + ');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
const focus = selector => client.evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)throw Error("missing "+' + JSON.stringify(selector) + ');e.focus();return document.activeElement===e})()');
const hover = async selector => {
  const box = await client.evaluate('(()=>{const r=document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
  await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
};
const viewport = (width, height) => client.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const show = what => client.evaluate('document.body.dataset.show=' + JSON.stringify(what) + ';true');
async function screenshot(name) {
  for (const theme of ['graphite', 'void', 'light']) {
    await client.evaluate('document.documentElement.dataset.theme=' + JSON.stringify(theme) + ';true');
    await delay(380);
    const shot = await client.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(artifact, name + '-' + theme + '.png'), Buffer.from(shot.data, 'base64'));
  }
  await client.evaluate('document.documentElement.dataset.theme="graphite";true');
}

async function main() {
  const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
  server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'lucide-react', 'zustand', 'marked', 'dompurify', 'highlight.js/lib/core', ...['bash', 'c', 'cpp', 'css', 'diff', 'go', 'java', 'javascript', 'json', 'markdown', 'python', 'rust', 'shell', 'sql', 'typescript', 'xml', 'yaml'].map(name => 'highlight.js/lib/languages/' + name)] }, plugins: [{ name: 'chat-threads-fixture', enforce: 'pre', transform(_code, id) {
    const clean = id.split('?')[0].replaceAll('\\', '/');
    if (clean.endsWith('/src/renderer/lib/open-spale-chat.ts')) return { code: openStub, map: null };
    if (clean.endsWith('/src/renderer/stores/file-explorer-store.ts')) return { code: explorerStub, map: null };
  }, configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/__threads.html') return next();
      try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, fixtureHtml)); } catch (error) { next(error); }
    });
  } }] });
  await server.listen();
  const profile = path.join(artifact, 'profile-' + Date.now());
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=1280,860', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target, cdp;
  for (let n = 0; n < 80 && !target; n++) {
    try { cdp = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); target = (await (await fetch('http://127.0.0.1:' + cdp + '/json/list')).json()).find(t => t.type === 'page'); } catch { }
    if (!target) await delay(100);
  }
  assert.ok(target, 'browser target');
  client = await connect(target);
  await client.call('Runtime.enable');
  await client.call('Page.enable');
  await viewport(1280, 860);
  await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__threads.html' });
  await until('window.__fixture?.ready===true&&__fixture.store.getState().listLoaded&&!!__fixture.store.getState().threads.a', 'thread list');
  await until('document.querySelectorAll("#pane .cth-entry").length===7', 'seven rows');
  await client.evaluate('__fixture.store.getState().select("a");true');
  await until('!!document.querySelector("#pane .chat-transcript")&&__fixture.row("a").classList.contains("is-selected")', 'thread a open');

  await check('in a wide pane the list is a rail the chat makes room for', '(()=>{const s=document.querySelector("#pane .cth-shell"),r=s.querySelector(".cth-rail").getBoundingClientRect(),m=s.querySelector(".cth-main").getBoundingClientRect();return (s.dataset.mode==="dock"&&s.dataset.open==="true"&&Math.round(r.width)===272&&Math.round(m.left)===Math.round(r.right))||[s.dataset.mode,s.dataset.open,r.width,m.left]})()');
  await check('threads stand under their project, the project with the newest thread first', '(()=>{const g=__fixture.groups("#pane").join("|");return g==="spalestudio:3|spale-docs:2|homework-submit:2"||g})()');
  await check('within a project the newest thread is first', '(()=>{const r=__fixture.rows("#pane").join("");return r==="baedchg"||r})()');
  await check('a status stands where the age would: Working, Approval, Failed, Draft', '(()=>{const t=["b","d","g","h"].map(__fixture.trail).join("|");return t==="Working|Approval|Failed|Draft"||t})()');
  await check('an idle thread shows its age', '(()=>{const t=[__fixture.trail("a"),__fixture.trail("c"),__fixture.trail("e")].join("|");return t==="now|3h|1d"||t})()');
  await check('the heading counts every thread', 'document.querySelector("#pane .cth-count").textContent==="7"');
  await check('the selection is one piece of ground lying on the selected row', '(()=>{const g=document.querySelector("#pane .cth-glider"),r=__fixture.row("a");return (g.dataset.on==="true"&&g.style.transform==="translateY("+r.offsetTop+"px)"&&g.style.height===r.offsetHeight+"px")||[g.dataset.on,g.style.transform,r.offsetTop]})()');
  await screenshot('rail-projects');

  await click('#pane .cth-entry[data-thread="c"] .cth-row');
  await until('__fixture.store.getState().selectedId==="c"&&__fixture.row("c").querySelector(".cth-row").getAttribute("aria-current")==="true"', 'thread c opened');
  await check('picking a thread opens it, moves the selection, and hands the keyboard to the composer', '(()=>{const g=document.querySelector("#pane .cth-glider"),r=__fixture.row("c");return (g.style.transform==="translateY("+r.offsetTop+"px)"&&document.activeElement===document.querySelector("#pane textarea")&&document.querySelector("#pane .chat-transcript").textContent.includes("Answer in c"))||[g.style.transform,r.offsetTop,document.activeElement?.tagName]})()');
  await check('the chat arrives with a new animation name each time, without being remounted', '["a","b"].includes(document.querySelector("#pane .cth-swap").dataset.swap)');

  const composerFocused = 'document.activeElement===document.querySelector("#pane textarea")';
  await key('ArrowDown', 1);
  await until('__fixture.store.getState().selectedId==="h"&&' + composerFocused, 'Alt+Down');
  await key('ArrowUp', 1);
  await until('__fixture.store.getState().selectedId==="c"&&' + composerFocused, 'Alt+Up');
  await key('ArrowUp', 1);
  await until('__fixture.store.getState().selectedId==="d"&&' + composerFocused, 'Alt+Up twice');
  await check('Alt+Down and Alt+Up step through the list as it stands, focus staying in the composer', 'document.activeElement===document.querySelector("#pane textarea")');

  await client.evaluate('__fixture.turn("c","started")');
  await until('__fixture.trail("c")==="Working"', 'c working');
  await client.evaluate('__fixture.turn("c","completed")');
  await until('__fixture.trail("c")==="Done"', 'c done');
  await check('a thread that finished off screen says Done, in bold, at the top of its project', '(()=>{const r=__fixture.row("c");return (r.classList.contains("is-unread")&&getComputedStyle(r.querySelector(".cth-title")).fontWeight==="600"&&__fixture.rows("#pane").indexOf("c")<__fixture.rows("#pane").indexOf("d")&&"c" in __fixture.saved().unseen)||[r.className,__fixture.rows("#pane").join("")]})()');
  await client.evaluate('__fixture.turn("d","started")&&__fixture.turn("d","completed")');
  await delay(120);
  await check('a turn that ends on the thread being looked at leaves nothing unseen', '!__fixture.row("d").classList.contains("is-unread")&&!("d" in __fixture.saved().unseen)');
  await screenshot('rail-unread');
  await click('#pane .cth-entry[data-thread="c"] .cth-row');
  await until('__fixture.store.getState().selectedId==="c"&&!__fixture.row("c").classList.contains("is-unread")', 'c read');
  await check('opening it clears the mark, and it is forgotten on disk too', '__fixture.trail("c")==="now"&&!("c" in __fixture.saved().unseen)');

  await typeInto('#pane .cth-search input', 'login');
  await until('__fixture.rows("#pane").join("")==="c"', 'search by title');
  await typeInto('#pane .cth-search input', 'codex spale-docs');
  await until('__fixture.rows("#pane").join("")==="d"', 'search by agent and folder');
  await check('every word typed must match: the title, the folder or the agent', 'document.querySelector("#pane .cth-count").textContent==="7"');
  await key('Enter');
  await until('__fixture.store.getState().selectedId==="d"&&' + composerFocused, 'Enter opens the match');
  await typeInto('#pane .cth-search input', 'zzz');
  await until('!!document.querySelector("#pane .cth-empty")&&document.querySelector("#pane .cth-empty").textContent.includes("zzz")', 'no match');
  await focus('#pane .cth-search input');
  await key('Escape');
  await until('document.querySelector("#pane .cth-search input").value===""&&__fixture.rows("#pane").length===7', 'Escape clears the search');
  await check('Escape clears a search and leaves the rail open', 'document.querySelector("#pane .cth-shell").dataset.open==="true"');
  await key('ArrowDown');
  await key('ArrowDown');
  await check('the arrow keys walk the rows from the search box', '(()=>{const rows=[...document.querySelectorAll("#pane button.cth-row")];return document.activeElement===rows[1]||rows.indexOf(document.activeElement)})()');

  await hover('#pane .cth-entry[data-thread="e"] .cth-row');
  await until('getComputedStyle(__fixture.row("e").querySelector(".cth-acts")).opacity==="1"&&getComputedStyle(__fixture.row("e").querySelector(".cth-trail")).opacity==="0"', 'actions under the pointer');
  await check('pin and delete come up under the pointer, where the age was', 'true');
  await click('#pane .cth-entry[data-thread="e"] .cth-acts button[aria-pressed]');
  await until('__fixture.groups("#pane")[0]==="Pinned:1"', 'pinned group');
  await check('a pinned thread leads the list in its own group and says which project it is from', '(()=>{const r=__fixture.rows("#pane"),w=__fixture.row("e").querySelector(".cth-where")?.textContent;return (r[0]==="e"&&w==="spalestudio"&&"e" in __fixture.saved().pinned)||[r.join(""),w]})()');
  await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 });

  await client.evaluate('__fixture.group("#pane","spalestudio").querySelector(".cth-fold").click();true');
  await until('__fixture.count("#pane","spalestudio")===0', 'project folded');
  await check('a folded project hides its rows, is remembered, and still says something inside is working', '(()=>{const g=__fixture.group("#pane","spalestudio");return (g.classList.contains("is-folded")&&!!g.querySelector(".cth-dot--working")&&!!__fixture.saved().collapsed["project:d:/fixture/spalestudio"])||g.className})()');
  await client.evaluate('__fixture.group("#pane","spalestudio").querySelector(".cth-fold").click();true');
  await until('__fixture.count("#pane","spalestudio")===2', 'project unfolded');

  await click('#pane .cth-seg button[aria-label="Group by time"]');
  await until('__fixture.groups("#pane").some(g=>g.startsWith("Today:"))', 'time groups');
  await check('by time the groups are days, newest first, and every row says its project', '(()=>{const g=__fixture.groups("#pane"),days=["Today","Yesterday","Previous 7 days","Previous 30 days","Older"],at=g.slice(1).map(x=>days.indexOf(x.split(":")[0])),w=document.querySelectorAll("#pane .cth-group--time .cth-where").length;return (g[0]==="Pinned:1"&&at[0]===0&&at.every((n,i)=>n>=0&&(i===0||n>at[i-1]))&&w===6&&__fixture.rows("#pane").length===7&&__fixture.saved().grouping==="recent")||[g,w]})()');
  await screenshot('rail-time');
  await click('#pane .cth-seg button[aria-label="Group by project"]');
  await until('__fixture.count("#pane","spalestudio")===2', 'back to projects');
  await click('#pane .cth-entry[data-thread="e"] .cth-acts button[aria-pressed]');
  await until('__fixture.count("#pane","spalestudio")===3&&!__fixture.group("#pane","Pinned")', 'unpinned');

  await focus('#pane .cth-entry[data-thread="a"] .cth-row');
  await key('F2');
  await until('!!document.querySelector("#pane .cth-rename input")', 'rename box');
  await typeInto('#pane .cth-rename input', 'Threads in every chat');
  await key('Enter');
  await until('__fixture.row("a")?.querySelector(".cth-title")?.textContent==="Threads in every chat"', 'renamed');
  await check('F2 renames a thread through the shell', '__fixture.calls.some(c=>c.op==="rename"&&c.input.id==="a"&&c.input.title==="Threads in every chat")');
  await focus('#pane .cth-entry[data-thread="g"] .cth-row');
  await key('Delete');
  await until('!!document.querySelector("dialog[open] .cdc-delete")', 'delete asks first');
  await check('Delete asks before anything is deleted', '!__fixture.calls.some(c=>c.op==="delete")&&document.querySelector("dialog[open]").textContent.includes("Homework grader timeouts")');
  await click('dialog[open] .cdc-delete');
  await until('!__fixture.row("g")&&__fixture.calls.some(c=>c.op==="delete"&&c.input.id==="g")', 'deleted');
  await check('a confirmed delete removes the row', 'document.querySelector("#pane .cth-count").textContent==="6"');
  await client.evaluate('__fixture.group("#pane","spale-docs").querySelector(".cth-group-new").click();true');
  await until('__fixture.calls.some(c=>c.op==="create")&&__fixture.store.getState().selectedId==="new1"&&!!__fixture.row("new1")', 'thread created');
  await check('+ on a project starts a thread in that folder with the agent that project last used, and opens it', '(()=>{const c=__fixture.calls.find(x=>x.op==="create").input,s=__fixture.store.getState();return (c.cwd==="D:/fixture/spale-docs"&&c.provider==="codex"&&s.selectedId==="new1"&&__fixture.trail("new1")==="Draft")||[c.cwd,c.provider,s.selectedId]})()');
  await click('#pane .cth-entry[data-thread="a"] .cth-row');
  await until('__fixture.store.getState().selectedId==="a"', 'back on a');

  await click('#pane .cth-tool[aria-label="Hide threads"]');
  await until('document.querySelector("#pane .cth-shell").dataset.open===undefined', 'rail closed');
  await delay(420);
  await check('closed, the rail gives its width back and a button stands in the corner; the choice is remembered', '(()=>{const s=document.querySelector("#pane .cth-shell"),r=s.querySelector(".cth-rail").getBoundingClientRect(),t=s.querySelector(".cth-toggle");return (Math.round(r.width)===0&&getComputedStyle(t).opacity==="1"&&__fixture.saved().open===false&&!s.querySelector(".cth-panel"))||[r.width,getComputedStyle(t).opacity,__fixture.saved().open]})()');
  await check('the closed button says what wants attention: a thread is working', '!!document.querySelector("#pane .cth-toggle .cth-dot--working")&&/1 working/.test(document.querySelector("#pane .cth-toggle").getAttribute("aria-label"))');
  await screenshot('rail-closed');
  await focus('#pane textarea');
  await key('h', 10);
  await until('document.querySelector("#pane .cth-shell").dataset.open==="true"&&document.activeElement===document.querySelector("#pane .cth-search input")', 'Ctrl+Shift+H opens');
  await check('Ctrl+Shift+H opens the list with the search ready', '__fixture.saved().open===true');
  await key('o', 10);
  await until('__fixture.calls.filter(c=>c.op==="create").length===2&&__fixture.store.getState().selectedId==="new2"', 'Ctrl+Shift+O');
  await check('Ctrl+Shift+O starts a new thread', '__fixture.store.getState().selectedId==="new2"');
  await click('#pane .cth-entry[data-thread="a"] .cth-row');
  await until('__fixture.store.getState().selectedId==="a"', 'on a again');

  await viewport(700, 860);
  await until('document.querySelector("#pane .cth-shell").dataset.mode==="drawer"', 'drawer mode');
  await check('in a narrow pane the list is a drawer and starts closed, whatever the rail was', 'document.querySelector("#pane .cth-shell").dataset.open===undefined&&__fixture.saved().open===true');
  await click('#pane .cth-toggle');
  await until('document.querySelector("#pane .cth-shell").dataset.open==="true"&&!!document.querySelector("#pane .cth-panel")', 'drawer open');
  await delay(380);
  await check('the drawer lies over the chat, which keeps its width, behind a scrim', '(()=>{const s=document.querySelector("#pane .cth-shell"),m=s.querySelector(".cth-main").getBoundingClientRect(),r=s.querySelector(".cth-rail").getBoundingClientRect(),c=getComputedStyle(s.querySelector(".cth-scrim"));return (Math.round(m.width)===700&&Math.round(r.left)===0&&Math.round(r.width)===272&&c.opacity==="1"&&c.pointerEvents==="auto")||[m.width,r.left,r.width,c.opacity]})()');
  await screenshot('drawer');
  await key('Escape');
  await until('document.querySelector("#pane .cth-shell").dataset.open===undefined', 'Escape closes the drawer');
  await check('Escape closes the drawer and returns to the button', 'document.activeElement===document.querySelector("#pane .cth-toggle")');
  await click('#pane .cth-toggle');
  await until('!!document.querySelector("#pane .cth-entry[data-thread=\\"e\\"]")', 'drawer open again');
  await click('#pane .cth-entry[data-thread="e"] .cth-row');
  await until('__fixture.store.getState().selectedId==="e"&&document.querySelector("#pane .cth-shell").dataset.open===undefined', 'pick closes the drawer');
  await check('picking a thread closes the drawer and goes to the composer', 'document.activeElement===document.querySelector("#pane textarea")');
  await viewport(1280, 860);
  await until('document.querySelector("#pane .cth-shell").dataset.mode==="dock"&&document.querySelector("#pane .cth-shell").dataset.open==="true"', 'rail again');

  await show('tile');
  await client.evaluate('__fixture.mountTile()');
  await until('document.querySelector("#tile .chat-transcript")?.textContent.includes("LIVE_ANSWER")', 'live conversation');
  await check('a tile reads no thread list until someone asks for it', '__fixture.lists.length===0&&!document.querySelector("#tile .cth-panel")&&document.querySelector("#tile .cth-shell").dataset.mode==="drawer"');
  await screenshot('tile-live');
  await click('#tile .cth-toggle');
  await until('document.querySelectorAll("#tile .cth-entry").length===30', 'tile list');
  await check('the list is this agent\'s conversations in the tile\'s folder', '(()=>{const l=__fixture.lists[0];return (l.provider==="claude"&&l.cwd==="D:/fixture/spalestudio"&&l.offset===0)||l})()');
  await check('the conversation the terminal is in is marked Live and selected; the rest are by time', '(()=>{const r=document.querySelector("#tile .cth-entry[data-thread=conv-live]"),g=__fixture.groups("#tile").slice(0,3).join("|"),day=t=>{const d=new Date(t);d.setHours(0,0,0,0);return d.getTime()},label=age=>{const n=Math.round((day(Date.now())-day(Date.now()-age))/86400000);return n===0?"Today":n===1?"Yesterday":"Previous 7 days"},want=[30000,5*3600000,27*3600000,4*86400000].map(label).reduce((out,l)=>{const last=out[out.length-1];if(last&&last[0]===l)last[1]++;else out.push([l,1]);return out},[]).slice(0,3).map(x=>x[0]+":"+x[1]).join("|");return (r.classList.contains("is-selected")&&r.querySelector(".cth-trail").textContent==="Live"&&g===want&&!document.querySelector("#tile .cth-seg")&&!document.querySelector("#tile .cth-act--danger"))||[r.className,g]})()');
  await delay(380);
  await screenshot('tile-drawer');
  await click('#tile .cth-more');
  await until('document.querySelectorAll("#tile .cth-entry").length===32', 'second page');
  await check('Show more reads the next page', '__fixture.lists.at(-1).offset===30&&!document.querySelector("#tile .cth-more")');
  await click('#tile .cth-entry[data-thread="conv-old"] .cth-row');
  await until('document.querySelector("#tile .cth-view .chat-transcript")?.textContent.includes("OLD_ANSWER")', 'earlier conversation');
  await check('an earlier conversation opens read-only in place of the live one, and the drawer leaves', '(()=>{const t=document.querySelector("#tile"),s=t.querySelector(".cth-shell");return (s.dataset.open===undefined&&!t.textContent.includes("LIVE_ANSWER")&&!t.querySelector("textarea")&&/read-only/.test(t.querySelector(".cth-view-bar").textContent)&&t.querySelector(".cth-view-name strong").textContent==="Fix the login redirect")||t.querySelector(".cth-view-bar")?.textContent})()');
  await delay(380);
  await screenshot('tile-earlier');
  await click('#tile .cth-view-back');
  await until('document.querySelector("#tile .chat-transcript")?.textContent.includes("LIVE_ANSWER")&&!document.querySelector("#tile .cth-view")', 'back to live');
  await check('Back to live returns to the conversation the terminal is in', '!!document.querySelector("#tile textarea")');
  await check('looking through a tile\'s threads sent nothing to its terminal and started nothing', '(()=>{const u=__fixture.unexpected.filter(k=>/resume|launch|spawn|start|create|write|send/i.test(k));return (__fixture.sends.length===0&&u.length===0)||u})()');

  assert.deepEqual(results.errors, [], 'page errors');
  console.log(JSON.stringify({ pass: true, checks: results.checks.length, artifact }));
}

main().catch(error => {
  console.error('FAIL ' + (error && error.message ? error.message : error));
  if (results.errors.length) console.error('Page errors: ' + JSON.stringify(results.errors, null, 2));
  process.exitCode = 1;
}).finally(async () => {
  try { client?.close(); } catch { }
  try { browser?.kill(); } catch { }
  try { await server?.close(); } catch { }
});
