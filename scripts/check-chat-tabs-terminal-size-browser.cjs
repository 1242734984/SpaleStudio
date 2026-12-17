// "All in chat" and back, with the real dock, the real chat tabs and real terminals: an agent's terminal that
// stands unseen behind its chat keeps the size of its tile, so its process is never resized on the way into the
// tabs or on the way back, and the tiles return without every agent drawing its screen again.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');
const artifact = fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-chat-tabs-size-'));
const port = 5233;
const candidates = process.platform === 'win32'
  ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')]
  : ['/usr/bin/google-chrome', '/usr/bin/chromium'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// The effect of App.tsx that keeps the dock's grid in step with the sessions, run here as React runs it there.
const appSource = fs.readFileSync(path.join(repo, 'src/renderer/App.tsx'), 'utf8');
const ast = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let effect;
(function walk(node) { if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('const detachedIds')) effect = node.arguments[0]; ts.forEachChild(node, walk); })(ast);
assert(effect, 'the dock sync effect was not found in App.tsx');
const effectCode = ts.transpileModule('(' + effect.getText(ast) + ')()', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const fixtureHtml = String.raw`<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><title>Chat tabs and the size of a terminal</title>
<style>html,body,#root{height:100%;margin:0}#root{background:var(--bg-void,#050505)}</style></head>
<body><main id="root"></main><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';
import 'flexlayout-react/style/dark.css';import '@xterm/xterm/css/xterm.css';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/motion.css';import '/styles/global.css';import '/styles/components.css';import '/styles/terminal.css';import '/styles/workspace.css';import '/styles/dock.css';import '/styles/primitives.css';
const f=window.__fixture={sizes:[],data:new Set()};
// The shell: it keeps every size a terminal's process is given, and answers nothing else.
const known={onTerminalData:cb=>{f.data.add(cb);return()=>f.data.delete(cb);},
 terminalResize:(id,cols,rows)=>{f.sizes.push([id,cols+'x'+rows]);return Promise.resolve(true);},
 terminalStart:async(id,cols,rows)=>{f.sizes.push([id,cols+'x'+rows]);return true;},
 terminalList:async()=>[],terminalArchiveStatus:async()=>({error:null}),agentBusList:async()=>[],saveSettings:async value=>value};
window.spalestudio=new Proxy({},{get(_,key){if(typeof key!=='string'||key==='then'||key==='toJSON')return undefined;if(known[key])return known[key];return()=>key.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {useTerminalStore,terminalInstances}=await import('/stores/terminal-store.ts');f.store=useTerminalStore;
f.lib=await import('/lib/chat-deck.ts');
const {useDockStore}=await import('/stores/dock-store.ts');
f.space=await import('/stores/space-launch-store.ts');
const sync=new Function('sessions','activeId','detachedPanels','prevSessionIdsRef','useDockStore','syncChatDeckBlock','useSpaceLaunchStore','withWaitingTiles','waitingTileTakenBy','return '+${JSON.stringify(effectCode)});
const previous={current:[]};const e=React.createElement;
const agent=(id,name,cliId)=>({id,type:'agent',name,cliId,cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true,archiveId:'arch-'+id});
useTerminalStore.setState({sessions:[agent('a','Coordinator','claude'),agent('b','Builder','claude'),agent('c','Reviewer','codex'),agent('d','Scout','opencode'),
 {id:'s',type:'terminal',name:'Shell',cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true}],activeId:'a'});
const {DockLayout}=await import('/components/dock/DockLayout.tsx');
function Sync(){const sessions=useTerminalStore(s=>s.sessions),activeId=useTerminalStore(s=>s.activeId);React.useEffect(()=>{sync(sessions,activeId,{},previous,useDockStore,f.lib.syncChatDeckBlock,f.space.useSpaceLaunchStore,f.space.withWaitingTiles,f.space.waitingTileTakenBy);},[sessions,activeId]);return null;}
createRoot(document.getElementById('root')).render(e(React.Fragment,null,e(Sync),e('div',{className:'app-content',style:{position:'relative',width:'100%',height:'100%'}},e(DockLayout,{onRequestNewTerminal:()=>{}}))));
const panels=id=>[...document.querySelectorAll('.terminal-panel[data-session-id="'+id+'"]')];
/** Where a session's terminal stands now: among the chat tabs or in the grid, and how big its box is there. */
f.where=id=>{const p=panels(id);if(p.length!==1)return null;const r=p[0].getBoundingClientRect();return{tabs:!!p[0].closest('[data-chat-deck]'),width:Math.round(r.width),height:Math.round(r.height)};};
/** The size the terminal on screen has, as columns by rows. */
f.screen=id=>{const t=terminalInstances.get(id);return t?t.cols+'x'+t.rows:null;};
/** Every different size a session's process was given since a mark, in order. */
f.given=(id,from=0)=>[...new Set(f.sizes.slice(from).filter(row=>row[0]===id).map(row=>row[1]))];
f.mark=()=>f.sizes.length;
f.settled=(tabs)=>['a','b','c','d'].every(id=>{const w=f.where(id);return w&&w.tabs===tabs&&w.width>0&&!!f.screen(id);})&&!document.documentElement.hasAttribute('data-stage-motion');
f.cells=size=>size.split('x').map(Number);
f.ready=true;
</script></body></html>`;

const results = { checks: [], errors: [] };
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
async function until(expression, label) { for (let n = 0; n < 200; n++) { if (await client.evaluate(expression) === true) return; await delay(50); } throw Error('Timeout: ' + label + ' [' + JSON.stringify(await client.evaluate(expression)) + ']'); }
async function check(name, expression) { const value = await client.evaluate(expression); assert.equal(value, true, name + ' [' + JSON.stringify(value) + ']'); results.checks.push(name); console.log('PASS ' + name); }
/** Lets the terminals finish what a move started: their fits run on frames and short timers after it. */
const settle = async (tabs, label) => { await until('__fixture.settled(' + tabs + ')', label); await delay(700); };

async function main() {
  const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
  server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn',
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'zustand', 'flexlayout-react', '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-search', '@xterm/addon-web-links', '@xterm/addon-serialize', '@xterm/addon-webgl'] },
    plugins: [{ name: 'chat-tabs-size-fixture', configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== '/__chat-tabs-size.html') return next();
        try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, fixtureHtml)); } catch (error) { next(error); }
      });
    } }] });
  await server.listen();
  const profile = path.join(artifact, 'profile');
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--enable-unsafe-swiftshader', '--window-size=1600,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target, cdp;
  for (let n = 0; n < 80 && !target; n++) {
    try { cdp = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); target = (await (await fetch('http://127.0.0.1:' + cdp + '/json/list')).json()).find(t => t.type === 'page'); } catch { }
    if (!target) await delay(100);
  }
  assert.ok(target, 'browser target');
  client = await connect(target);
  await client.call('Runtime.enable');
  await client.call('Page.enable');
  await client.call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__chat-tabs-size.html' });
  await until('window.__fixture?.ready===true', 'the page');
  await settle(false, 'a grid of five terminals');
  await client.evaluate('(()=>{const f=__fixture;f.tile={};for(const id of ["a","b","c","d","s"])f.tile[id]=f.screen(id);return true})()');
  await check('in the grid every terminal is fitted to its tile and its process is given that size',
    '(()=>{const f=__fixture;const r=["a","b","c","d","s"].map(id=>[id,f.tile[id],f.given(id).join()]);return r.every(x=>x[1]&&x[1]===x[2])||r})()');

  await client.evaluate('__fixture.at=__fixture.mark(),__fixture.lib.showAllAsChatTabs("b"),true');
  await settle(true, 'the four agents among the chat tabs');
  await check('All in chat puts every agent behind its chat in the tabs, in a box bigger than its tile',
    '(()=>{const f=__fixture;const r=["a","b","c","d"].map(id=>[id,f.where(id),f.store.getState().sessions.find(s=>s.id===id).guiMode]);return r.every(x=>x[1].tabs&&x[2]===true&&x[1].height>500)||r})()');
  await check('a terminal standing behind its chat keeps the size of its tile: its process is given no other size',
    '(()=>{const f=__fixture;const r=["a","b","c","d"].map(id=>[id,f.tile[id],f.screen(id),f.given(id,f.at).join()]);return r.every(x=>x[2]===x[1]&&(x[3]===""||x[3]===x[1]))||r})()');
  await check('a terminal that is still seen follows its tile: the shell beside the tabs grew with it',
    '(()=>{const f=__fixture;const now=f.screen("s");return (now!==f.tile.s&&f.given("s",f.at).at(-1)===now)||[f.tile.s,now,f.given("s",f.at)]})()');

  await client.evaluate('__fixture.lib.backToGrid(),true');
  await settle(false, 'the agents back in the grid');
  await check('Back to grid returns every agent to a tile of the size it had, and over the whole way no process was resized',
    '(()=>{const f=__fixture;const r=["a","b","c","d"].map(id=>[id,f.tile[id],f.screen(id),f.given(id,f.at).join()]);return r.every(x=>x[2]===x[1]&&(x[3]===""||x[3]===x[1]))||r})()');
  await check('the shell is back at the size of its own tile', '(()=>{const f=__fixture;return f.screen("s")===f.tile.s||[f.tile.s,f.screen("s")]})()');

  await client.evaluate('__fixture.lib.showAllAsChatTabs("b"),true');
  await settle(true, 'the agents among the chat tabs again');
  await client.evaluate('__fixture.at=__fixture.mark(),__fixture.store.getState().setGuiMode("b",false),true');
  await until('(()=>{const f=__fixture;return f.screen("b")!==f.tile.b})()', 'the tab shown as its terminal fitted to the tabs');
  await delay(500);
  await check('a tab turned to its terminal is fitted to the tabs, and its process with it',
    '(()=>{const f=__fixture;const [cols,rows]=f.cells(f.screen("b")),[c0,r0]=f.cells(f.tile.b);return (rows>r0&&cols>=c0&&f.given("b",f.at).at(-1)===f.screen("b"))||[f.tile.b,f.screen("b"),f.given("b",f.at)]})()');
  await check('the tabs still showing their chat keep the size of their tiles',
    '(()=>{const f=__fixture;const r=["a","c","d"].map(id=>[id,f.tile[id],f.screen(id),f.given(id,f.at).join()]);return r.every(x=>x[2]===x[1]&&(x[3]===""||x[3]===x[1]))||r})()');

  await client.evaluate('__fixture.at=__fixture.mark(),__fixture.lib.backToGrid(),true');
  await settle(false, 'the agents back in the grid once more');
  await check('back in the grid the terminal that was fitted to the tabs is given the size of its tile again, and the others none',
    '(()=>{const f=__fixture;const r=["a","b","c","d"].map(id=>[id,f.tile[id],f.screen(id),f.given(id,f.at).at(-1)??f.tile[id]]);return r.every(x=>x[2]===x[1]&&x[3]===x[1])||r})()');

  assert.deepEqual(results.errors, [], 'page errors');
  console.log(JSON.stringify({ pass: true, checks: results.checks.length }));
}

main().catch(error => {
  console.error('FAIL ' + (error && error.message ? error.message : error));
  if (results.errors.length) console.error('Page errors: ' + JSON.stringify(results.errors, null, 2));
  process.exitCode = 1;
}).finally(async () => {
  try { client?.close(); } catch { }
  try { browser?.kill(); } catch { }
  try { await server?.close(); } catch { }
  try { fs.rmSync(artifact, { recursive: true, force: true }); } catch { }
});
