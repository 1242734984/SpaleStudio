const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const repo = path.resolve(__dirname, '..');
const artifactArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-group-chat-'));
fs.mkdirSync(artifact, { recursive: true });
const port = 5219;
const candidates = process.platform === 'win32'
  ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')]
  : ['/usr/bin/google-chrome', '/usr/bin/chromium'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const panelStub = String.raw`import React from 'react';import {useTerminalStore} from '../../stores/terminal-store';import {registerTileSender} from '../../lib/tile-senders';
export const TerminalPanel=props=>{
 const f=window.__fixture;
 const live=useTerminalStore(s=>s.sessions.find(x=>x.id===props.session.id))||props.session;
 const agent=live.type==='agent'||!!live.cliId;
 React.useEffect(()=>agent?registerTileSender(live.id,{
  send:async text=>{if(f.refuse[live.id])throw Error(f.refuse[live.id]);(f.sent[live.id]=f.sent[live.id]||[]).push(text);f.say(live.id,'user',text);f.hook(live.id,'UserPromptSubmit');},
  interrupt:()=>{f.stopped.push(live.id);f.hook(live.id,'Interrupt');}}):undefined,[live.id,agent]);
 if(live.chatDeck!==undefined&&!props.deck&&!props.embedded)return null;
 return React.createElement('div',{className:'terminal-panel'+(props.embedded?' terminal-panel--embedded':''),'data-session-id':live.id,'data-visible':String(props.visible!==false),
  onClick:()=>useTerminalStore.getState().setActive(live.id)},
  React.createElement('div',{className:'fx-chat'},React.createElement('p',null,live.name+', in its own tab.'),React.createElement('textarea',{placeholder:'Message '+live.name+'…','aria-label':'Message '+live.name})));
};`;
const dockStub = "const f=window.__fixture;const state={get model(){return{getNodeById:id=>f.dock.has(id)?{id}:null}},addDockTab:(id,name,component,config)=>{f.dock.set(id,{name,component,config});f.bump();},removeTab:id=>{if(f.dock.delete(id))f.bump();}};export const useDockStore={getState:()=>state};";

const fixtureHtml = String.raw`<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><title>Group chat</title>
<style>html,body,#root{height:100%;margin:0}#root{background:var(--bg-void,#050505)}
#space{display:grid;height:100%;padding:4px;box-sizing:border-box;gap:0;grid-auto-rows:minmax(0,1fr)}
.fx-cell{position:relative;display:flex;min-width:0;min-height:0}
.fx-tile{display:flex;flex-direction:column;flex:1;min-width:0;margin:3px;border:1px solid var(--border-primary);border-radius:var(--radius-lg);overflow:hidden;background:var(--bg-terminal,var(--bg-primary))}
.fx-head{display:flex;align-items:center;height:32px;padding:0 10px;border-bottom:1px solid var(--border-secondary);color:var(--text-secondary);font:12px var(--font-sans)}
.fx-tile>.terminal-panel{flex:1;margin:0;border:0;border-radius:0}.terminal-panel{min-height:0;overflow:hidden}
.fx-chat{display:flex;flex-direction:column;gap:10px;height:100%;padding:16px;box-sizing:border-box;color:var(--text-primary);font:13px/1.55 var(--font-sans)}
.fx-chat p{margin:0}.fx-chat textarea{margin-top:auto;height:44px;padding:10px 12px;border:1px solid var(--border-primary);border-radius:12px;background:transparent;color:inherit;font:inherit;resize:none;outline:0}</style></head>
<body><main id="root"></main><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/terminal.css';
const f=window.__fixture={dock:new Map(),unexpected:[],sent:{},refuse:{},stopped:[],history:{},n:0,bump:()=>{}};
// Reading a CLI's history is the one thing the room asks of the shell; anything else is recorded.
const shell={cliSlashCommands:async(cli,bin,cwd)=>{(f.asked=f.asked||[]).push(cli+'@'+cwd);return{cli,cwd,commands:cli==='claude'?[{name:'deploy-site',detail:'Deploy this project',hint:'[branch]',source:'project'}]:[],pending:false};},onCliSlashCommands:()=>()=>{},providerHistoryRead:async input=>{const all=f.history[input.id]||[];const from=Number(input.cursor||0);return{messages:all.slice(from),nextCursor:String(all.length),more:false};}};
window.spalestudio=new Proxy(shell,{get(target,key){if(key in target)return target[key];if(typeof key!=='string'||key==='then'||key==='toJSON')return undefined;return(...args)=>{f.unexpected.push(key);return key.startsWith('on')?()=>{}:Promise.resolve(null);};}});
const {useTerminalStore}=await import('/stores/terminal-store.ts');f.store=useTerminalStore;
f.turns=await import('/lib/tile-conversation.ts');
f.lib=await import('/lib/chat-deck.ts');
f.group=await import('/lib/group-chat.ts');
f.screens=(await import('/lib/agent-screen.ts')).useAgentScreenStore;
const {ChatDeck}=await import('/components/terminal/ChatDeck.tsx');
const {TerminalPanel}=await import('/components/terminal/TerminalPanel.tsx');
const cli={a:'claude',b:'claude',c:'codex',d:'opencode'};
/** What a CLI's hook relay reports, for this tile's run. */
f.hook=(id,name)=>{const event={hook_event_name:name,spale_archive_id:'arch-'+id,cli:cli[id],session_id:'conv-'+id};f.turns.observeTileConversationHook(id,event);f.turns.observeTileTurnHook(id,event);};
f.say=(id,role,text)=>{(f.history['conv-'+id]=f.history['conv-'+id]||[]).push({id:'m'+(++f.n),role,text});};
/** The agent answers and its turn ends. */
f.answer=(id,text)=>{f.say(id,'assistant',text);f.hook(id,'Stop');};
const agent=(id,name)=>({id,type:'agent',name,cliId:cli[id],cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true,archiveId:'arch-'+id});
useTerminalStore.setState({sessions:[agent('a','Luna'),agent('b','Rey'),agent('c','Iris'),agent('d','Nova'),
 {id:'s',type:'terminal',name:'Shell',cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true}],activeId:'a'});
useTerminalStore.subscribe(()=>{f.lib.syncChatDeckBlock();});
const e=React.createElement;
function Space(){const sessions=useTerminalStore(s=>s.sessions);const [,bump]=React.useState(0);f.bump=()=>bump(n=>n+1);
 const tiles=sessions.filter(s=>!s.background&&s.chatDeck===undefined);const deck=f.dock.has('dock_chat_deck');
 return e('div',{id:'space',style:{gridTemplateColumns:deck&&tiles.length?'minmax(0,3.4fr) minmax(0,1fr)':'repeat('+(tiles.length>1?3:1)+',minmax(0,1fr))'}},
  deck&&e('div',{className:'fx-cell',key:'deck'},e(ChatDeck,{onRequestNewTerminal:()=>{}})),
  tiles.map(s=>e('div',{className:'fx-cell',key:s.id},e('div',{className:'fx-tile','data-tile':s.id},e('div',{className:'fx-head'},s.name),e(TerminalPanel,{session:s,onRequestNewTerminal:()=>{}})))));}
createRoot(document.getElementById('root')).render(e(Space));
const all=sel=>[...document.querySelectorAll(sel)];
f.input=()=>document.querySelector('[data-group-chat] textarea');
f.inRoom=()=>!!document.querySelector('.cdk-room.is-shown [data-group-chat]:not([hidden])')&&document.querySelector('[data-deck-room]').classList.contains('is-shown');
f.to=()=>all('.grp-chip[aria-pressed="true"]').map(c=>c.textContent).join('|');
f.how=()=>document.querySelector('.grp-how')?.textContent??'';
f.choices=()=>all('.grp-choices li b').map(b=>b.textContent).join('|');
f.answers=()=>all('.grp-answer').map(a=>a.dataset.roomAnswer+':'+[...a.classList].find(c=>c.startsWith('is-')).slice(3)).join(' ');
f.last=name=>all('.grp-answer[data-room-answer="'+name+'"]').pop();
f.yous=()=>all('.grp-you .grp-to').map(t=>t.textContent.slice(0,t.textContent.length-t.querySelector('time').textContent.length).trim()).join(' / ');
f.saved=()=>JSON.parse(localStorage.getItem('spale.group-chats.v1')||'{"threads":{}}');
f.shownTab=()=>document.querySelector('.cdk-tab[data-deck-tab].is-shown')?.dataset.deckTab??null;
f.act=(name,label)=>{const b=[...f.last(name).querySelectorAll('.grp-acts button')].find(x=>(x.getAttribute('aria-label')||x.textContent).includes(label));if(!b)throw Error('no '+label+' on '+name);b.click();return true;};
f.ready=true;
</script></body></html>`;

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
async function until(expression, label) { for (let n = 0; n < 200; n++) { if (await client.evaluate(expression) === true) return; await delay(50); } throw Error('Timeout: ' + label + ' [' + JSON.stringify(await client.evaluate(expression).catch(error => String(error))) + '] page errors: ' + JSON.stringify(results.errors)); }
async function check(name, expression) { const value = await client.evaluate(expression); assert.equal(value, true, name + ' [' + JSON.stringify(value) + ']'); results.checks.push(name); console.log('PASS ' + name); }
const run = expression => client.evaluate('(()=>{' + expression + ';return true})()');
const click = selector => client.evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)throw Error("missing "+' + JSON.stringify(selector) + ');e.click();return true})()');
const CODES = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, Backspace: 8 };
const key = async (name, modifiers = 0) => {
  await client.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: CODES[name] ?? 0, modifiers });
  await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: CODES[name] ?? 0, modifiers });
};
async function type(text) {
  await client.evaluate('__fixture.input().focus();true');
  await client.call('Input.insertText', { text });
  await delay(40);
}
const clear = () => client.evaluate('(()=>{const t=__fixture.input();t.focus();t.select();document.execCommand("delete");return true})()');
async function say(text) { await clear(); await type(text); await key('Enter'); await delay(60); }
async function screenshot(name) {
  for (const theme of ['graphite', 'void', 'light']) {
    await client.evaluate('document.documentElement.dataset.theme=' + JSON.stringify(theme) + ';true');
    await delay(320);
    const shot = await client.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(artifact, name + '-' + theme + '.png'), Buffer.from(shot.data, 'base64'));
  }
  await client.evaluate('document.documentElement.dataset.theme="graphite";true');
}

async function main() {
  const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
  server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'zustand'] }, plugins: [{ name: 'group-chat-fixture', enforce: 'pre', load(id) {
    const clean = id.split('?')[0].replaceAll('\\', '/');
    if (clean.endsWith('/src/renderer/components/terminal/TerminalPanel.tsx')) return { code: panelStub, map: null };
    if (clean.endsWith('/src/renderer/stores/dock-store.ts')) return { code: dockStub, map: null };
  }, configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/__group-chat.html') return next();
      try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, fixtureHtml)); } catch (error) { next(error); }
    });
  } }] });
  await server.listen();
  const profile = path.join(artifact, 'profile-' + Date.now());
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=1280,800', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target, cdp;
  for (let n = 0; n < 80 && !target; n++) {
    try { cdp = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); target = (await (await fetch('http://127.0.0.1:' + cdp + '/json/list')).json()).find(t => t.type === 'page'); } catch { }
    if (!target) await delay(100);
  }
  assert.ok(target, 'browser target');
  client = await connect(target);
  await client.call('Runtime.enable');
  await client.call('Page.enable');
  await client.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const url = 'http://127.0.0.1:' + port + '/__group-chat.html';
  await client.call('Page.navigate', { url });
  await until('window.__fixture?.ready===true&&document.querySelectorAll("[data-tile]").length===5', 'the Space with five tiles');

  await check('a Space of tiles has no room', '!document.querySelector("[data-deck-room]")&&!document.querySelector("[data-group-chat]")');
  await run('__fixture.lib.openGroupRoom()');
  await until('__fixture.inRoom()===true', 'the room on show');
  await check('the group chat gathers the agents into tabs and stands first among them, on show', '(()=>{const row=[...document.querySelectorAll(".cdk-tabs > .cdk-tab")];return (row.length===5&&row[0].hasAttribute("data-deck-room")&&row.slice(1).map(t=>t.dataset.deckTab).join("")==="abcd"&&__fixture.shownTab()===null)||row.map(t=>t.dataset.deckTab)})()');
  await check('every agent\'s own tile stays mounted behind the room, none of them on show: the room speaks through them', '(()=>{const p=[...document.querySelectorAll(".cdk .terminal-panel")].map(x=>x.dataset.sessionId+x.dataset.visible);return p.join(" ")==="afalse bfalse cfalse dfalse"||p})()');
  await check('with nothing said yet it says how to address someone, and lists who is here', '(()=>{const r=document.querySelector(".grp-empty");return (/all 4 agents/.test(r.querySelector("h2").textContent)&&[...r.querySelectorAll(".grp-roll button")].map(b=>b.textContent).join("|")==="Luna|Rey|Iris|Nova")||r.textContent})()');
  await check('with nobody named a message is for everyone, and the To line says so before it is sent', '__fixture.to()==="Everyone|Luna|Rey|Iris|Nova"&&/nobody named/.test(__fixture.how())');
  await screenshot('room-empty');

  await type('@');
  await until('__fixture.choices()==="everyone|Luna|Rey|Iris|Nova"', 'a bare @ offers the room and everyone in it');
  await type('re');
  await until('__fixture.choices()==="Rey"', '@re narrows to Rey');
  await screenshot('room-tagging');
  await key('Enter');
  await until('__fixture.input().value==="@Rey "&&__fixture.choices()===""', 'Enter completes the tag');
  await check('a tag completed from the list addresses who it names: the To line follows what is written', '__fixture.to()==="Rey"&&__fixture.how()==="tagged"&&Object.keys(__fixture.sent).length===0');
  await type('wire the header button');
  await key('Enter');
  await until('(__fixture.sent.b||[]).length===1', 'the message reached Rey');
  await check('the message goes to the tagged agent alone, through its own tile, opening with its own name in the room',
    '(()=>{const t=__fixture.sent.b[0];return (Object.keys(__fixture.sent).join()==="b"&&/^\\[Group chat\\. Your name here is Rey\\. Also in the room: Luna \\(.+\\), Iris \\(.+\\), Nova \\(.+\\)\\. This message is for you\\. Ref g-[a-z2-9]{6}\\]\\n@Rey wire the header button$/.test(t))||t})()');
  await check('the stream shows what was said, to whom, and that its agent is answering', '__fixture.yous()==="to Rey"&&__fixture.answers()==="Rey:working"&&__fixture.last("Rey").querySelector(".chat-working-row b")?.textContent==="Working"&&!!__fixture.last("Rey").querySelector(".chat-working-row__time")&&__fixture.input().value===""');
  await run('__fixture.history["conv-b"].push({id:"call-1",role:"tool",text:"Tool: Bash\\n{\\"command\\":\\"npm run build\\"}",callId:"b1",started:true})');
  await until('/npm run build/i.test(__fixture.last("Rey").querySelector(".chat-working-row b")?.textContent??"")', 'the room names the tool its agent runs');
  await run('__fixture.history["conv-b"].push({id:"call-1r",role:"tool",text:"built",callId:"b1"})');
  await until('__fixture.last("Rey").querySelector(".chat-working-row b")?.textContent==="Working"', 'the tool ended');
  await run('__fixture.screens.setState({byId:{...__fixture.screens.getState().byId,b:{work:{since:Date.now()-4000,tokens:"188",thinking:true},live:{}}}})');
  await until('__fixture.last("Rey").querySelector(".chat-working-row b")?.textContent==="Thinking"&&/188 tokens/.test(__fixture.last("Rey").querySelector(".chat-working-row small").textContent)', 'the room says it thinks');
  await run('__fixture.screens.setState({byId:{...__fixture.screens.getState().byId,b:{work:{since:Date.now()-4000,tokens:"210",writing:true},live:{said:"I look at the header first."}}}})');
  await until('/I look at the header first/.test(__fixture.last("Rey").querySelector(".grp-said")?.textContent??"")&&__fixture.last("Rey").querySelector(".chat-working-row b")?.textContent==="Writing the answer"', 'what it says stands there while it says it');
  await screenshot('room-working');
  await run('__fixture.screens.setState({byId:{}})');
  await check('the room shows what its agent does as SpaleChat does: the tool, the thinking, the clock and the words', '__fixture.answers()==="Rey:working"');
  await check('the Group tab says the room is waiting on an answer', 'document.querySelector("[data-deck-room]").classList.contains("is-working")');
  await run('__fixture.answer("b","On it.\\n\\n**Done**: the header button is wired.")');
  await until('__fixture.answers()==="Rey:done"', 'Rey answered');
  await check('its answer is read from its own CLI\'s history and drawn under the message, by name', '(()=>{const a=__fixture.last("Rey");return (a.querySelector(".grp-name").textContent==="Rey"&&a.querySelector(".grp-said strong")?.textContent==="Done"&&/On it\\./.test(a.querySelector(".grp-said").textContent)&&!/Group chat\\./.test(a.textContent))||a.textContent})()');
  await until('!document.querySelector("[data-deck-room]").classList.contains("is-working")', 'the room is quiet again');

  await clear();
  await type('Iris, check what Rey did');
  await check('a name written at the start of a message addresses that agent, though another is named in it', '__fixture.to()==="Iris"&&__fixture.how()==="named in your message"');
  await key('Enter');
  await until('(__fixture.sent.c||[]).length===1', 'the message reached Iris');
  await check('an agent addressed only now is told what the room said since it last heard: what went to another, and what that one answered',
    '(()=>{const t=__fixture.sent.c[0];return (/Your name here is Iris\\./.test(t)&&t.includes("Said in the room since you last heard from it:\\n- The user, to Rey: @Rey wire the header button\\n- Rey: On it. **Done**: the header button is wired.\\n\\nIris, check what Rey did")&&(__fixture.sent.b||[]).length===1)||t})()');
  await run('__fixture.answer("c","Looks right. One nit: the tooltip.")');
  await until('__fixture.answers()==="Rey:done Iris:done"', 'Iris answered');

  await run('__fixture.hook("a","UserPromptSubmit")');
  await say('@everyone status?');
  await until('["b","c","d"].every(id=>(__fixture.sent[id]||[]).some(t=>t.endsWith("@everyone status?")))', 'the free agents got it');
  await check('@everyone goes to every agent, and each is told it is for everyone', '["b","c","d"].every(id=>/This message is for everyone\\./.test(__fixture.sent[id].at(-1)))&&__fixture.yous().endsWith("to everyone")');
  await check('an agent in the middle of a turn is not interrupted: its message waits, and says so', '__fixture.sent.a===undefined&&/Luna:queued/.test(__fixture.answers())&&/in a turn/.test(__fixture.last("Luna").textContent)');
  await say('@Luna and one more thing');
  await until('__fixture.answers().split("Luna:queued").length===3', 'a second message waits behind the first');
  await run('__fixture.act("Luna","Take back")');
  await until('__fixture.answers().split("Luna:queued").length===2', 'the second one was taken back');
  await check('a waiting message can be taken back, and the one before it still waits', '__fixture.sent.a===undefined');
  await check('a message nobody got is a draft again: it leaves the stream and its words are back in the composer', '__fixture.yous()==="to Rey / to Iris / to everyone"&&__fixture.input().value==="@Luna and one more thing"&&__fixture.to()==="Luna"');
  await clear();
  await screenshot('room-talking');
  await run('__fixture.answer("a","(the turn Luna was in)")');
  await until('(__fixture.sent.a||[]).length===1', 'Luna\'s turn ended and the message went');
  await check('when its turn ends the waiting message goes, once, as it was written', '/Your name here is Luna\\./.test(__fixture.sent.a[0])&&__fixture.sent.a[0].endsWith("@everyone status?")&&/This message is for everyone\\./.test(__fixture.sent.a[0])');
  await run('__fixture.answer("a","Header done.");__fixture.answer("b","Tests pass.");__fixture.answer("c","Reviewing.");__fixture.hook("d","Stop")');
  await until('/Luna:done Rey:done Iris:done Nova:elsewhere$/.test(__fixture.answers())', 'every answer settled');
  await check('a CLI whose history cannot be read here is said to have answered in its own tab, not shown as silent', '/answered in its own tab/.test(__fixture.last("Nova").textContent)');
  await check('an answer shown in the room was seen there, so its tab is not marked; the one that answered in its own tab is', '(()=>{const done=[...document.querySelectorAll(".cdk-tab[data-deck-tab].is-done")].map(t=>t.dataset.deckTab).join("");return done==="d"||done})()');
  await run('__fixture.act("Nova","Open Nova")');
  await until('__fixture.shownTab()==="d"&&!__fixture.inRoom()', 'Nova\'s own tab');
  await check('an answer\'s agent is one press away: its own tab comes forward and the room steps back', 'document.querySelector(".cdk .terminal-panel[data-session-id=d]").dataset.visible==="true"');
  await click('[data-deck-room] [role=tab]');
  await until('__fixture.inRoom()===true', 'back in the room');
  await check('back in the room, what was said is still there', '__fixture.yous()==="to Rey / to Iris / to everyone"');
  await run('__fixture.lib.stepChatTab(1)');
  await until('!__fixture.inRoom()&&__fixture.shownTab()==="a"', 'Ctrl+Tab');
  await check('Ctrl+Tab from the room goes on to the tabs', '__fixture.shownTab()==="a"');
  await click('[data-deck-room] [role=tab]');
  await until('__fixture.inRoom()===true', 'back in the room again');

  await run('__fixture.refuse.b="The agent is waiting for a choice or permission. Answer that request or open its terminal first."');
  await say('@Rey again');
  await until('/Rey:failed$/.test(__fixture.answers())', 'Rey refused');
  await check('a message its agent could not take says why, in the agent\'s own words', '/waiting for a choice or permission/.test(__fixture.last("Rey").querySelector(".grp-error").textContent)&&__fixture.sent.b.length===2');
  await run('delete __fixture.refuse.b;__fixture.act("Rey","Send again")');
  await until('__fixture.sent.b.length===3&&/Rey:working$/.test(__fixture.answers())', 'sent again');
  await check('and can be sent again as it was', '__fixture.sent.b[2].endsWith("@Rey again")');
  await check('the composer\'s Stop stops the agents that are answering', '(()=>{document.querySelector("[data-group-chat] .asg-stop").click();return __fixture.stopped.join()==="b"||__fixture.stopped})()');
  await until('/Rey:(done|elsewhere)$/.test(__fixture.answers())', 'the stopped turn settled');

  await clear();
  await type('pull master');
  await click('.grp-chip[title^="Luna"]');
  await check('the To line can be set by hand, and says it was', '__fixture.to()==="Rey|Iris|Nova"&&__fixture.how()==="chosen here"');
  const before = await client.evaluate('JSON.stringify(Object.fromEntries(Object.entries(__fixture.sent).map(([k,v])=>[k,v.length])))');
  await key('Enter');
  await until('__fixture.yous().endsWith("to Rey, Iris and Nova")', 'sent to the three chosen');
  await check('a message goes to the ones chosen, and to nobody else', '(()=>{const was=' + before + ';const now=Object.fromEntries(Object.entries(__fixture.sent).map(([k,v])=>[k,v.length]));return (now.a===was.a&&now.b===was.b+1&&now.c===was.c+1&&now.d===was.d+1)||[was,now]})()');
  await run('__fixture.answer("b","Pulled.");__fixture.answer("c","Pulled.");__fixture.hook("d","Stop")');
  await until('!document.querySelector("[data-deck-room]").classList.contains("is-working")', 'quiet');

  await delay(600);
  await check('the chat is saved on this computer as a thread, called by the first thing said in it', '(()=>{const t=Object.values(__fixture.saved().threads);return (t.length===1&&t[0].title==="wire the header button"&&t[0].entries.filter(e=>e.kind==="you").length===5)||t.map(x=>[x.title,x.entries.length])})()');
  await click('.cth-toggle');
  await until('document.querySelectorAll(".cth-row").length===1', 'the list of group chats');
  await screenshot('room-threads');
  await click('.cth-tool[aria-label="New thread"]');
  await until('!!document.querySelector(".grp-empty")', 'a new group chat');
  await say('second thread');
  await until('Object.keys(__fixture.saved().threads).length===2', 'a second thread saved');
  await check('a new thread starts empty and is saved beside the first', '__fixture.yous()==="to everyone"&&document.querySelectorAll(".cth-row").length===2');
  await run('__fixture.answer("a","ok");__fixture.answer("b","ok");__fixture.answer("c","ok");__fixture.hook("d","Stop")');
  await until('!document.querySelector("[data-deck-room]").classList.contains("is-working")', 'quiet');
  await client.evaluate('(()=>{const rows=[...document.querySelectorAll(".cth-row")];const row=rows.find(r=>/wire the header/.test(r.textContent));row.click();return true})()');
  await until('__fixture.yous().startsWith("to Rey / to Iris")', 'the first thread opened again');
  await check('an earlier thread opens as it was left', '__fixture.yous()==="to Rey / to Iris / to everyone / to Rey / to Rey, Iris and Nova"');
  await check('through all of it the room asked the shell for nothing but to listen and to read: a CLI\'s history, and what changed in a folder', '__fixture.unexpected.every(k=>k.startsWith("on")||/^git(DiscoverRepository|GetStatus|GetBranches|IsRepo)$/.test(k))||__fixture.unexpected');

  await delay(600);
  await client.call('Page.navigate', { url });
  await until('window.__fixture?.ready===true&&document.querySelectorAll("[data-tile]").length===5', 'the Space again');
  await run('__fixture.lib.openGroupRoom()');
  await until('__fixture.inRoom()===true&&document.querySelectorAll(".grp-you").length===5', 'the room after a restart');
  await check('after a restart the room opens on the thread it was left on, with every answer settled', '!/working|queued/.test(__fixture.answers())&&__fixture.yous().startsWith("to Rey / to Iris")');
  await screenshot('room-restored');

  // "/" offers what each agent's own CLI offers in its terminal, and what is typed after it narrows the list.
  await run('__fixture.rows=()=>[...document.querySelectorAll(".chat-command-menu button")].map(b=>({name:b.querySelector("strong").textContent,hint:b.querySelector("em")?.textContent??"",marks:[...b.querySelectorAll("i")].map(i=>i.textContent).join("|"),on:b.getAttribute("aria-selected")==="true"}))');
  await clear(); await type('/');
  await until('__fixture.rows().length>100', 'the commands of every agent the message is for');
  const every = await client.evaluate('__fixture.rows().length');
  await type('u');
  const withU = await client.evaluate('__fixture.rows().length');
  await type('s');
  const withUs = await client.evaluate('__fixture.rows().length');
  await check('each letter typed after the slash narrows the commands', String(every > withU && withU > withUs && withUs >= 1) + '||' + JSON.stringify([every, withU, withUs]));
  await check('the command whose name starts with what was typed comes first, and is the one Enter or Tab takes', '(()=>{const r=__fixture.rows();return (r[0].name==="/usage"&&r[0].on&&r[0].marks.includes("in terminal"))||r.slice(0,3)})()');
  await check('the commands were asked of this computer once for each CLI and folder, and only when the slash was typed', '(()=>{const a=(__fixture.asked||[]).slice().sort().join(" ");return a==="claude@D:/fixture codex@D:/fixture opencode@D:/fixture"||a})()');
  await screenshot('room-commands');
  await clear(); await type('/ultrar');
  await check('a command only some of the agents have says whose it is', '(()=>{const r=__fixture.rows();return (r.length===1&&r[0].name==="/ultrareview"&&r[0].marks.startsWith("Claude"))||r})()');
  await clear(); await type('/deploy');
  await check('a command this computer adds is offered beside the built-in ones, with what it takes', '(()=>{const r=__fixture.rows();return (r.length===1&&r[0].name==="/deploy-site"&&r[0].hint==="[branch]")||r})()');
  await key('Escape');
  await check('Escape puts the list away and leaves what was typed', '__fixture.rows().length===0&&__fixture.input().value==="/deploy"');
  await clear(); await type('/us');
  await key('Tab');
  await until('__fixture.input().value==="/usage "', 'Tab writes the command into the message');
  await check('a command written in stays in the box, with the list closed, until it is sent', '__fixture.rows().length===0&&document.querySelectorAll(".grp-you").length===5');
  await key('Enter');
  await until('document.querySelectorAll(".grp-you").length===6', 'the command sent');
  await until('["a","b","c","d"].every(id=>(__fixture.sent[id]||[]).at(-1)==="/usage")', 'the command typed at every agent as it was written');
  await check('a command goes to each agent bare, so its CLI reads it as a command, and the room says where the answer is', '(()=>{const words=["Luna","Rey","Iris","Nova"].map(n=>__fixture.last(n).querySelector(".grp-word")?.textContent);return (/(elsewhere ?){4}/.test(__fixture.answers().split(" ").slice(-4).map(a=>a.split(":")[1]+" ").join(""))&&words.every(w=>w==="ran it in its own tab"))||[__fixture.answers(),words]})()');
  await clear(); await type('/usage');
  await check('a command typed in full is still shown, and Enter sends it instead of completing it again', '__fixture.rows()[0]?.name==="/usage"');
  await key('Enter');
  await until('document.querySelectorAll(".grp-you").length===7&&__fixture.input().value===""', 'sent with one Enter');
  await run('for(const id of ["a","b","c","d"])__fixture.hook(id,"Stop")');
  await clear(); await type('see /us');
  await check('a slash inside a message opens nothing', '__fixture.rows().length===0');
  await clear();

  assert.deepEqual(results.errors, [], 'page errors');
  fs.writeFileSync(path.join(artifact, 'results.json'), JSON.stringify(results, null, 2));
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
