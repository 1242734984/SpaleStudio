const fixtureHtml = String.raw `<!doctype html><html><head><meta charset="utf-8"><title>Tile chat session</title><style>html,body{margin:0;background:#0a0a0a}#root{display:grid;gap:8px;padding:8px}</style></head><body><main id="root"></main><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';
const f=window.__fixture={calls:[],unexpected:[],hooks:new Set(),sends:[],holds:{},bindings:{},lineage:{},roots:{}};
const say=(id,role,text)=>({id,role,text});
f.conversations={
 'conv-t1':[say('t1-u','user','T1_QUESTION'),say('t1-a','assistant','T1_ANSWER')],
 'conv-t6':[say('t6-u','user','T6_QUESTION'),say('t6-a','assistant','T6_ANSWER')],
 'conv-t6-cleared':[say('t6c-u','user','T6_AFTER_CLEAR')],
 'conv-t2':[say('t2-u','user','T2_QUESTION')],
 'conv-t3-run1':[say('r1-u','user','RUN1_QUESTION')],
 'conv-t3-run2':[say('r2-u','user','RUN2_QUESTION')],
 'conv-t3-thread2':[say('r2t-u','user','RUN2_NEW_THREAD')],
 'conv-t4-first':[say('t4a-u','user','T4_BEFORE_CLEAR')],
 'conv-t4-cleared':[say('t4b-u','user','T4_AFTER_CLEAR')],
 'conv-t5-intent':[say('t5i-u','user','T5_INTENT')],
 'conv-t5-actual':[say('t5a-u','user','T5_ACTUAL')],
 'conv-nested':[say('n-u','user','NESTED_RUN')],
};
const base={
 // The tile's saved LINEAGE, as a restore resolves it: heads are keyed by the
 // history key, and a run that has not bound yet inherits its predecessor's ID.
 terminalContinuation:async(key,archive)=>{f.calls.push({op:'continuation',key,archive});const l=f.lineage[key]||{};
  return{historyKey:key,latestArchiveId:l.latest??archive,archiveIds:[archive],provider:l.provider,...(l.native?{nativeSessionId:l.native,resumeStatus:'verified'}:{resumeStatus:'missing'})};},
 // One archive's own catalogue row: what THAT run's hooks (or its exact resume) bound.
 agentSessionHistory:async(op,input)=>{f.calls.push({op:'history-'+op,input});if(op!=='get')throw Error('Unexpected history op '+op);
  const b=f.bindings[input.id];if(!b)return{ok:false,error:'Session is not in Studio history'};
  return{ok:true,entry:{id:input.id,sessionId:b.terminal,provider:b.provider,title:'',cwd:'D:/fixture',createdAt:1,updatedAt:1,mode:'terminal',...(b.native?{nativeSessionId:b.native}:{})},draft:'',draftRevision:0};},
 providerHistoryRead:async input=>{f.calls.push({op:'read',input});const hold=f.holds[input.id];if(hold&&!hold.used){hold.used=true;await hold.promise;}
  await new Promise(r=>setTimeout(r,5));const messages=f.conversations[input.id];if(typeof messages==='string')throw Error(messages);if(!messages)throw Error('Provider conversation not found');return{messages,more:false};},
 onClaudeHookEvent:cb=>{f.hooks.add(cb);return()=>f.hooks.delete(cb);},
};
// Anything else the chat face reaches for is recorded: starting, resuming or
// re-resolving a session from it is exactly what must never happen.
window.spalestudio=new Proxy(base,{get(target,key){if(key in target)return target[key];if(typeof key!=='string'||key==='then'||key==='toJSON')return undefined;
 return(...args)=>{f.unexpected.push(key);return key.startsWith('on')?()=>{}:Promise.resolve(null);};}});
f.hook=(agentId,event)=>{for(const cb of [...f.hooks])cb({agentId,event});return true;};
f.holdRead=id=>{let release;f.holds[id]={promise:new Promise(r=>release=r),used:false};f.holds[id].release=release;return true;};
f.release=id=>{f.holds[id]?.release();return true;};
// What the terminal panel does when an agent tile appears: watch its CLI's reports.
// (A variable URL: a build without the module still loads, and simply has nothing to install.)
const trackerUrl='/lib/tile-conversation.ts';
f.watch=async()=>{try{const m=await import(/* @vite-ignore */ trackerUrl);m.watchTileConversations();return true;}catch{return false;}};
const {TileChat}=await import('/components/terminal/TileChat.tsx');
f.live=async(id,archiveId)=>{
 const [{observeAgentTurns},screen,{useTerminalStore},{Terminal}]=await Promise.all([import('/lib/agent-turns.ts'),import('/lib/agent-screen.ts'),import('/stores/terminal-store.ts'),import('@xterm/xterm')]);
 useTerminalStore.setState({sessions:[f.session(id,'claude',archiveId,'key-'+id)]});
 const term=new Terminal({cols:100,rows:40,scrollback:1000,allowProposedApi:true});screen.watchAgentScreen(id,term);
 let state='idle',at=Date.now()-60000;const tell=()=>observeAgentTurns([{id,archiveId,state:'agent',cliId:'claude',turn:{state,at,conversation:'conv-'+id}}]);
 const timer=setInterval(tell,500);tell();
 const seen=f.seen={bars:[],clock:false,said:0,order:''};const look=setInterval(()=>{const tile=document.getElementById('tile-'+id);const bar=tile?.querySelector('.chat-working-row b')?.textContent??'';
  if(seen.bars.at(-1)!==bar)seen.bars.push(bar);if(tile?.querySelector('.chat-working-row__time'))seen.clock=true;seen.said=Math.max(seen.said,f.count(id,'Ping is a network utility'));
  const text=f.text(id);if(text.includes('Ping is a network utility')&&text.includes('ping -n 5 127.0.0.1')&&tile.querySelector('.chat-working-row'))seen.order=text.indexOf('Ping is a network utility')<text.lastIndexOf('ping -n 5 127.0.0.1')?'said first':'command first';},80);
 return{turn:next=>{state=next;at=Date.now();tell();},play:async(chunks,speed)=>{let was=chunks[0][0];for(const [time,data] of chunks){const pause=(time-was)*1000/speed;if(pause>4)await new Promise(r=>setTimeout(r,pause));was=time;await new Promise(r=>term.write(data,r));}},end:()=>{clearInterval(timer);clearInterval(look);screen.unwatchAgentScreen(id,term);term.dispose();}};
};
f.session=(id,cliId,archiveId,historyKey)=>({id,type:'agent',name:'Agent '+id,cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true,cliId,archiveId,historyKey});
f.mount=(id,session,visible=true)=>{let host=document.getElementById('tile-'+id);
 if(!host){host=document.createElement('div');host.id='tile-'+id;host.style.cssText='height:360px;position:relative;display:flex';document.getElementById('root').append(host);f.roots[id]=createRoot(host);}
 f.roots[id].render(React.createElement(React.StrictMode,null,React.createElement(TileChat,{session,visible,asking:false,
  onSend:async text=>{f.sends.push({id,text});if(f.heldSend){await f.heldSend;}},onInterrupt:()=>{f.interrupts=(f.interrupts||0)+1;},onShowTerminal:()=>{}})));return true;};
f.unmount=id=>{f.roots[id]?.unmount();delete f.roots[id];document.getElementById('tile-'+id)?.remove();return true;};
f.text=id=>document.getElementById('tile-'+id)?.textContent??'';
f.count=(id,text)=>f.text(id).split(text).length-1;
f.reads=()=>f.calls.filter(c=>c.op==='read').map(c=>c.input.id);
f.ready=true;
</script></body></html>`;
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const repo = path.resolve(__dirname, '..');
const baseline = process.argv.includes('--baseline');
const originalTileChat = baseline ? execFileSync('git', ['show', 'HEAD:src/renderer/components/terminal/TileChat.tsx'], { cwd: repo, encoding: 'utf8' }) : null;
const artifactArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-tile-chat-'));
const port = 5211;
const candidates = process.platform === 'win32' ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')] : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable; this check never installs a browser.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
fs.mkdirSync(artifact, { recursive: true });
const results = { at: new Date().toISOString(), scope: 'Real TileChat in isolated Chromium. Native history, CLI hooks and the parent send are mocked; no native application, PTY or provider runs.', baseline, checks: [], failures: [], errors: [], cleanup: {} };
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
async function settle(expression, ms = 2500) {
  for (let waited = 0; waited < ms; waited += 50) { if (await client.evaluate(expression)) return true; await delay(50); }
  return false;
}
async function check(name, expression) {
  const value = await client.evaluate(expression);
  if (value === true) { results.checks.push(name); console.log('PASS ' + name); return; }
  results.failures.push({ name, value });
  console.log('FAIL ' + name + ' [' + JSON.stringify(value) + ']');
}
/** A picture of what the check looks at, kept when the check was given a folder. */
async function picture(name, tile = 'tile-s1') {
  if (!artifactArg) return;
  const box = await client.evaluate(`(()=>{const e=document.getElementById('${tile}');e.style.height='560px';e.scrollIntoView();const r=e.getBoundingClientRect();return{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height};})()`);
  await delay(250);
  const shot = await client.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 1.5 } });
  fs.writeFileSync(path.join(artifact, name), Buffer.from(shot.data, 'base64'));
}
const hook = (agentId, event) => client.evaluate('__fixture.hook(' + JSON.stringify(agentId) + ',' + JSON.stringify(event) + ')');
const shows = (tile, text) => `__fixture.text(${JSON.stringify(tile)}).includes(${JSON.stringify(text)})`;
const never = (tile, ...texts) => texts.map(text => `!__fixture.text(${JSON.stringify(tile)}).includes(${JSON.stringify(text)})`).join('&&');
const unread = (...ids) => ids.map(id => `!__fixture.reads().includes(${JSON.stringify(id)})`).join('&&');

async function main() {
  const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
  server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'lucide-react', '@xterm/xterm'] }, plugins: [{ name: 'tile-chat-fixture', enforce: 'pre', transform(_code, id) {
    if (originalTileChat && id.split('?')[0].replaceAll('\\', '/').endsWith('/src/renderer/components/terminal/TileChat.tsx')) return { code: originalTileChat, map: null };
  }, configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/__tile-chat.html') return next();
      try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, fixtureHtml)); } catch (error) { next(error); }
    });
  } }] });
  await server.listen();
  const profile = path.join(artifact, 'chrome-profile-' + Date.now());
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=1000,1400', 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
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
  await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__tile-chat.html' });
  assert.ok(await settle('window.__fixture?.ready===true', 30000), 'Fixture did not load: ' + results.errors.join('\n'));
  results.trackerInstalled = await client.evaluate('__fixture.watch()');

  await client.evaluate(`Object.assign(__fixture.bindings,{'arch-t1':{terminal:'t1',provider:'claude',native:'conv-t1'},'arch-t2':{terminal:'t2',provider:'claude',native:'conv-t2'}});
    __fixture.lineage['key-shared']={latest:'arch-t2',provider:'claude',native:'conv-t2'};
    __fixture.mount('t1',__fixture.session('t1','claude','arch-t1','key-shared'))`);
  await settle(`${shows('t1', 'T1_QUESTION')}||${shows('t1', 'T2_QUESTION')}`);
  await check('A tile sharing a saved history key shows its own conversation, never the other tile\'s',
    `${shows('t1', 'T1_QUESTION')}&&${never('t1', 'T2_QUESTION')}&&${unread('conv-t2')}`);

  await client.evaluate(`__fixture.bindings['arch-t3-run2']={terminal:'t3',provider:'codex'};
    __fixture.lineage['key-t3']={latest:'arch-t3-run2',provider:'codex',native:'conv-t3-run1'};
    __fixture.mount('t3',__fixture.session('t3','codex','arch-t3-run2','key-t3'))`);
  await settle(shows('t3', 'RUN1_QUESTION'), 800);
  await check('Before a new run reports its conversation, the chat never shows an earlier run\'s',
    `${never('t3', 'RUN1_QUESTION')}&&${unread('conv-t3-run1')}`);
  await hook('t3.g2', { hook_event_name: 'Stop', session_id: 'conv-t3-run2', cli: 'codex', agent: 'codex', spale_archive_id: 'arch-t3-run2' });
  await settle(shows('t3', 'RUN2_QUESTION'));
  await check('The run\'s first report (a Codex turn end) names the conversation the chat shows',
    `${shows('t3', 'RUN2_QUESTION')}&&${never('t3', 'RUN1_QUESTION')}`);
  await hook('t3.g2', { hook_event_name: 'Stop', session_id: 'conv-t3-thread2', cli: 'codex', agent: 'codex', spale_archive_id: 'arch-t3-run2' });
  await settle(shows('t3', 'RUN2_NEW_THREAD'));
  await check('A CLI that reports only turn ends is followed into its new thread',
    `${shows('t3', 'RUN2_NEW_THREAD')}&&${never('t3', 'RUN2_QUESTION', 'RUN1_QUESTION')}`);

  await client.evaluate(`__fixture.bindings['arch-t4']={terminal:'t4',provider:'claude',native:'conv-t4-first'};
    __fixture.lineage['key-t4']={latest:'arch-t4',provider:'claude'};true`);
  await hook('t4.g1', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-t4-first', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t4' });
  await hook('t4.g1', { hook_event_name: 'SessionEnd', reason: 'clear', session_id: 'conv-t4-first', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t4' });
  await hook('t4.g1', { hook_event_name: 'SessionStart', source: 'clear', session_id: 'conv-t4-cleared', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t4' });
  await client.evaluate(`__fixture.mount('t4',__fixture.session('t4','claude','arch-t4','key-t4'))`);
  await settle(`${shows('t4', 'T4_AFTER_CLEAR')}||${shows('t4', 'T4_BEFORE_CLEAR')}`);
  await check('A conversation the CLI started before the chat face existed (/clear) is the one shown',
    `${shows('t4', 'T4_AFTER_CLEAR')}&&${never('t4', 'T4_BEFORE_CLEAR')}&&${unread('conv-t4-first')}`);

  await hook('t2.g1', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-t2', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t2' });
  await hook('t1.g1', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-nested', cli: 'codex', agent: 'codex', spale_archive_id: 'arch-t1' });
  await hook('t1.g1', { hook_event_name: 'UserPromptSubmit', session_id: 'claude:t1.g1', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t1' });
  await hook('t1.g1', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-nested', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t1-earlier' });
  await hook('t1.g1', { hook_event_name: 'UserPromptSubmit', session_id: 'conv-nested', parent_session_id: 'conv-t1', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t1' });
  await delay(900);
  await check('Another tile, another CLI inside the tile, a placeholder ID, an earlier run and a subagent never move the chat',
    `${shows('t1', 'T1_QUESTION')}&&${never('t1', 'NESTED_RUN', 'T2_QUESTION')}&&${unread('conv-nested', 'claude:t1.g1')}`);

  await client.evaluate(`__fixture.bindings['arch-t6']={terminal:'t6',provider:'claude',native:'conv-t6'};
    __fixture.lineage['key-t6']={latest:'arch-t6',provider:'claude',native:'conv-t6'};
    __fixture.mount('t6',__fixture.session('t6','claude','arch-t6','key-t6'))`);
  await settle(shows('t6', 'T6_QUESTION'));
  await client.evaluate(`__fixture.holdRead('conv-t6')`);
  await hook('t6.g1', { hook_event_name: 'Stop', session_id: 'conv-t6', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t6' });
  await settle(`__fixture.holds['conv-t6'].used===true`, 1500);
  await hook('t6.g1', { hook_event_name: 'SessionStart', source: 'clear', session_id: 'conv-t6-cleared', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t6' });
  await delay(300);
  await client.evaluate(`__fixture.release('conv-t6')`);
  await settle(shows('t6', 'T6_AFTER_CLEAR'));
  await delay(600);
  await check('After /clear the chat shows only the new conversation, even with an old read in flight',
    `${shows('t6', 'T6_AFTER_CLEAR')}&&${never('t6', 'T6_QUESTION', 'T6_ANSWER')}`);

  await client.evaluate(`__fixture.mount('t6',__fixture.session('t6','claude','arch-t6','key-t6'),false)`);
  await delay(200);
  await client.evaluate(`__fixture.mount('t6',__fixture.session('t6','claude','arch-t6','key-t6'),true)`);
  await delay(500);
  await check('Switching faces back and forth keeps the same conversation',
    `${shows('t6', 'T6_AFTER_CLEAR')}&&${never('t6', 'T6_QUESTION')}`);
  await client.evaluate(`__fixture.unmount('t6');__fixture.readsBeforeRemount=__fixture.reads().length;__fixture.mount('t6',__fixture.session('t6','claude','arch-t6','key-t6'))`);
  await settle(`${shows('t6', 'T6_AFTER_CLEAR')}||${shows('t6', 'T6_QUESTION')}`);
  await check('A chat face mounted again reads only the conversation the CLI is running',
    `${shows('t6', 'T6_AFTER_CLEAR')}&&${never('t6', 'T6_QUESTION')}&&(r=>r.includes('conv-t6-cleared')&&r.every(id=>id==='conv-t6-cleared'))(__fixture.reads().slice(__fixture.readsBeforeRemount).filter(id=>id.startsWith('conv-t6')))`);

  await client.evaluate(`__fixture.bindings['arch-t5']={terminal:'t5',provider:'claude',native:'conv-t5-intent'};
    __fixture.mount('t5',__fixture.session('t5','claude','arch-t5','key-t5'))`);
  await settle(shows('t5', 'T5_INTENT'));
  await check('Before the CLI reports, its own run\'s bound conversation is shown', shows('t5', 'T5_INTENT'));
  await hook('t5.g1', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-t5-actual', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t5' });
  await hook('t5.g1', { hook_event_name: 'Stop', session_id: 'conv-t5-intent', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t5' });
  await settle(shows('t5', 'T5_ACTUAL'));
  await delay(400);
  await check('The CLI\'s own report replaces the bound conversation, and a stray turn end does not undo it',
    `${shows('t5', 'T5_ACTUAL')}&&${never('t5', 'T5_INTENT')}`);

  await client.evaluate(`__fixture.bindings['arch-t7']={terminal:'t7',provider:'codex'};
    __fixture.mount('t7',__fixture.session('t7','codex','arch-t7','key-t7'))`);
  await delay(200);
  await hook('t7.g1', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-t7', cli: 'codex', agent: 'codex', spale_archive_id: 'arch-t7' });
  await delay(400);
  await client.evaluate(`__fixture.conversations['conv-t7']=[];true`);
  await delay(500);
  await client.evaluate(`__fixture.conversations['conv-t7']=[{id:'t7-u',role:'user',text:'T7_FIRST_PROMPT'},{id:'t7-a',role:'assistant',text:'T7_FIRST_ANSWER'}];__fixture.t7At=Date.now();true`);
  const t7Shown = await settle(shows('t7', 'T7_FIRST_ANSWER'), 2500);
  results.firstSyncMs = await client.evaluate('Date.now()-__fixture.t7At');
  await check('A conversation the CLI writes after it starts appears without waiting for another report',
    `${t7Shown}&&${shows('t7', 'T7_FIRST_PROMPT')}&&${shows('t7', 'T7_FIRST_ANSWER')}`);
  await client.evaluate(`__fixture.t7Reads=__fixture.reads().filter(id=>id==='conv-t7').length;true`);
  await delay(3000);
  await check('Once synced, the first-sync checks stop (no steady polling of an idle chat)',
    `__fixture.reads().filter(id=>id==='conv-t7').length===__fixture.t7Reads`);

  await client.evaluate(`__fixture.bindings['arch-t8']={terminal:'t8',provider:'claude'};
    __fixture.conversations['conv-t8']=[{id:'t8-u',role:'user',text:'T8_LAUNCH_TASK'}];true`);
  await hook('t8.g1', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'conv-t8', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t8' });
  await hook('t8.g1', { hook_event_name: 'UserPromptSubmit', session_id: 'conv-t8', prompt: 'T8_LAUNCH_TASK', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t8' });
  await client.evaluate(`__fixture.mount('t8',__fixture.session('t8','claude','arch-t8','key-t8'))`);
  await settle(shows('t8', 'T8_LAUNCH_TASK'));
  await client.evaluate(`__fixture.conversations['conv-t8'].push({id:'t8-a',role:'assistant',text:'T8_PROGRESS'});true`);
  await check('A turn that began before the chat face opened is followed while it runs',
    String(await settle(shows('t8', 'T8_PROGRESS'), 3500)));
  await hook('t8.g1', { hook_event_name: 'Stop', session_id: 'conv-t8', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t8' });
  await delay(3200);
  await client.evaluate(`__fixture.t8Reads=__fixture.reads().filter(id=>id==='conv-t8').length;true`);
  await delay(2600);
  await check('After the turn end it is read only now and then',
    `__fixture.reads().filter(id=>id==='conv-t8').length<=__fixture.t8Reads+1`);

  const recording = fs.readFileSync(path.join(__dirname, 'fixtures/agent-screen/claude-2.1.355.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  await client.evaluate(`__fixture.bindings['arch-t20']={terminal:'t20',provider:'claude'};
    __fixture.conversations['conv-t20']=[{id:'t20-u',role:'user',text:'T20_QUESTION'}];
    __fixture.mount('t20',__fixture.session('t20','claude','arch-t20','key-t20'));true`);
  await client.evaluate(`(async()=>{__fixture.t20=await __fixture.live('t20','arch-t20');return true;})()`);
  await check('With no hooks at all, the running process names the conversation', String(await settle(shows('t20', 'T20_QUESTION'), 3000)));
  await check('...and an idle agent has no work bar', `!document.querySelector('#tile-t20 .chat-working-row')`);
  await client.evaluate(`__fixture.t20.turn('working');__fixture.t20Play=__fixture.t20.play(${JSON.stringify(recording.filter(([time]) => time < 14.6))},2);true`);
  await check('...its work bar is there as soon as its process says it works', String(await settle(`!!document.querySelector('#tile-t20 .chat-working-row')`, 1500)));
  await settle(`__fixture.seen.said===1`, 9000);
  await client.evaluate(`__fixture.conversations['conv-t20'].push({id:'t20-start',role:'tool',text:'Tool: Bash\\n{"command":"ping -n 5 127.0.0.1"}',callId:'c20',started:true});true`);
  await client.evaluate('__fixture.t20Play.then(()=>true)');
  await picture('live-work.png', 'tile-t20');
  const live = await client.evaluate('__fixture.seen');
  results.live = live;
  await check('...it says Thinking, then names the tool, with the clock', String(live.bars.some(text => text.startsWith('Thinking')) && live.bars.some(text => /ping/i.test(text)) && live.clock));
  await check('...what it says is there before its file has it, once, above the tool it then calls', String(live.said === 1 && live.order === 'said first'));
  await client.evaluate(`__fixture.conversations['conv-t20'].push({id:'t20-a',role:'assistant',text:'Ping is a network utility that sends ICMP Echo Request packets to a host and waits for Echo Reply packets to check whether it is reachable. It also reports round-trip times and packet loss, which helps you diagnose connectivity and latency problems.'},{id:'t20-c',role:'tool',text:'Tool: Bash\\n{"command":"ping -n 5 127.0.0.1"}',callId:'c20'},{id:'t20-r',role:'tool',text:'T20_OUTPUT',callId:'c20'},{id:'t20-e',role:'assistant',text:'T20_DONE'});__fixture.t20.play(${JSON.stringify(recording.filter(([time]) => time >= 14.6))},2).then(()=>{__fixture.t20.turn('idle');});true`);
  await settle(`${shows('t20', 'T20_DONE')}&&!document.querySelector('#tile-t20 .chat-working-row')`, 6000);
  await check('...and once it is done the bar is gone, nothing is there twice and the call is one row',
    `${shows('t20', 'T20_DONE')}&&!document.querySelector('#tile-t20 .chat-working-row')&&__fixture.count('t20','Ping is a network utility')===1&&__fixture.count('t20','ping -n 5 127.0.0.1')===1`);
  await client.evaluate(`__fixture.t20.end();__fixture.unmount('t20');true`);

  await client.evaluate(`__fixture.bindings['arch-t9']={terminal:'t9',provider:'codex',native:'conv-t9'};
    __fixture.conversations['conv-t9']=[
      {id:'t9-p',role:'system',text:'<permissions instructions>\\nApproved command prefixes\\n- ["node", "scripts/x.ts"]\\n- ["git", "status", "--short"]\\n</permissions instructions>'},
      {id:'t9-e',role:'user',text:'# AGENTS.md instructions for D:\\\\fixture\\n\\n<INSTRUCTIONS>\\nRules\\n</INSTRUCTIONS>\\n<environment_context>\\n  <current_date>2026-11-01</current_date>\\n  <timezone>Europe/Belgrade</timezone>\\n</environment_context>'},
      {id:'t9-u',role:'user',text:'T9_FIX_THE_CHECK'},
      {id:'t9-a',role:'assistant',text:'T9_LOOKING'},
      {id:'t9-c',role:'tool',text:'Tool: exec_command\\n{"cmd":"git status --short","workdir":"D:\\\\\\\\fixture"}',callId:'call_9'},
      {id:'t9-o',role:'tool',text:'T9_OUTPUT_BODY',callId:'call_9'},
      {id:'t9-m',role:'user',text:'Why does <environment_context> show up?'},
    ];
    __fixture.mount('t9',__fixture.session('t9','codex','arch-t9','key-t9'))`);
  await settle(shows('t9', 'T9_FIX_THE_CHECK'));
  await check('Injected context and permission rules are not shown; the person\'s words are',
    `${shows('t9', 'T9_FIX_THE_CHECK')}&&${shows('t9', 'Why does <environment_context> show up?')}&&${never('t9', 'current_date', 'Approved command prefixes', '["git"', 'AGENTS.md', 'Europe/Belgrade')}`);
  await check('A tool call is one compact row with its output folded',
    `${shows('t9', 'git status --short')}&&${never('t9', 'T9_OUTPUT_BODY', 'workdir')}&&document.querySelectorAll('#tile-t9 .chat-work-entry').length===1`);
  await client.evaluate(`document.querySelector('#tile-t9 .chat-work-entry button').click();true`);
  await check('Opening the row shows the output', String(await settle(shows('t9', 'T9_OUTPUT_BODY'), 1000)));

  // A message of the person's, from the press to the agent's own conversation, and what the agent does meanwhile.
  await client.evaluate(`(async()=>{__fixture.bindings['arch-s1']={terminal:'s1',provider:'claude',native:'conv-s1'};
    __fixture.conversations['conv-s1']=[{id:'s1-u',role:'user',text:'S1_FIRST'},{id:'s1-a',role:'assistant',text:'I look at how the sidebar keeps its list.'},
      {id:'s1-c',role:'tool',text:'Tool: Bash\\n{"command":"cd D:/fixture && rg forgetChat","description":"Find who removes a chat"}',callId:'c1'},{id:'s1-o',role:'tool',text:'S1_OUT',callId:'c1'},
      {id:'s1-r',role:'tool',text:'Tool: Read\\n{"file_path":"src/a.ts"}',callId:'c2'},{id:'s1-ro',role:'tool',text:'x',callId:'c2'},
      {id:'s1-a2',role:'assistant',text:'Found it. Now the tests.'},
      {id:'s1-t',role:'tool',text:'Tool: Bash\\n{"command":"npm test","description":"Run the tests"}',callId:'c3'}];
    const {useAgentScreenStore}=await import('/lib/agent-screen.ts');
    useAgentScreenStore.setState(s=>({byId:{...s.byId,s1:{cli:'claude',at:1,work:{since:Date.now()-75000,tokens:'1.2k'}}}}));
    return __fixture.mount('s1',__fixture.session('s1','claude','arch-s1','key-s1'));})()`);
  await settle(shows('s1', 'Found it'));
  await hook('s1.g1', { hook_event_name: 'UserPromptSubmit', session_id: 'conv-s1', prompt: 'S1_FIRST', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-s1' });
  const bar = `document.querySelector('#tile-s1 .chat-working-row')`;
  await settle(`!!${bar}`);
  await check('Tools used one after another are one line, and a step goes by what the agent called it',
    `document.querySelector('#tile-s1 .chat-work-group__toggle strong').textContent==='Ran 1 command, read 1 file'&&${shows('s1', 'Run the tests')}&&${never('s1', 'cd D:/fixture')}`);
  await check('The bar over the message box says what runs now, since when, and the tokens on the agent\'s own screen',
    `${bar}.querySelector('b').textContent==='Run the tests'&&/^1m 1\\ds$/.test(${bar}.querySelector('time').textContent)&&${bar}.querySelector('.chat-working-row__tokens').textContent==='1.2k tokens'`);
  await client.evaluate(`${bar}.querySelector('button').click();true`);
  await check('Interrupt in it stops the agent', `__fixture.interrupts===1`);
  const state = `(document.querySelector('#tile-s1 .chat-message-state')?.textContent??'')`;
  await check('A message the agent took is read', `${state}==='Read'&&document.querySelectorAll('#tile-s1 .chat-message-state').length===1`);
  await client.evaluate(`__fixture.heldSend=new Promise(r=>__fixture.letSend=r);document.querySelector('#tile-s1 textarea').focus();true`);
  await client.call('Input.insertText', { text: 'S1_SECOND' });
  for (const type of ['keyDown', 'keyUp']) await client.call('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await settle(shows('s1', 'Not sent yet'));
  await check('A message for a working agent waits, says so, and can be sent now or taken back',
    `${state}!==''&&${shows('s1', 'Not sent yet, waits for the agent')}&&[...document.querySelectorAll('#tile-s1 .held-action')].map(b=>b.textContent).join('|')==='Send now|Undo'&&!__fixture.sends.some(s=>s.id==='s1')`);
  await picture('tile-held.png');
  await client.evaluate(`document.querySelector('#tile-s1 .held-action').click();true`);
  await settle(`__fixture.sends.some(s=>s.id==='s1')`);
  await check('On its way it says Sending', String(await settle(`${state}==='Sending…'`, 1500)));
  await client.evaluate(`__fixture.letSend();__fixture.heldSend=null;true`);
  await check('With the agent, but not taken yet, it says so', String(await settle(`${state}==='Sent, not read yet'&&!!${bar}`, 1500)));
  await picture('tile-sent.png');
  await client.evaluate(`__fixture.conversations['conv-s1'].push({id:'s1-o3',role:'tool',text:'ok',callId:'c3'},{id:'s1-u2',role:'user',text:'S1_SECOND'});true`);
  await check('And once it stands in the agent\'s own conversation it is read, and there once',
    String(await settle(`${state}==='Read'&&__fixture.count('s1','S1_SECOND')===1`, 4000)));
  await hook('s1.g1', { hook_event_name: 'Stop', session_id: 'conv-s1', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-s1' });
  await check('The bar goes when the turn is over', String(await settle(`!${bar}`, 2500)));
  await client.evaluate(`__fixture.unmount('s1');true`);

  await client.evaluate(`(async()=>{const {withHandoff}=await import('/components/terminal/tile-handoff-format.ts');
    __fixture.bindings['arch-h1']={terminal:'h1',provider:'codex',native:'conv-h1'};
    __fixture.conversations['conv-h1']=[{id:'h1-u',role:'user',text:withHandoff('H1_NOW',"Claude",[{role:'user',text:'H1_EARLIER_ASK'},{role:'assistant',text:'H1_EARLIER_ANSWER'}])},{id:'h1-a',role:'assistant',text:'H1_ANSWER'}];
    return __fixture.mount('h1',__fixture.session('h1','codex','arch-h1','key-h1'));})()`);
  await settle(shows('h1', 'H1_ANSWER'));
  await check('A CLI that took the conversation over shows what it carried, a divider and the words sent, not the handoff text',
    `${shows('h1', 'H1_EARLIER_ASK')}&&${shows('h1', 'H1_EARLIER_ANSWER')}&&${shows('h1', 'Claude → Codex')}&&__fixture.count('h1','H1_NOW')===1&&${never('h1', 'You take over this conversation', 'End of the earlier conversation', '"role"')}
      &&__fixture.text('h1').indexOf('H1_EARLIER_ANSWER')<__fixture.text('h1').indexOf('Claude → Codex')&&__fixture.text('h1').indexOf('Claude → Codex')<__fixture.text('h1').indexOf('H1_NOW')`);
  await client.evaluate(`(async()=>{const {startTileHandoff}=await import('/components/terminal/tile-handoff.ts');
    startTileHandoff('h2',{from:'Claude · Opus 5.5',to:'Codex · GPT-5.5',earlier:[{id:'1',role:'user',text:'H2_BEFORE'},{id:'2',role:'assistant',text:'H2_REPLY'}]});
    return __fixture.mount('h2',__fixture.session('h2','codex','arch-h2','key-h2'));})()`);
  await settle(shows('h2', 'H2_REPLY'));
  await check('Right after a switch the tile still shows the conversation, under the new agent, before anything is sent',
    `${shows('h2', 'H2_BEFORE')}&&${shows('h2', 'Claude · Opus 5.5 → Codex · GPT-5.5')}&&${never('h2', 'Talk to')}&&!!document.querySelector('#tile-h2 [role="separator"][aria-label^="Agent changed"]')`);

  const reportsFace = tile => `!!document.querySelector('#tile-${tile} [data-tile-chat="reports"]')`;
  await client.evaluate(`__fixture.bindings['arch-oc']={terminal:'oc',provider:'opencode',native:'ses_oc'};
    __fixture.conversations['ses_oc']='This OpenCode history schema is not supported.';
    __fixture.mount('oc',__fixture.session('oc','opencode','arch-oc','key-oc'))`);
  await settle(reportsFace('oc'));
  await check('A CLI whose history the reader turns down is a chat of its own reports: no error, no terminal screen',
    `${reportsFace('oc')}&&${shows('oc', 'does not share its conversation')}&&${never('oc', 'could not be read', 'not supported', 'Terminal screen', 'Loading the conversation')}`);
  await client.evaluate(`__fixture.ocReads=__fixture.reads().filter(id=>id==='ses_oc').length;true`);
  await hook('oc.g1', { hook_event_name: 'UserPromptSubmit', turn_id: 'msg_1', session_id: 'ses_oc', cli: 'opencode', agent: 'opencode', spale_archive_id: 'arch-oc' });
  await hook('oc.g1', { hook_event_name: 'Stop', turn_id: 'msg_1', last_assistant_message: 'OC_FINAL_ANSWER', session_id: 'ses_oc', cli: 'opencode', agent: 'opencode', spale_archive_id: 'arch-oc' });
  await settle(shows('oc', 'OC_FINAL_ANSWER'));
  await check('The message its turn ended with is its answer in the chat', `${shows('oc', 'OC_FINAL_ANSWER')}&&${never('oc', 'does not share its conversation')}`);
  await hook('oc.sub', { hook_event_name: 'Stop', last_assistant_message: 'OC_SUBAGENT_SAID', session_id: 'ses_sub', parent_session_id: 'ses_oc', cli: 'opencode', agent: 'opencode', spale_archive_id: 'arch-oc' });
  await hook('oc.g1', { hook_event_name: 'Stop', last_assistant_message: 'OC_EARLIER_RUN', session_id: 'ses_old', cli: 'opencode', agent: 'opencode', spale_archive_id: 'arch-oc-earlier' });
  await hook('t1.g1', { hook_event_name: 'Stop', last_assistant_message: 'OTHER_TILE_SAID', session_id: 'conv-t1', cli: 'claude', agent: 'claude', spale_archive_id: 'arch-t1' });
  await delay(300);
  await check('A subagent, an earlier run and another tile say nothing in it', never('oc', 'OC_SUBAGENT_SAID', 'OC_EARLIER_RUN', 'OTHER_TILE_SAID'));
  await client.evaluate(`document.querySelector('#tile-oc textarea').focus();true`);
  await client.call('Input.insertText', { text: 'OC_SENT_FROM_CHAT' });
  await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await settle(`__fixture.sends.some(s=>s.id==='oc')&&${shows('oc', 'OC_SENT_FROM_CHAT')}`);
  await check('What is sent from the chat goes to the same terminal and stands in the chat at once',
    `__fixture.sends.filter(s=>s.id==='oc').map(s=>s.text).join('|')==='OC_SENT_FROM_CHAT'&&__fixture.count('oc','OC_SENT_FROM_CHAT')===1&&document.querySelector('#tile-oc textarea').value===''`);
  await hook('oc.g1', { hook_event_name: 'UserPromptSubmit', turn_id: 'msg_2', session_id: 'ses_oc', cli: 'opencode', agent: 'opencode', spale_archive_id: 'arch-oc' });
  await check('Its turn is running once its CLI says so (Stop is offered)', String(await settle(`!!document.querySelector('#tile-oc button[aria-label*="Stop"], #tile-oc button[title*="Stop"]')`, 1500)));
  await hook('oc.g1', { hook_event_name: 'Stop', turn_id: 'msg_2', last_assistant_message: 'OC_SECOND_ANSWER', session_id: 'ses_oc', cli: 'opencode', agent: 'opencode', spale_archive_id: 'arch-oc' });
  await settle(shows('oc', 'OC_SECOND_ANSWER'));
  await check('The conversation reads in order: its answer, what was sent, its next answer',
    `(()=>{const t=__fixture.text('oc');const a=t.indexOf('OC_FINAL_ANSWER'),b=t.indexOf('OC_SENT_FROM_CHAT'),c=t.indexOf('OC_SECOND_ANSWER');return a>=0&&a<b&&b<c&&__fixture.count('oc','OC_SENT_FROM_CHAT')===1;})()`);
  await check('A reader that said no is not asked again', `__fixture.reads().filter(id=>id==='ses_oc').length===__fixture.ocReads`);
  await client.evaluate(`__fixture.unmount('oc');__fixture.mount('oc',__fixture.session('oc','opencode','arch-oc','key-oc'))`);
  await settle(shows('oc', 'OC_SECOND_ANSWER'));
  await check('Mounted again it shows the same chat, and starts as one without a failed read first',
    `${reportsFace('oc')}&&${shows('oc', 'OC_FINAL_ANSWER')}&&${shows('oc', 'OC_SENT_FROM_CHAT')}&&${shows('oc', 'OC_SECOND_ANSWER')}&&__fixture.reads().filter(id=>id==='ses_oc').length===__fixture.ocReads`);
  await client.evaluate(`__fixture.bindings['arch-gm']={terminal:'gm',provider:'gemini',native:'conv-gm'};
    __fixture.mount('gm',__fixture.session('gm','gemini','arch-gm','key-gm'))`);
  await settle(reportsFace('gm'));
  await hook('gm.g1', { hook_event_name: 'UserPromptSubmit', prompt: 'GM_TYPED_IN_TERMINAL', session_id: 'conv-gm', cli: 'gemini', agent: 'gemini', spale_archive_id: 'arch-gm' });
  await hook('gm.g1', { hook_event_name: 'Stop', last_assistant_message: 'GM_ANSWER', session_id: 'conv-gm', cli: 'gemini', agent: 'gemini', spale_archive_id: 'arch-gm' });
  await settle(shows('gm', 'GM_ANSWER'));
  await check('A CLI with no reader is never read, and shows the prompts and answers it reports',
    `${reportsFace('gm')}&&${shows('gm', 'GM_TYPED_IN_TERMINAL')}&&${shows('gm', 'GM_ANSWER')}&&${unread('conv-gm')}&&${never('gm', 'Terminal screen', 'OC_FINAL_ANSWER')}`);
  await client.evaluate(`document.querySelector('#tile-gm textarea').focus();true`);
  await client.call('Input.insertText', { text: 'GM_SENT_FROM_CHAT' });
  await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await settle(shows('gm', 'GM_SENT_FROM_CHAT'));
  await hook('gm.g1', { hook_event_name: 'UserPromptSubmit', prompt: 'GM_SENT_FROM_CHAT', session_id: 'conv-gm', cli: 'gemini', agent: 'gemini', spale_archive_id: 'arch-gm' });
  await delay(300);
  await check('A send its CLI reports back is one message, not two', `__fixture.count('gm','GM_SENT_FROM_CHAT')===1&&__fixture.sends.some(s=>s.id==='gm'&&s.text==='GM_SENT_FROM_CHAT')`);

  await check('No chat face re-resolves saved history or starts, resumes or restores anything',
    `!__fixture.calls.some(c=>c.op==='continuation')&&!__fixture.unexpected.some(name=>/create|start|resume|spawn|launch|restore|continu|recover|write|send/i.test(name))`);
  results.unexpected = await client.evaluate('__fixture.unexpected');
  results.reads = await client.evaluate('__fixture.reads()');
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
