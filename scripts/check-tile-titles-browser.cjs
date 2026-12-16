const fixtureHtml = String.raw `<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><title>Tile titles</title><style>html,body{margin:0}body{background:var(--bg-base,#0a0a0a);padding:16px}#root{display:block}</style></head><body><main id="root"></main><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/terminal.css';
import logoClaude from '/assets/cli/agent-claude.png';
const f=window.__fixture={calls:[],unexpected:[],hooks:new Set(),bindings:{},folders:{},byId:{},said:{},names:{},refuse:{},rows:[],width:232,namer:{calls:[],busy:0,most:0,missing:false}};
// A title written on an earlier day: kept on this computer, so it is there before anything is read.
localStorage.setItem('spale.tile-titles.v1',JSON.stringify([['claude\u0000conv-k','Kept from last week']]));
const base={
 // The CLI's own list of the conversations saved for a folder: the one SpaleChat's history browser reads.
 providerHistoryList:async input=>{f.calls.push({op:'list',provider:input.provider,cwd:input.cwd??''});await new Promise(r=>setTimeout(r,5));
  if(f.refuse[input.provider])throw Error(f.refuse[input.provider]);
  const entries=(f.folders[input.provider+'|'+(input.cwd??'')]||[]).map(e=>({id:e.id,provider:input.provider,title:e.title,cwd:input.cwd??'',createdAt:1,updatedAt:2}));
  return{entries,more:false};},
 // One conversation by its id: what was said in it, and its title.
 providerHistoryRead:async input=>{f.calls.push({op:'read',provider:input.provider,id:input.id});await new Promise(r=>setTimeout(r,5));
  if(f.refuse[input.provider])throw Error(f.refuse[input.provider]);
  const key=input.provider+'|'+input.id,title=f.byId[key],messages=f.said[key];
  if(title===undefined&&!messages)throw Error('Provider conversation not found');
  return{messages:messages||[],more:false,title:title??'',cwd:''};},
 agentSessionHistory:async(op,input)=>{f.calls.push({op:'history-'+op,id:input.id});const b=f.bindings[input.id];
  if(!b)return{ok:false,error:'Session is not in Studio history'};
  return{ok:true,entry:{id:input.id,sessionId:b.terminal,provider:b.provider,title:'',cwd:'D:/work',createdAt:1,updatedAt:1,mode:'terminal',...(b.native?{nativeSessionId:b.native}:{})}};},
 // The shell's title writer (ai.rs name_conversation): the model is not run here.
 nameConversation:async input=>{f.namer.calls.push(input);if(f.namer.missing)throw Error('nameConversation is not available in this build.');
  f.namer.busy++;f.namer.most=Math.max(f.namer.most,f.namer.busy);await new Promise(r=>setTimeout(r,60));f.namer.busy--;
  const title=f.names[input.user];return title?{ok:true,title}:{ok:false};},
 onClaudeHookEvent:cb=>{f.hooks.add(cb);return()=>f.hooks.delete(cb);},
};
// Anything else a row reaches for is recorded: a name is read or written here, nothing else is touched.
window.spalestudio=new Proxy(base,{get(target,key){if(key in target)return target[key];if(typeof key!=='string'||key==='then'||key==='toJSON')return undefined;
 return(...args)=>{f.unexpected.push(key);return key.startsWith('on')?()=>{}:Promise.resolve(null);};}});
f.hook=(agentId,event)=>{for(const cb of [...f.hooks])cb({agentId,event});return true;};
const titles=await import('/lib/tile-titles.ts');
// The same rules on a shorter clock.
Object.assign(titles.TITLE_TIMING,{retry:[0,150,300,450,600],again:500,folder:250,write:150,wait:[250,400]});
f.shownTitle=titles.shownTitle;f.sidebarTitle=titles.sidebarTitle;f.openingExchange=titles.openingExchange;
const {ConversationName}=await import('/components/layout/ConversationName.tsx');
const {TerminalHeader}=await import('/components/terminal/TerminalHeader.tsx');
const e=React.createElement;
f.session=(id,cliId,archiveId,name,type='agent',cwd='D:/work')=>({id,type,name,cwd,shell:'pwsh.exe',createdAt:1,isActive:true,...(cliId?{cliId}:{}),archiveId});
f.say=(key,...lines)=>{f.said[key]=[...(f.said[key]||[]),...lines.map((line,at)=>({id:key+'-'+((f.said[key]||[]).length+at),role:line[0],text:line[1]}))];return true;};
// The markup Sidebar.tsx draws a workspace's open lines with, and nothing else of it.
function List(){const [,tick]=React.useState(0);f.redraw=()=>tick(n=>n+1);
 return e('aside',{className:'sidebar',id:'side',style:{width:f.width,height:'auto',position:'static',padding:'8px 8px 8px 0'}},
  e('div',{className:'sb-sub',role:'list',style:{'--ws-accent':'#7aa2f7'}},
   f.rows.map(r=>e('div',{key:r.session.id,className:'sb-sub-row',role:'listitem','data-row':r.session.id},
    e('button',{className:'sb-sub-item'+(r.focused?' is-active is-focused':''),title:r.session.name+'\n'+r.session.cwd},
     e('span',{className:'sb-sub-mark','aria-hidden':'true'},r.session.type==='agent'?e('img',{src:logoClaude,width:14,height:14,alt:''}):e('span',{style:{fontSize:11}},'>_')),
     e('span',{className:'sb-sub-label'},r.session.name),
     e(ConversationName,{session:r.session})),
    e('button',{className:'sb-sub-close',tabIndex:-1,'aria-label':'Close'},'×')))));}
createRoot(document.getElementById('root')).render(e(List));
// The header of a terminal tile, in tiles of the widths a grid gives it.
f.heads=[];
const nothing=()=>{};
function Heads(){const [,tick]=React.useState(0);f.redrawHeads=()=>tick(n=>n+1);
 return e('div',{style:{display:'grid',gap:10,justifyItems:'start',marginTop:24}},f.heads.map(h=>e('div',{key:h.key,'data-head':h.key,className:'terminal-panel'+(h.focused?' focused':''),style:{width:h.width,height:74,position:'relative'}},
  e(TerminalHeader,{session:h.session,isFocused:!!h.focused,isFullscreen:false,onClose:nothing,onMinimize:nothing,onToggleFullscreen:nothing,onSearchToggle:nothing,onToggleAutoAccept:nothing,onChatViewChange:nothing,onDetach:nothing,onStartRename:nothing}))));}
const below=document.createElement('div');below.id='heads';document.body.append(below);createRoot(below).render(e(Heads));
f.setHeads=heads=>{f.heads=heads;f.redrawHeads();return true;};
f.head=key=>{const h=document.querySelector('[data-head="'+key+'"]'),q=c=>h.querySelector(c),box=n=>n&&getComputedStyle(n).display!=='none'?n.getBoundingClientRect():null;
 const name=box(q('.terminal-session-name')),folder=box(q('.terminal-session-path')),title=box(q('.terminal-session-title')),buttons=q('.terminal-header-actions').getBoundingClientRect(),all=q('.terminal-header').getBoundingClientRect();
 const t=q('.terminal-session-title');
 return{height:Math.round(all.height),folder:folder?q('.terminal-session-path').innerText:null,title:t?.textContent??null,tip:t?.getAttribute('title')??null,cut:!!t&&t.scrollWidth>t.clientWidth,width:title?Math.round(title.width):0,
  order:!!name&&(!title||(folder?name.right<=folder.left&&folder.right<=title.left:name.right<=title.left)),oneLine:!title||(title.top>=all.top&&title.bottom<=all.bottom),clear:!title||title.right<=all.right+0.5&&(!h.classList.contains('focused')||title.right<=buttons.left+0.5)};};
f.set=rows=>{f.rows=rows;f.redraw();return true;};
f.add=(...rows)=>f.set([...f.rows,...rows]);
f.resize=width=>{f.width=width;f.redraw();return true;};
const row=id=>document.querySelector('[data-row="'+id+'"]');
f.title=id=>row(id)?.querySelector('.sb-sub-title')?.textContent??null;
f.lists=provider=>f.calls.filter(c=>c.op==='list'&&(!provider||c.provider===provider)).length;
f.reads=()=>f.calls.filter(c=>c.op==='read').map(c=>c.id);
f.asked=()=>f.namer.calls.map(c=>c.user);
f.kept=()=>Object.fromEntries(JSON.parse(localStorage.getItem('spale.tile-titles.v1')||'[]').map(([key,title])=>[key.split('\u0000')[1],title]));
// One row's geometry: is it one line, is the name whole, where the title is and whether it is cut.
f.shape=id=>{const r=row(id),item=r.querySelector('.sb-sub-item'),label=r.querySelector('.sb-sub-label'),title=r.querySelector('.sb-sub-title');
 const ib=item.getBoundingClientRect(),lb=label.getBoundingClientRect(),tb=title?.getBoundingClientRect();
 return{height:Math.round(ib.height),nameWhole:label.scrollWidth<=label.clientWidth,nameWidth:Math.round(lb.width),
  ...(title?{titleRight:tb.left>=lb.right-0.5,titleInside:tb.top>=ib.top&&tb.bottom<=ib.bottom&&tb.right<=ib.right+0.5,titleWidth:Math.round(tb.width),titleCut:/…/.test(title.textContent)||getComputedStyle(title).textOverflow==='ellipsis'||[...title.getClientRects()].some(b=>b.right>ib.right+0.5),lines:title.getClientRects().length,size:getComputedStyle(title).fontSize,nameSize:getComputedStyle(label).fontSize,tip:title.getAttribute('title')}:{})};};
// Contrast of an element's ink against the ground really under it: every ancestor's fill, laid over the one beneath.
const rgba=value=>{let m=value.match(/^rgba?\(([^)]+)\)$/);if(m){const p=m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);return[p[0],p[1],p[2],p[3]??1];}
 m=value.match(/^color\(srgb ([^)]+)\)$/);if(m){const p=m[1].split(/[\s\/]+/).filter(Boolean).map(Number);return[p[0]*255,p[1]*255,p[2]*255,p[3]??1];}return[0,0,0,0];};
const over=(under,[r,g,b,a])=>[under[0]*(1-a)+r*a,under[1]*(1-a)+g*a,under[2]*(1-a)+b*a];
const ground=el=>{const fills=[];for(let n=el;n;n=n.parentElement)fills.push(rgba(getComputedStyle(n).backgroundColor));return fills.reverse().reduce(over,[255,255,255]);};
const lum=c=>{const ch=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};return 0.2126*ch(c[0])+0.7152*ch(c[1])+0.0722*ch(c[2]);};
f.contrast=el=>{if(!el)return 0;let dim=1;for(let n=el;n;n=n.parentElement)dim*=Number(getComputedStyle(n).opacity);const under=ground(el);const ink=rgba(getComputedStyle(el).color);ink[3]*=dim;
 const shown=over(under,ink);const [hi,lo]=[lum(shown),lum(under)].sort((x,y)=>y-x);return Math.round((hi+0.05)/(lo+0.05)*100)/100;};
f.inks=id=>({title:f.contrast(row(id).querySelector('.sb-sub-title')),name:f.contrast(row(id).querySelector('.sb-sub-label'))});
f.ready=true;
</script></body></html>`;
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const repo = path.resolve(__dirname, '..');
const artifactArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-tile-titles-'));
const port = 5223;
const themes = [...new Set([...fs.readFileSync(path.join(repo, 'src/renderer/styles/themes.css'), 'utf8').matchAll(/data-theme=['"]([a-z-]+)['"]/g)].map(m => m[1]))];
const candidates = process.platform === 'win32' ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')] : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable; this check never installs a browser.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
fs.mkdirSync(artifact, { recursive: true });
const results = { at: new Date().toISOString(), scope: 'Real ConversationName, lib/tile-titles.ts and app CSS in isolated Chromium. The CLI history, the Studio catalogue, CLI hooks and the title writer are mocked; no native application, PTY, provider or model runs.', checks: [], failures: [], errors: [], contrast: {}, cleanup: {} };
let server, browser, client, browserExited = false;

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = e => {
    const packet = JSON.parse(e.data);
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
async function settle(expression, ms = 3000) {
  for (let waited = 0; waited < ms; waited += 50) { if (await client.evaluate(expression) === true) return true; await delay(50); }
  return false;
}
async function check(name, expression) {
  const value = await client.evaluate(expression);
  if (value === true) { results.checks.push(name); console.log('PASS ' + name); return; }
  results.failures.push({ name, value });
  console.log('FAIL ' + name + ' [' + JSON.stringify(value) + ']');
}
const hook = (agentId, event) => client.evaluate('__fixture.hook(' + JSON.stringify(agentId) + ',' + JSON.stringify(event) + ')');
const says = (id, title) => `__fixture.title(${JSON.stringify(id)})===__fixture.sidebarTitle(${JSON.stringify(title)})`;
const session = (id, cli, archive, name, type = 'agent') => `__fixture.session(${JSON.stringify(id)},${JSON.stringify(cli)},${JSON.stringify(archive)},${JSON.stringify(name)},${JSON.stringify(type)})`;
const report = (tile, cli, archive, id, name, more = {}) => hook(tile + '.g1', { hook_event_name: name, session_id: id, cli, agent: cli, spale_archive_id: archive, ...more });
const FIRST_A = 'make the tile header switch two buttons only, terminal and chat, and a double press should move every agent in the space at once';
const FIRST_B = 'look at the terminal tail change and tell me whether a taller tile still keeps its history';

async function main() {
  const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
  server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client'] }, plugins: [{ name: 'tile-titles-fixture', enforce: 'pre', configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/__tile-titles.html') return next();
      try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, fixtureHtml)); } catch (error) { next(error); }
    });
  } }] });
  await server.listen();
  const profile = path.join(artifact, 'chrome-profile-' + Date.now());
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=900,700', 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.once('exit', () => { browserExited = true; });
  browser.stderr.on('data', data => fs.appendFileSync(path.join(artifact, 'chrome.log'), data));
  let target;
  for (let n = 0; n < 80; n++) {
    try {
      const cdpPort = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
      target = (await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json()).find(t => t.type === 'page');
      if (target) break;
    } catch { }
    await delay(100);
  }
  assert.ok(target, 'Chromium did not open a page');
  client = await connect(target);
  await client.call('Runtime.enable');
  await client.call('Page.enable');
  await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__tile-titles.html' });
  assert.ok(await settle('window.__fixture?.ready===true', 30000), 'Fixture did not load: ' + results.errors.join('\n'));

  await client.evaluate(`Object.assign(__fixture.bindings,{'arch-a':{terminal:'a',provider:'claude',native:'conv-a'},'arch-b':{terminal:'b',provider:'claude',native:'conv-b'}});
    __fixture.folders['claude|D:/work']=[{id:'conv-a',title:${JSON.stringify(FIRST_A)}},{id:'conv-b',title:${JSON.stringify(FIRST_B)}}];
    __fixture.say('claude|conv-a',['user','<system-reminder>\\nToday is Friday.\\n</system-reminder>'],['user','/model'],['user',${JSON.stringify(FIRST_A)}],['tool','Tool: Read'],['assistant','The header has two buttons now.'],['assistant','And a double press moves everyone.']);
    __fixture.say('claude|conv-b',['user',${JSON.stringify(FIRST_B)}]);
    __fixture.names[${JSON.stringify(FIRST_A)}]='Two-button tile switch';__fixture.names[${JSON.stringify(FIRST_B)}]='Terminal tail review';
    __fixture.set([{session:${session('a', 'claude', 'arch-a', 'Iris')},focused:true},{session:${session('b', 'claude', 'arch-b', 'Cy')}},{session:${session('s', '', 'arch-s', 'Terminal 2', 'terminal')}}])`);
  await settle(`${says('a', 'Two-button tile switch')}&&${says('b', FIRST_B)}`);
  await check('An agent that has answered is named by a short written title; one that has only been asked, by its first message',
    `(${says('a', 'Two-button tile switch')}&&${says('b', FIRST_B)})||[__fixture.title('a'),__fixture.title('b')]`);
  await check('One read of the folder\'s list gave both agents their first message',
    `__fixture.lists()===1||__fixture.calls.filter(c=>c.op==='list')`);
  await check('The title was written once, from the opening exchange: what the person first asked and what the agent first answered, not injected context or a slash command',
    `(()=>{const c=__fixture.namer.calls;return (c.length===1&&c[0].user===${JSON.stringify(FIRST_A)}&&c[0].reply==='The header has two buttons now.')||c})()`);
  await check('A plain terminal has no conversation: its line has its name and no empty slot',
    `__fixture.title('s')===null&&document.querySelector('[data-row="s"] .sb-sub-item').children.length===2`);
  await client.evaluate(`__fixture.say('claude|conv-b',['assistant','A taller tile keeps its history.'])`);
  await report('b', 'claude', 'arch-b', 'conv-b', 'Stop');
  await check('When it answers, its first message gives way to its written title',
    String(await settle(says('b', 'Terminal tail review'), 2500)));
  await delay(500);
  await check('Written titles are kept on this computer', `(()=>{const k=__fixture.kept();return (k['conv-a']==='Two-button tile switch'&&k['conv-b']==='Terminal tail review'&&k['conv-k']==='Kept from last week')||k})()`);

  await client.evaluate(`__fixture.bindings['arch-k']={terminal:'k',provider:'claude',native:'conv-k'};__fixture.say('claude|conv-k',['user','old question'],['assistant','old answer']);
    __fixture.add({session:${session('k', 'claude', 'arch-k', 'Kit')}})`);
  await settle(says('k', 'Kept from last week'));
  await delay(400);
  await check('A kept title is shown without reading the conversation or writing it again',
    `(${says('k', 'Kept from last week')}&&!__fixture.reads().includes('conv-k')&&!__fixture.asked().includes('old question'))||[__fixture.title('k'),__fixture.reads(),__fixture.asked()]`);

  await client.evaluate(`__fixture.bindings['arch-c']={terminal:'c',provider:'claude'};__fixture.add({session:${session('c', 'claude', 'arch-c', 'Mae')}});__fixture.before=__fixture.calls.length;true`);
  await delay(400);
  await check('A run that has named no conversation has no title, and nothing is read for it',
    `(__fixture.title('c')===null&&!__fixture.calls.slice(__fixture.before).some(c=>c.op==='list'||c.op==='read'))||[__fixture.title('c'),__fixture.calls.slice(__fixture.before)]`);
  await report('c', 'claude', 'arch-c', 'conv-c', 'SessionStart', { source: 'startup' });
  await delay(250);
  await check('Named but not written yet: still no title', `__fixture.title('c')===null`);
  await client.evaluate(`__fixture.folders['claude|D:/work'].unshift({id:'conv-c',title:'add contrast checks to the sidebar'});__fixture.say('claude|conv-c',['user','add contrast checks to the sidebar']);true`);
  await check('Its first message appears once its CLI has written the conversation, with no further report',
    String(await settle(says('c', 'add contrast checks to the sidebar'), 2500)));
  await client.evaluate(`__fixture.names['add contrast checks to the sidebar']='Sidebar contrast checks';__fixture.say('claude|conv-c',['assistant','Added, on all themes.'])`);
  await check('An agent whose CLI reports nothing more still gets its title once it has answered',
    String(await settle(says('c', 'Sidebar contrast checks'), 2500)));
  await delay(900);
  await client.evaluate(`__fixture.quiet=__fixture.calls.length+__fixture.namer.calls.length;true`);
  await delay(1500);
  await check('Nothing is polled: with every name known and no report, nothing is read or written',
    `(__fixture.calls.length+__fixture.namer.calls.length===__fixture.quiet)||__fixture.calls.slice(-4)`);

  await check('The group room\'s first line and the Operator\'s attribution are not part of a name',
    `(()=>{const r=[__fixture.shownTitle('[Group chat. Your name here is Cy. Also in the room: Iris (Claude), Mae (Claude). This message is for everyone. Ref g-z5fg8a] test'),__fixture.shownTitle('[Operator -> Iris]: ship the release notes'),__fixture.shownTitle('  Fix   the\\n build  '),__fixture.shownTitle('[draft] keep brackets a person wrote'),__fixture.shownTitle(null),__fixture.shownTitle('x'.repeat(400)).length];
      return (r[0]==='test'&&r[1]==='ship the release notes'&&r[2]==='Fix the build'&&r[3]==='[draft] keep brackets a person wrote'&&r[4]===''&&r[5]===160)||r})()`);
  await check('An opening exchange is the first real question and the first words of the answer, and nothing until there is an answer',
    `(()=>{const x=__fixture.openingExchange,r=[x([{role:'user',text:'hello'}]),x([{role:'assistant',text:'unasked'},{role:'user',text:'  q  '},{role:'tool',text:'t'},{role:'assistant',text:''},{role:'assistant',text:' a '}]),x([{role:'user',text:'[Request interrupted by user]'},{role:'user',text:'/clear'},{role:'user',text:'[Operator -> Cy]: real'},{role:'assistant',text:'yes'}]),x([])];
      return (r[0]===null&&r[1].user==='q'&&r[1].reply==='a'&&r[2].user==='real'&&r[2].reply==='yes'&&r[3]===null)||r})()`);
  await client.evaluate(`__fixture.bindings['arch-d']={terminal:'d',provider:'claude',native:'conv-d'};
    __fixture.folders['claude|D:/work'].unshift({id:'conv-d',title:'[Group chat. Your name here is Wren. Also in the room: Iris (Claude). This message is for everyone. Ref g-abc234] is everyone here'});
    __fixture.say('claude|conv-d',['user','[Group chat. Your name here is Wren. Also in the room: Iris (Claude). This message is for everyone. Ref g-abc234]\\nis everyone here']);
    __fixture.add({session:${session('d', 'claude', 'arch-d', 'Wren')}})`);
  await check('A conversation begun from the group room is named by what was said, not by the room\'s line',
    String(await settle(says('d', 'is everyone here'))));
  await client.evaluate(`__fixture.names['is everyone here']='Group room roll call';__fixture.say('claude|conv-d',['assistant','Wren here.'])`);
  await report('d', 'claude', 'arch-d', 'conv-d', 'Stop');
  await check('And its title is written from what was said, without the room\'s line',
    `${await settle(says('d', 'Group room roll call'), 2500)}&&__fixture.asked().includes('is everyone here')&&!__fixture.asked().some(u=>u.includes('Group chat.'))`);

  await report('a', 'claude', 'arch-a', 'conv-a2', 'SessionStart', { source: 'clear' });
  await check('After /clear the previous conversation\'s name is gone at once', String(await settle(`__fixture.title('a')===null`, 600)));
  await client.evaluate(`__fixture.folders['claude|D:/work'].unshift({id:'conv-a2',title:'write the changelog'});__fixture.say('claude|conv-a2',['user','write the changelog']);true`);
  await report('a', 'claude', 'arch-a', 'conv-a2', 'UserPromptSubmit');
  await check('And the new conversation\'s name takes its place', String(await settle(says('a', 'write the changelog'), 2500)));
  await hook('a.sub', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-b', parent_session_id: 'conv-a2', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-a' });
  await hook('a.sub', { hook_event_name: 'Stop', session_id: 'conv-b', parent_session_id: 'conv-a2', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-a' });
  await delay(400);
  await check('A subagent of the tile does not rename its line', says('a', 'write the changelog'));

  await client.evaluate(`__fixture.bindings['arch-g']={terminal:'g',provider:'claude',native:'conv-g'};__fixture.byId['claude|conv-g']='port the importer';
    __fixture.add({session:${session('g', 'claude', 'arch-g', 'Juno')}})`);
  await check('A conversation its folder\'s list does not hold is read by its id', String(await settle(`${says('g', 'port the importer')}&&__fixture.reads().includes('conv-g')`)));

  await client.evaluate(`__fixture.bindings['arch-h']={terminal:'h',provider:'codex',native:'conv-h'};
    __fixture.folders['codex|D:/work']=[{id:'conv-h',title:'look at the sidebar'}];__fixture.say('codex|conv-h',['user','look at the sidebar']);
    __fixture.add({session:${session('h', 'codex', 'arch-h', 'Rhea')}})`);
  await settle(says('h', 'look at the sidebar'));
  await delay(900);
  await client.evaluate(`__fixture.folders['codex|D:/work'][0].title='Sidebar conversation names';__fixture.codexLists=__fixture.lists('codex');true`);
  await report('b', 'claude', 'arch-b', 'conv-b', 'UserPromptSubmit');
  await delay(500);
  await check('Another agent\'s turn is not a reason to look at this one: it keeps its name and its folder is not read',
    `(${says('h', 'look at the sidebar')}&&__fixture.lists('codex')===__fixture.codexLists)||[__fixture.title('h'),__fixture.lists('codex'),__fixture.codexLists]`);
  await report('h', 'codex', 'arch-h', 'conv-h', 'Stop');
  await check('Its own turn end is: the renamed conversation shows its new name', String(await settle(says('h', 'Sidebar conversation names'), 2500)));

  await client.evaluate(`__fixture.bindings['arch-x']={terminal:'x',provider:'claude',native:'conv-x'};
    __fixture.folders['claude|D:/work'].unshift({id:'conv-x',title:'nobody can name this'});__fixture.say('claude|conv-x',['user','nobody can name this'],['assistant','so it keeps its first message']);
    __fixture.add({session:${session('x', 'claude', 'arch-x', 'Xan')}})`);
  await settle(`__fixture.asked().includes('nobody can name this')`);
  for (let turn = 0; turn < 4; turn++) {
    await report('x', 'claude', 'arch-x', 'conv-x', 'UserPromptSubmit');
    await delay(220);
    await report('x', 'claude', 'arch-x', 'conv-x', 'Stop');
    await delay(220);
  }
  await check('A title that could not be written is asked for twice and no more; the first message stays the name',
    `(()=>{const n=__fixture.asked().filter(u=>u==='nobody can name this').length;return (n===2&&${says('x', 'nobody can name this')})||[n,__fixture.title('x')]})()`);
  await check('Titles were written one at a time', `__fixture.namer.most===1||__fixture.namer.most`);
  await client.evaluate(`__fixture.namer.missing=true;Object.assign(__fixture.bindings,{'arch-y':{terminal:'y',provider:'claude',native:'conv-y'},'arch-z':{terminal:'z',provider:'claude',native:'conv-z'}});
    __fixture.folders['claude|D:/work'].unshift({id:'conv-y',title:'first of two'},{id:'conv-z',title:'second of two'});
    __fixture.say('claude|conv-y',['user','first of two'],['assistant','one']);__fixture.say('claude|conv-z',['user','second of two'],['assistant','two']);
    __fixture.olderAt=__fixture.namer.calls.length;__fixture.add({session:${session('y', 'claude', 'arch-y', 'Yul')}},{session:${session('z', 'claude', 'arch-z', 'Zed')}})`);
  await settle(`${says('y', 'first of two')}&&${says('z', 'second of two')}`);
  await report('y', 'claude', 'arch-y', 'conv-y', 'Stop');
  await report('z', 'claude', 'arch-z', 'conv-z', 'Stop');
  await delay(700);
  await check('On a shell that cannot write titles the asking stops after its first refusal, and every line keeps its first message',
    `(()=>{const n=__fixture.namer.calls.length-__fixture.olderAt;return (n===1&&${says('y', 'first of two')}&&${says('z', 'second of two')})||[n,__fixture.title('y'),__fixture.title('z')]})()`);

  await client.evaluate(`Object.assign(__fixture.bindings,{'arch-m':{terminal:'m',provider:'gemini',native:'conv-m'},'arch-o':{terminal:'o',provider:'opencode',native:'ses_o'}});
    __fixture.refuse.opencode='This OpenCode history schema is not supported.';
    __fixture.add({session:${session('m', 'gemini', 'arch-m', 'Gem')}},{session:${session('o', 'opencode', 'arch-o', 'Otto')}})`);
  await settle(`__fixture.lists('opencode')===1`);
  await report('o', 'opencode', 'arch-o', 'ses_o', 'UserPromptSubmit', { turn_id: 'msg_1' });
  await report('o', 'opencode', 'arch-o', 'ses_o', 'Stop', { turn_id: 'msg_1', last_assistant_message: 'done' });
  await report('m', 'gemini', 'arch-m', 'conv-m', 'Stop');
  await delay(900);
  await check('A CLI with no history reader is never asked, one that is turned down is asked once, and both lines keep their names alone',
    `(()=>{const r=[__fixture.title('m'),__fixture.title('o'),__fixture.lists('gemini'),__fixture.lists('opencode'),__fixture.calls.filter(c=>c.op==='read'&&(c.provider==='gemini'||c.provider==='opencode')).length,__fixture.calls.some(c=>c.op==='history-get'&&c.id==='arch-m')];
      return (r[0]===null&&r[1]===null&&r[2]===0&&r[3]===1&&r[4]===0&&r[5]===false)||r})()`);

  await client.evaluate(`__fixture.set(__fixture.rows.filter(r=>['a','b','c','s','d'].includes(r.session.id)))`);
  await delay(150);
  await check('A written title is read whole beside the name in a narrow sidebar, on one line',
    `(()=>{const out=['b','c','d'].map(id=>__fixture.shape(id));return out.every(s=>s.height===28&&s.nameWhole&&s.titleRight&&s.titleInside&&!s.titleCut&&parseFloat(s.size)<parseFloat(s.nameSize))||out})()`);
  await client.evaluate(`__fixture.folders['claude|D:/work'].unshift({id:'conv-a3',title:${JSON.stringify(FIRST_A)}});__fixture.say('claude|conv-a3',['user',${JSON.stringify(FIRST_A)}]);delete __fixture.names[${JSON.stringify(FIRST_A)}];true`);
  await report('a', 'claude', 'arch-a', 'conv-a3', 'SessionStart', { source: 'clear' });
  await settle(says('a', FIRST_A));
  await check('A long first message goes on under the name, ends at a word with no dots, and is whole in its tooltip',
    `(()=>{const s=__fixture.shape('a');return (s.height===43&&s.lines===2&&s.nameWhole&&s.titleInside&&!s.titleCut&&s.tip===${JSON.stringify(FIRST_A)}&&__fixture.title('a')==='make the tile header switch two buttons only')||[s,__fixture.title('a')]})()`);
  await client.evaluate(`__fixture.bindings['arch-n']={terminal:'n',provider:'claude',native:'conv-b'};
    __fixture.add({session:${session('n', 'claude', 'arch-n', 'An agent somebody gave a very long name to')}})`);
  await settle(`__fixture.title('n')!==null`);
  await check('A long name leaves the title its place: it goes on under the name, whole',
    `(()=>{const s=__fixture.shape('n');return (s.height<=58&&s.nameWhole&&s.titleInside&&!s.titleCut)||s})()`);
  await client.evaluate(`__fixture.set(__fixture.rows.filter(r=>r.session.id!=='n'))`);
  for (const theme of ['graphite', 'void', 'light']) {
    await client.evaluate('document.documentElement.dataset.theme=' + JSON.stringify(theme) + ';true');
    await delay(200);
    const shot = await client.call('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 290, height: 200, scale: 3 } });
    fs.writeFileSync(path.join(artifact, 'titles-' + theme + '.png'), Buffer.from(shot.data, 'base64'));
  }
  await client.evaluate('document.documentElement.dataset.theme="graphite";__fixture.resize(900)');
  await delay(150);
  await check('In a wide sidebar it is on one line again', `(()=>{const s=__fixture.shape('a');return (s.height===28&&!s.titleCut&&s.nameWhole)||s})()`);
  await client.evaluate('__fixture.resize(232)');

  const head = (key, id, name, width, focused) => `{key:${JSON.stringify(key)},width:${width},focused:${!!focused},session:{...${session(id, 'claude', 'arch-' + id, name)},cwd:'C:/work/projects/Harbour'}}`;
  await client.evaluate(`__fixture.setHeads([${head('wide', 'b', 'Rey', 560, true)},${head('bare', 'a', 'Knox', 560)},${head('held', 'a', 'Knox', 560, true)},${head('thin', 'b', 'Gus', 380)},
    {key:'plain',width:560,focused:false,session:${session('s', '', 'arch-s', 'Terminal 2', 'terminal')}}])`);
  await settle(`__fixture.head('wide').title!==null&&__fixture.head('bare').title!==null`);
  await check('A terminal tile says its name, its folder and then what its conversation is about, on one line',
    `(()=>{const h=__fixture.head('wide');return (h.title==='Terminal tail review'&&h.folder==='/Harbour'&&h.order&&h.oneLine&&h.clear&&!h.cut&&h.height===32)||h})()`);
  await check('A long title is cut at the end of the line, and whole in its tooltip',
    `(()=>{const h=__fixture.head('held');return (h.cut&&h.tip===${JSON.stringify(FIRST_A)}&&h.order&&h.oneLine&&h.clear&&h.width>=90)||h})()`);
  await check('A tile nobody points at gives the title the room its hidden buttons held',
    `(()=>{const a=__fixture.head('bare'),b=__fixture.head('held');return (a.width>b.width+100&&a.clear&&a.oneLine)||[a,b]})()`);
  await check('In a small tile the folder gives way to the title', `(()=>{const h=__fixture.head('thin');return (h.folder===null&&h.title==='Terminal tail review'&&!h.cut&&h.order&&h.clear)||h})()`);
  await check('A plain terminal keeps its name and its folder, with nothing after them', `(()=>{const h=__fixture.head('plain');return (h.title===null&&/work$/.test(h.folder))||h})()`);
  for (const theme of ['graphite', 'light']) {
    await client.evaluate('document.documentElement.dataset.theme=' + JSON.stringify(theme) + ';true');
    await delay(200);
    const box = await client.evaluate(`(()=>{const h=document.querySelector('#heads');h.style.cssText='position:fixed;inset:0 auto auto 0;z-index:9;padding:0 16px 12px;background:var(--bg-primary)';const b=h.getBoundingClientRect();return{x:0,y:0,width:b.width,height:b.height}})()`);
    const shot = await client.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 2 } });
    fs.writeFileSync(path.join(artifact, 'headers-' + theme + '.png'), Buffer.from(shot.data, 'base64'));
    await client.evaluate(`document.querySelector('#heads').style.cssText='';true`);
  }

  const weak = [];
  for (const theme of themes) {
    await client.evaluate('document.documentElement.dataset.theme=' + JSON.stringify(theme) + ';true');
    await delay(220);
    const focused = await client.evaluate(`__fixture.inks('a')`);
    const bare = await client.evaluate(`__fixture.inks('b')`);
    results.contrast[theme] = { focusedTitle: focused.title, focusedName: focused.name, bareTitle: bare.title, bareName: bare.name };
    const onHead = await client.evaluate(`[__fixture.contrast(document.querySelector('[data-head="bare"] .terminal-session-title')),__fixture.contrast(document.querySelector('[data-head="bare"] .terminal-path-leaf'))]`);
    if (onHead[0] < Math.min(4.5, onHead[1]) - 0.01) weak.push(theme + ': header title ' + onHead[0] + ' under its folder ' + onHead[1]);
    const floor = Math.min(4.5, bare.name);
    if (bare.title < floor - 0.01) weak.push(theme + ': bare title ' + bare.title + ' under ' + floor);
    if (focused.title < floor - 0.01) weak.push(theme + ': focused title ' + focused.title + ' under ' + floor);
    if (focused.title > focused.name + 0.01) weak.push(theme + ': focused title ' + focused.title + ' louder than its name ' + focused.name);
  }
  await client.evaluate('document.documentElement.dataset.theme="graphite";true');
  await check('On all ' + themes.length + ' themes the title keeps the contrast the theme gives a row\'s quiet name, on a bare row and on the focused fill, and is never louder than the name',
    JSON.stringify(weak.length ? weak : true));

  await check('A name is only ever read or written here: nothing was started, resumed or sent to a CLI',
    `(()=>{const acts=__fixture.unexpected.filter(name=>!/^on[A-Z]|^resourceSnapshot$/.test(name));return acts.length===0||acts})()`);
  const source = file => fs.readFileSync(path.join(repo, file), 'utf8');
  assert.match(source('src/renderer/components/layout/Sidebar.tsx'), /<span className="sb-sub-label">\{it\.label\}<\/span>[\s\S]{0,300}\{it\.closes\?\.what === 'terminal' && <ConversationName session=\{sessionById\(it\.closes\.sessionId\)\} \/>\}/, 'The sidebar says the conversation on a terminal line, after its name');
  assert.match(source('src-tauri/src/main.rs'), /"nameConversation" => \{[\s\S]{0,300}std::thread::spawn\(move \|\| \{[\s\S]{0,200}ai::name_conversation\(&payload\)/, 'The shell writes a title off the bridge thread');
  assert.match(source('src-tauri/src/window_init.js'), /'summarizeTerminalContext', 'aiCompleteCode', 'nameConversation',/, 'and the window waits for it as a call that answers later');
  assert.match(source('src-tauri/src/ai.rs'), /pub fn name_conversation\(payload: &Value\) -> Value \{[\s\S]{0,500}match chat_title\(&user, &reply\)/, 'by the call that names SpaleChat\'s threads');
  results.checks.push('Where it stands in the app');
  console.log('PASS Where it stands in the app: on a terminal\'s line in the sidebar, written by the call that names SpaleChat\'s threads');
  assert.deepEqual(results.errors, [], 'Page errors');
  assert.deepEqual(results.failures, [], results.failures.length + ' check(s) failed');
  results.pass = true;
}
main().catch(error => { results.pass = false; results.failure = error.stack; console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (client) {
    try { await client.call('Browser.close'); results.cleanup.browserCloseRequested = true; } catch (error) { results.cleanup.browserCloseError = String(error); }
    client.close();
  }
  if (browser) {
    for (let n = 0; n < 50 && !browserExited; n++) await delay(100);
    results.cleanup.browserExited = browserExited;
    if (!browserExited) { browser.kill(); results.cleanup.forcedRootCleanup = true; }
  }
  if (server) { await server.close(); results.cleanup.viteClosed = true; }
  fs.writeFileSync(path.join(artifact, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ pass: results.pass, checks: results.checks.length, failed: results.failures.length, artifact, cleanup: results.cleanup }));
});
