const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const repo = path.resolve(__dirname, '..');
const artifactArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-chat-t3-'));
fs.mkdirSync(artifact, { recursive: true });
const port = 5197;
const candidates = process.platform === 'win32'
  ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')]
  : ['/usr/bin/google-chrome', '/usr/bin/chromium'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const fixtureHtml = String.raw`<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><title>SpaleChat T3 features</title>
<style>html,body,#root{height:100%;margin:0}#root{display:flex;height:100%;background:var(--bg-void,#050505)}#side{width:240px;flex:none;height:100%;display:flex;flex-direction:column}#chats{display:contents}#pane{flex:1;min-width:0;height:100%;box-sizing:border-box}</style></head>
<body><main id="root"><aside id="side" class="sidebar" aria-label="Workspaces"><div id="chats"></div></aside><div id="pane"></div></main><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const f=window.__fixture={calls:[],clipboard:[],listeners:new Set(),searches:[],seq:500};
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{f.clipboard.push(text);}}});
const now=Date.now();
const efforts=[{id:'low',label:'Low'},{id:'high',label:'High',isDefault:true}];
f.providers=[{provider:'claude',label:'Claude',installed:true,modelsSource:'help',models:Array.from({length:9},(_,i)=>({id:'model-'+i,label:i===3?'Claude Opus 5':'Claude Model '+i,isDefault:i===0,efforts})),modes:['ask','acceptEdits','fullAccess','readOnly'],supportsPlan:true,supportsResume:true,checkedAt:1}];
const mk=(id,over)=>({id,provider:'claude',cwd:'D:/fixture/project',model:null,effort:null,mode:'ask',plan:false,title:'Chat '+id,status:'idle',nativeSessionId:null,createdAt:now-7200000,updatedAt:now-7200000,hasContent:true,lastError:null,usage:{inputTokens:1200,outputTokens:300,costUsd:null},activeTurnId:null,pendingApprovals:0,...over});
f.threads={main:mk('main',{title:'Rename the helpers',updatedAt:now-1000}),other:mk('other',{title:'Add the login page',updatedAt:now-5000})};
const shot={id:'shot',name:'ig_1.png',path:'fixture/shot',mimeType:'image/png',size:120,sourcePath:'C:/fixture/.codex/generated_images/ig_1.png'};
const only={id:'only',name:'ig_2.png',path:'fixture/only',mimeType:'image/png',size:120,sourcePath:'C:/fixture/.codex/generated_images/ig_2.png'};
const item=(id,kind,text,over={})=>({id,kind,text,streaming:false,createdAt:now-60000,seq:++f.seq,turnId:'turn-1',...over});
const filler=Array.from({length:40},(_,i)=>item('fill-'+i,'assistant','Filler paragraph number '+i+' keeps this thread long enough to scroll.'));
f.items={other:[item('o1','user','Hello there')],main:[
 item('u1','user','First request',{createdAt:now-86400000*3}),
 item('a1','assistant','Here is the code:\n\n\`\`\`typescript\nconst answer: number = 42;\n\`\`\`\n\nA needle in one place and a **needle** in another.'),
 item('bad','tool','',{title:'Edit',detail:'src/app.ts',status:'failed'}),
 item('img-tool','tool','',{title:'Generate image',detail:shot.sourcePath,status:'completed',attachments:[shot]}),
 item('a2','assistant','Done.\n\n![image](C:/fixture/.codex/generated_images/ig_1.png)',{attachments:[shot]}),
 item('img-only','tool','',{title:'Generate image',detail:only.sourcePath,status:'completed',attachments:[only]}),
 item('limited','tool','',{title:'Generate image',detail:'usageLimitExceeded',status:'failed'}),
 ...filler,
 item('u2','user','Second request'),
 item('a3','assistant','The last answer.'),
]};
f.emit=e=>{for(const cb of [...f.listeners])cb(e);};
window.spalestudio={
 fsListNames:async()=>['package.json'],
 fsSearch:async(root,query)=>{f.searches.push({root,query});return query.startsWith('wid')?[{name:'widget.ts',path:'D:/fixture/project/src/widget.ts',isDirectory:false},{name:'widgets',path:'D:/fixture/project/src/widgets',isDirectory:true}]:[];},
 usageLimits:async({cli})=>({status:'ok',plan:'Pro',checkedAt:Date.now(),windows:[{id:'week',kind:'weekly',label:'Weekly',usedPercent:100,windowMinutes:10080,resetsAt:Date.now()+3600000}]}),
 cliAccounts:async()=>({ok:true,accounts:[],active:{},scopes:{}}),
 chatThreads:async(op,input)=>{f.calls.push({op,input});await new Promise(r=>setTimeout(r,5));
  switch(op){
   case 'providers':return {ok:true,providers:structuredClone(f.providers)};
   case 'list':return {ok:true,threads:Object.values(f.threads).sort((a,b)=>b.updatedAt-a.updatedAt),more:false,nextBefore:null};
   case 'get':return {ok:true,thread:{...f.threads[input.id],items:f.items[input.id].slice(),moreItems:false,draft:'',draftRevision:0}};
   case 'draft':return {ok:true,draftRevision:(f.revision=(f.revision||0)+1)};
   case 'configure':{const t=f.threads[input.id];for(const k of ['model','effort','mode','plan'])if(k in input)t[k]=input[k];return {ok:true,thread:{...t}};}
   case 'send':{f.sent=input;const t=f.threads[input.id];Object.assign(t,{status:'running',activeTurnId:'turn-2'});const user=item('turn-2-user','user',input.text,{createdAt:Date.now(),turnId:'turn-2'});f.items[input.id].push(user);setTimeout(()=>{f.emit({type:'item',threadId:input.id,item:user});f.emit({type:'turn',threadId:input.id,turnId:'turn-2',status:'started'});f.emit({type:'thread',thread:{...t}});},0);return {ok:true,turnId:'turn-2'};}
   case 'attachment':return {ok:true,dataUrl:'data:image/png;base64,'+png};
   case 'stopIdle':return {ok:true,stopped:0};
   default:return {ok:true};
  }},
 onChatEvent:cb=>{f.listeners.add(cb);return ()=>f.listeners.delete(cb);},
 onResourceUpdate:()=>()=>{},
 showConfirmDialog:async()=>true,
 gitDiscoverRepository:async path=>f.repo?{isRepository:true,repoRoot:path,branch:'main',head:'abc'}:{isRepository:false,repoRoot:null,branch:null,head:null},
 gitGetStatus:async path=>({repoRoot:path,branch:'main',upstream:'origin/main',ahead:0,behind:0,isDirty:f.changed>0,files:Array.from({length:f.changed},(_,i)=>({path:'src/f'+i+'.ts',staged:false,unstaged:true,untracked:false,conflicted:false,changeType:'modified'})),warnings:[]}),
};
f.repo=true;f.changed=8;
const store=await import('/stores/chat-store.ts');f.store=store.useChatStore;
f.panel=(await import('/components/right-panel/right-panel-store.ts')).useRightPanelStore;
const settings=await import('/stores/settings-store.ts');settings.useSettingsStore.setState(s=>({settings:{...s.settings,chat:{folder:'D:/fixture/project'}}}));
const {ChatPane}=await import('/components/chat/ChatPane.tsx');const {SidebarChats}=await import('/components/chat/SidebarChats.tsx');
const Pane=()=>{const id=store.useChatStore(s=>s.selectedId);return React.createElement(ChatPane,{threadId:id,onCreated:x=>store.useChatStore.getState().select(x)});};
createRoot(document.getElementById('pane')).render(React.createElement(Pane));
createRoot(document.getElementById('chats')).render(React.createElement(SidebarChats,{collapsed:false}));
f.ready=true;
</script></body></html>`;
const openStub = require('./fixture-browser.cjs').openNewChatStub('D:/fixture/project') + "import {useChatStore} from '../stores/chat-store';export function openSpaleChat(id){if(id!==undefined)useChatStore.getState().select(id);}export async function closeSpaleChat(){return true;}";
const explorerStub = "const state={rootPath:'D:/fixture/project'};const hook=sel=>sel?sel(state):state;hook.getState=()=>state;hook.subscribe=()=>()=>{};export const useFileExplorerStore=hook;";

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
async function until(expression, label) { for (let n = 0; n < 80; n++) { if (await client.evaluate(expression)) return; await delay(50); } throw Error('Timeout: ' + label); }
async function check(name, expression) { const value = await client.evaluate(expression); assert.equal(value, true, name + ' [' + JSON.stringify(value) + ']'); results.checks.push(name); console.log('PASS ' + name); }
const type = text => client.evaluate('(()=>{const e=document.querySelector("#pane textarea");e.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,' + JSON.stringify(text) + ');e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
const key = (name, extra = '') => client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name === 'f' ? 'KeyF' : name, windowsVirtualKeyCode: { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, f: 70, m: 77 }[name] ?? 0, ...(extra ? JSON.parse(extra) : {}) });
const click = selector => client.evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)throw Error("missing "+' + JSON.stringify(selector) + ');e.click();return true})()');
const streamed = streaming => client.evaluate('__fixture.emit(' + JSON.stringify({ type: 'item', threadId: 'main', item: { id: 'stream', kind: 'assistant', text: '```python\nprint(1)\n```', streaming, createdAt: Date.now(), seq: 900 } }) + ');true');
const wheelToTop = async () => {
  for (let n = 0; n < 12; n++) {
    await client.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 300, deltaX: 0, deltaY: -4000 });
    await delay(60);
    if (await client.evaluate('document.querySelector("#pane .chat-transcript").scrollTop<8')) return;
  }
};
async function screenshot(name) {
  for (const theme of ['graphite', 'void', 'light']) {
    await client.evaluate('document.documentElement.dataset.theme=' + JSON.stringify(theme) + ';true');
    await delay(280);
    const shot = await client.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(artifact, name + '-' + theme + '.png'), Buffer.from(shot.data, 'base64'));
  }
  await client.evaluate('document.documentElement.dataset.theme="graphite";true');
}

async function main() {
  const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
  server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'lucide-react', 'zustand', 'marked', 'dompurify', 'highlight.js/lib/core', ...['bash', 'c', 'cpp', 'css', 'diff', 'go', 'java', 'javascript', 'json', 'markdown', 'python', 'rust', 'shell', 'sql', 'typescript', 'xml', 'yaml'].map(name => 'highlight.js/lib/languages/' + name)] }, plugins: [{ name: 'chat-t3-fixture', enforce: 'pre', transform(_code, id) {
    const clean = id.split('?')[0].replaceAll('\\', '/');
    if (clean.endsWith('/src/renderer/lib/open-spale-chat.ts')) return { code: openStub, map: null };
    if (clean.endsWith('/src/renderer/stores/file-explorer-store.ts')) return { code: explorerStub, map: null };
  }, configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/__t3.html') return next();
      try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, fixtureHtml)); } catch (error) { next(error); }
    });
  } }] });
  await server.listen();
  const profile = path.join(artifact, 'profile-' + Date.now());
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=1200,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target, cdp;
  for (let n = 0; n < 80 && !target; n++) {
    try { cdp = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); target = (await (await fetch('http://127.0.0.1:' + cdp + '/json/list')).json()).find(t => t.type === 'page'); } catch { }
    if (!target) await delay(100);
  }
  assert.ok(target, 'browser target');
  client = await connect(target);
  await client.call('Runtime.enable');
  await client.call('Page.enable');
  await client.call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__t3.html' });
  await until('window.__fixture?.ready&&__fixture.store.getState().listLoaded&&!!__fixture.store.getState().threads.main', 'thread list');
  await client.evaluate('__fixture.store.getState().select("main");true');
  await until('!!document.querySelector("#pane .chat-transcript")&&!!document.querySelector("#side .sb-chat-row")', 'fixture thread');
  await until('!!document.querySelector("#pane .asg-composer .asg-chip[aria-label=Model]")&&!document.querySelector("#pane .asg-composer .asg-chip[aria-label=Model]").disabled', 'chips live');

  await check('the composer keeps its order: Attach, Provider, Model, Effort, Permissions, Plan, Folder', '(()=>{const r=[...document.querySelectorAll("#pane .asg-composer-controls button")].map(b=>b.getAttribute("aria-label")).join("|");return r==="Attach files|Provider|Model|Reasoning effort|Permissions|Planning mode|Working folder"||r})()');
  await check('the row is compact: 24px chips in a 34px footer (it was 26px in 37px)', '(()=>{const c=document.querySelector("#pane .asg-composer .asg-chip[aria-label=Model]").getBoundingClientRect().height,f=document.querySelector("#pane .asg-composer-footer").getBoundingClientRect().height;return (c===24&&f<=34)||[c,f]})()');
  await check('flat surface: no gradient on the pane, no shadow on the composer', '(()=>{const p=getComputedStyle(document.querySelector("#pane .chat-surface")).backgroundImage,c=getComputedStyle(document.querySelector("#pane .asg-composer")).boxShadow;return (p==="none"&&c==="none")||[p,c]})()');
  await until('!!document.querySelector("#pane .chat-meta .limit-chip")', 'weekly meter');
  await check('the weekly meter sits under the composer as one thin line', '(()=>{const m=document.querySelector("#pane .chat-meta .limit-meter").getBoundingClientRect(),r=document.querySelector("#pane .chat-meta").getBoundingClientRect();return (m.height===3&&m.width===16&&r.height<=18)||[m.height,m.width,r.height]})()');

  await check('messages carry their time, with the date on another day', '(()=>{const t=[...document.querySelectorAll("#pane .chat-row-time")];return (t.length>10&&t[0].textContent.includes(","))||t.length})()');
  await until('!!document.querySelector("#pane .chat-code .hljs-keyword")', 'syntax highlighting');
  await check('a code block has its language, Wrap, Copy, and colour', '(()=>{const c=document.querySelector("#pane .chat-code");return c.querySelector(".chat-code__head > span").textContent==="typescript"&&[...c.querySelectorAll("button")].map(b=>b.textContent).join("|")==="Wrap|Copy"&&!!c.querySelector(".hljs-keyword")})()');
  await streamed(true);
  await until('!!document.querySelector("#pane .chat-code code.language-python")', 'streaming block boxed');
  await check('a streaming block has its header but no colour yet', '!document.querySelector("#pane .chat-code code.language-python [class^=hljs]")');
  await streamed(false);
  await until('!!document.querySelector("#pane .chat-code code.language-python [class^=hljs]")', 'settled block coloured');
  await check('the same block takes its colour once it settles', 'document.querySelectorAll("#pane .chat-code code.language-python").length===1');
  await click('#pane .chat-code button[data-code-action=copy]');
  await until('__fixture.clipboard.length===1', 'code copied');
  await check('Copy takes the code alone, without the header', '__fixture.clipboard[0].trim()==="const answer: number = 42;"');
  await click('#pane .chat-code button[data-code-action=wrap]');
  await check('Wrap toggles the block', 'getComputedStyle(document.querySelector("#pane .chat-code pre")).whiteSpace==="pre-wrap"');
  await check('a failed tool shows a red mark again', '(()=>{const probe=document.createElement("span");probe.style.color="var(--danger)";document.body.appendChild(probe);const danger=getComputedStyle(probe).color;probe.remove();const c=[...document.querySelectorAll("#pane .chat-work-entry__status--failed")];return (c.length>=1&&getComputedStyle(c[0]).color===danger)||[c.length,danger]})()');

  await check('a generated image shows once, in the answer that links it, not again in its work row', '(()=>{const inRow=[...document.querySelectorAll("#pane .chat-work-entry .chat-file")].map(e=>e.querySelector("strong")?.textContent),inAnswer=[...document.querySelectorAll("#pane .chat-assistant-row .chat-file")].map(e=>e.querySelector("strong")?.textContent);return (inAnswer.filter(n=>n==="ig_1.png").length===1&&!inRow.includes("ig_1.png"))||[inRow,inAnswer]})()');
  await check('an image no answer linked stays in its work row', '[...document.querySelectorAll("#pane .chat-work-entry .chat-file strong")].some(e=>e.textContent==="ig_2.png")');
  await check('a provider image is an <img>, never inline markup, and Save is offered', '(()=>{const c=[...document.querySelectorAll("#pane .chat-assistant-row .chat-file")][0];return !c.querySelector("svg image, iframe, object, embed")&&!!c.querySelector("[aria-label^=Save]")})()');
  await check('a generation that reported a failure has no image', '(()=>{const row=[...document.querySelectorAll("#pane .chat-work-entry")].find(e=>e.textContent.includes("usageLimitExceeded"));return !!row&&!row.querySelector(".chat-file")&&!!row.querySelector(".chat-work-entry__status--failed")})()');

  await wheelToTop();
  await until('!!document.querySelector("#pane .chat-scroll-end button")', 'scroll button');
  await screenshot('thread-top');
  await click('#pane .chat-scroll-end button');
  await until('(()=>{const n=document.querySelector("#pane .chat-transcript");return n.scrollHeight-n.scrollTop-n.clientHeight<64&&!document.querySelector("#pane .chat-scroll-end")})()', 'back at the end');
  await check('Scroll to end returns to the end and goes away', 'true');

  await client.evaluate('document.querySelector("#pane textarea").focus();true');
  await key('f', '{"modifiers":2}');
  await until('!!document.querySelector("#pane .chat-find input")', 'find bar');
  await client.evaluate('(()=>{const e=document.querySelector("#pane .chat-find input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"needle");e.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
  await until('document.querySelector("#pane .chat-find__count").textContent==="1/2"', 'two matches');
  await check('Ctrl+F finds across the Markdown and paints without touching it', 'CSS.highlights.get("chat-find").size===2&&CSS.highlights.get("chat-find-active").size===1&&!document.querySelector("#pane .chat-markdown mark")');
  await screenshot('find');
  await key('Enter');
  await until('document.querySelector("#pane .chat-find__count").textContent==="2/2"', 'next match');
  await key('Escape');
  await until('!document.querySelector("#pane .chat-find")', 'find closed');
  await check('Escape closes find, clears the paint and returns to the composer', '!CSS.highlights.has("chat-find")&&document.activeElement===document.querySelector("#pane textarea")');

  await key('ArrowUp');
  await until('document.querySelector("#pane textarea").value==="Second request"', 'recall last');
  await key('ArrowUp');
  await until('document.querySelector("#pane textarea").value==="First request"', 'recall previous');
  await key('ArrowDown');
  await key('ArrowDown');
  await until('document.querySelector("#pane textarea").value===""', 'recall forward to empty');
  await check('Up and Down step through what was asked in this chat', 'true');
  await type('something typed');
  await key('ArrowUp');
  await delay(60);
  await check('recall never replaces a draft', 'document.querySelector("#pane textarea").value==="something typed"');

  await type('/pl');
  await until('!!document.querySelector("#pane .chat-command-menu button")', 'slash menu');
  await check('/ offers what fits this chat', '(()=>{const r=[...document.querySelectorAll("#pane .chat-command-menu strong")].map(e=>e.textContent);return r.join()==="/plan"||r})()');
  await screenshot('slash');
  await key('Enter');
  await until('__fixture.calls.some(c=>c.op==="configure"&&c.input.plan===true)', 'plan set');
  await until('document.querySelector("#pane textarea").value===""', 'command word removed');
  await until('document.querySelector("#pane [aria-label=\\"Planning mode\\"]").getAttribute("aria-pressed")==="true"', 'plan chip follows');
  await check('Enter on /plan switches the mode through configure and does not send', '!__fixture.sent');

  await until('!!document.querySelector("#pane .chat-status-line")', 'plan line');
  await check('Plan ready shows above the composer', '/Plan ready/.test(document.querySelector("#pane .chat-status-line").textContent)&&!!document.querySelector("#pane .chat-status-line button")');

  await type('/mod');
  await until('!!document.querySelector("#pane .chat-command-menu button")', 'model command');
  await key('Enter');
  await until('!!document.querySelector(".asg-menu-filter")', '/model opens the list');
  await delay(80);
  await check('/model opens the model list with its filter holding the focus', 'document.activeElement===document.querySelector(".asg-menu-filter")&&document.querySelector("#pane textarea").value===""');
  await key('Escape');
  await until('!document.querySelector(".asg-menu")', 'list closed');

  await type('see @wid');
  await until('!!document.querySelector("#pane .chat-command-menu button")', 'file menu');
  await check('@ searches the working folder through the file API', '__fixture.searches.at(-1).root==="D:/fixture/project"&&__fixture.searches.at(-1).query==="wid"');
  await screenshot('mention');
  await key('Enter');
  await until('document.querySelector("#pane textarea").value==="see @src/widget.ts "', 'mention inserted');
  await check('choosing a file writes its relative path', 'true');
  await type('');

  await key('m', '{"modifiers":10}');
  await until('!!document.querySelector(".asg-menu-filter")', 'model list by chord');
  await client.evaluate('(()=>{const e=document.querySelector(".asg-menu-filter");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"opus");e.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
  await until('document.querySelectorAll(".asg-menu-row").length===1', 'filtered');
  await check('Ctrl+Shift+M opens a long list with a filter', 'document.querySelector(".asg-menu-row-title").textContent==="Claude Opus 5"');
  await screenshot('model-filter');
  await client.evaluate('(()=>{document.querySelector(".asg-menu-filter").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));return true})()');
  await until('__fixture.calls.some(c=>c.op==="configure"&&c.input.model==="model-3")', 'model chosen');
  await check('Enter picks the first match', '!document.querySelector(".asg-menu")');

  await wheelToTop();
  await delay(80);
  await client.evaluate('(()=>{const p=[...document.querySelectorAll("#pane .chat-markdown p")].find(e=>e.textContent.startsWith("Here is the code"));const r=document.createRange();r.selectNodeContents(p);const s=getSelection();s.removeAllRanges();s.addRange(r);document.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}));return true})()');
  await until('!!document.querySelector(".chat-quote")', 'quote button');
  await screenshot('quote');
  await client.evaluate('document.querySelector(".chat-quote").click();true');
  await until('document.querySelector("#pane textarea").value==="> Here is the code:\\n\\n"', 'quoted');
  await check('Quote puts the selection in the message as a Markdown quote', '!document.querySelector(".chat-quote")');
  await type('');

  await type('x'.repeat(17 * 1024));
  await until('!!document.querySelector("#pane .chat-composer-note--error")', 'length note');
  await check('an over-long message says why Send is off', 'document.querySelector("#pane .chat-composer-note--error").textContent.includes("16 KiB")&&document.querySelector("#pane .asg-send").disabled');
  await type('');

  await click('#pane .chat-status-line button');
  await until('!!__fixture.sent', 'implement sends');
  await check('Implement leaves plan mode, then sends', '__fixture.calls.some(c=>c.op==="configure"&&c.input.plan===false)&&__fixture.sent.text==="Please implement the plan above."');
  await until('!!document.querySelector("#pane .chat-working-row__time")', 'working clock');
  await check('the working row runs a clock from the turn start', '/^\\d+(s|m \\d\\ds)$/.test(document.querySelector("#pane .chat-working-row__time").textContent)&&!!document.querySelector("#pane .chat-working-row i:first-child")');
  await check('the working mark turns, it does not pulse', 'getComputedStyle(document.querySelector("#pane .chat-working-row i:first-child")).animationName.includes("asg-spin")');
  await screenshot('working');

  await client.evaluate('__fixture.store.getState().select(null);true');
  await until('!!document.querySelector("#pane .chat-draft-layout .chat-meta")', 'draft state');
  await check('on the landing the usage line sits directly under the composer', '(()=>{const c=document.querySelector("#pane .asg-composer").getBoundingClientRect(),m=document.querySelector("#pane .chat-draft-layout .chat-meta").getBoundingClientRect();return (m.top-c.bottom>=0&&m.top-c.bottom<=4)||m.top-c.bottom})()');
  await screenshot('draft');

  const width = w => client.call('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
  const shape = name => until('document.querySelector("#pane [data-chat-surfaces]")?.dataset.chatSurfaces===' + JSON.stringify(name), 'the list as ' + name);
  const look = () => client.evaluate('window.dispatchEvent(new Event("focus"));true');
  await width(1500);
  await client.evaluate('__fixture.store.getState().select("main");true');
  await shape('list');
  await until('!!document.querySelector("#pane .chs-row-count")', 'the count of changed files');
  await check('beside the chat stands where it works, then Changes, Browser, Terminal, Files and Emulator', '(()=>{const rows=[...document.querySelectorAll("#pane .chs-row")];return (rows.map(r=>r.dataset.surface).join()==="git,browser,terminal,editor,emulator"&&rows.map(r=>r.querySelector(".chs-row-name").textContent).join()==="Changes,Browser,Terminal,Files,Emulator"&&document.querySelector("#pane .chs-where-name").textContent==="On project"&&document.querySelector("#pane .chs-where-branch").textContent==="main"&&document.querySelector("#pane .chs-where").title==="D:/fixture/project")||rows.map(r=>r.textContent)})()');
  await check('Changes says how many files differ from the last commit', '(()=>{const row=document.querySelector("#pane .chs-row[data-surface=git]");return row.querySelector(".chs-row-count").textContent==="8"&&row.getAttribute("aria-label")==="Changes, 8 changed"&&!row.disabled})()');
  await check('it stands in the margin, clear of the conversation', '(()=>{const list=document.querySelector("#pane .chs").getBoundingClientRect(),col=document.querySelector("#pane .chat-transcript__column").getBoundingClientRect();return list.left>=col.right||[list.left,col.right]})()');
  await screenshot('surfaces');
  await check('nothing is open beside the chat until a row is pressed', '__fixture.panel.getState().collapsed===true&&!document.querySelector("#pane .chs-row.is-on")');
  for (const [surface, view] of [['terminal','terminal'],['git','git'],['browser','browser'],['editor','editor'],['emulator','emulator']]) {
    await click('#pane .chs-row[data-surface=' + surface + ']');
    await check('the ' + surface + ' row opens that surface in the panel beside the chat', '(()=>{const p=__fixture.panel.getState();return (!p.collapsed&&p.current().view===' + JSON.stringify(view) + '&&p.current().openViews.includes(' + JSON.stringify(view) + '))||[p.collapsed,p.current().view]})()');
  }
  await client.evaluate('(()=>{const p=__fixture.panel.getState();p.setView("terminal");__fixture.unpublish=p.publishDisplayedView(p.workspaceId,"terminal");return true})()');
  await until('document.querySelector("#pane .chs-row[data-surface=terminal]")?.getAttribute("aria-pressed")==="true"', 'the open surface marked');
  await check('the row of the surface on show is marked, and only that one', '[...document.querySelectorAll("#pane .chs-row.is-on")].map(r=>r.dataset.surface).join()==="terminal"');
  await click('#pane .chs-row[data-surface=terminal]');
  await check('pressing it again puts the panel away', '__fixture.panel.getState().collapsed===true');
  await client.evaluate('__fixture.unpublish();true');
  await client.evaluate('__fixture.repo=false;true');await look();
  await until('document.querySelector("#pane .chs-row[data-surface=git]")?.disabled===true', 'a folder that is not a repository');
  await check('a folder git does not know has no Changes to open, and says why', '(()=>{const row=document.querySelector("#pane .chs-row[data-surface=git]");return row.title==="This folder is not a git repository"&&!row.querySelector(".chs-row-count")&&!document.querySelector("#pane .chs-where-branch")&&[...document.querySelectorAll("#pane .chs-row:not(:disabled)")].length===4})()');
  await client.evaluate('__fixture.repo=true;__fixture.changed=3;true');await look();
  await until('document.querySelector("#pane .chs-row-count")?.textContent==="3"', 'the count asked again when the window is looked at');
  await check('the count is asked again when the window is looked at', 'document.querySelector("#pane .chs-row-count").textContent==="3"');
  await width(1200);await shape('marks');
  await check('with less margin it is the five marks alone, the count on its mark', '(()=>{const rows=[...document.querySelectorAll("#pane .chs-row")];return rows.length===5&&!document.querySelector("#pane .chs-row-name")&&!document.querySelector("#pane .chs-where")&&rows.every(r=>r.getBoundingClientRect().width<=32&&!!r.title)&&document.querySelector("#pane .chs-row-count").textContent==="3"})()');
  await screenshot('surfaces-marks');
  await width(1000);await shape('button');
  await check('with no margin it is one button, and nothing stands over the conversation', '!document.querySelector("#pane .chs-row")&&!!document.querySelector("#pane .chs-toggle")&&document.querySelector("#pane .chs-toggle").getAttribute("aria-expanded")==="false"');
  await click('#pane .chs-toggle');
  await until('document.querySelectorAll("#pane .chs-row").length===5', 'the list opened from the button');
  await check('the button opens the same list, names and folder and all', 'document.querySelector("#pane .chs-where-name").textContent==="On project"&&[...document.querySelectorAll("#pane .chs-row-name")].length===5&&document.querySelector("#pane .chs-toggle").getAttribute("aria-expanded")==="true"');
  await screenshot('surfaces-button');
  await client.evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));true');
  await until('!document.querySelector("#pane .chs-row")', 'the list closed by Escape');
  await check('Escape closes it', '!document.querySelector("#pane .chs-row")');
  await click('#pane .chs-toggle');
  await click('#pane .chs-row[data-surface=browser]');
  await check('choosing a row from it opens the surface and closes the list', '(()=>{const p=__fixture.panel.getState();return !p.collapsed&&p.current().view==="browser"&&!document.querySelector("#pane .chs-row")})()');
  await client.evaluate('__fixture.panel.getState().setCollapsed(true);true');
  await width(1200);
  await click('#side [aria-label="Find a chat"]');
  await until('!!document.querySelector("#side .sb-chat-search input")', 'sidebar search');
  await client.evaluate('(()=>{const e=document.querySelector("#side .sb-chat-search input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"login");e.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
  await until('document.querySelectorAll("#side .sb-chat-row").length===1', 'filtered chats');
  await check('the sidebar filters chats by title without changing the count', 'document.querySelector("#side .sb-chat-row strong").textContent==="Add the login page"&&document.querySelector("#side .sb-head-count").textContent==="2"');
  await check('the sidebar mark has no tile', '(()=>{const m=getComputedStyle(document.querySelector("#side .sb-chat-mark"));return m.borderTopWidth==="0px"&&m.backgroundColor==="rgba(0, 0, 0, 0)"})()');

  assert.deepEqual(results.errors, [], 'no uncaught page errors');
}

main().then(() => { results.pass = true; }, error => { results.pass = false; results.failure = String(error.stack || error); console.error(error); }).finally(async () => {
  try { client?.close(); browser?.kill(); await server?.close(); } catch { }
  fs.writeFileSync(path.join(artifact, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ pass: results.pass, checks: results.checks.length, artifact }));
  process.exit(results.pass ? 0 : 1);
});
