const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');
const artifactArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-chat-deck-dock-'));
fs.mkdirSync(artifact, { recursive: true });
const port = 5218;
const candidates = process.platform === 'win32'
  ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')]
  : ['/usr/bin/google-chrome', '/usr/bin/chromium'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const appSource = fs.readFileSync(path.join(repo, 'src/renderer/App.tsx'), 'utf8');
const ast = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let effect;
(function walk(node) { if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('const detachedIds')) effect = node.arguments[0]; ts.forEachChild(node, walk); })(ast);
assert(effect, 'the dock sync effect was not found in App.tsx');
const effectCode = ts.transpileModule('(' + effect.getText(ast) + ')()', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const fixtureHtml = String.raw`<!doctype html><html><head><meta charset="utf-8"><title>Chat deck and the dock</title></head><body><script type="module">
const f=window.__fixture={unexpected:[]};
window.spalestudio=new Proxy({},{get(_,key){if(typeof key!=='string'||key==='then'||key==='toJSON')return undefined;return(...args)=>{f.unexpected.push(key);return key.startsWith('on')?()=>{}:Promise.resolve(null);};}});
const {useTerminalStore}=await import('/stores/terminal-store.ts');
const {useDockStore}=await import('/stores/dock-store.ts');
f.store=useTerminalStore;f.dock=useDockStore;f.lib=await import('/lib/chat-deck.ts');const space=await import('/stores/space-launch-store.ts');
f.mod=await import('/stores/dock-store.ts');f.flex=await import('flexlayout-react');
const sync=new Function('sessions','activeId','detachedPanels','prevSessionIdsRef','useDockStore','syncChatDeckBlock','useSpaceLaunchStore','withWaitingTiles','waitingTileTakenBy','return '+${JSON.stringify(effectCode)});
const previous={current:[]};
// As React runs the effect: after every change of the sessions or the active terminal.
let last=null;
f.sync=()=>{const s=useTerminalStore.getState();if(last&&last.sessions===s.sessions&&last.activeId===s.activeId)return;last={sessions:s.sessions,activeId:s.activeId};sync(s.sessions,s.activeId,{},previous,useDockStore,f.lib.syncChatDeckBlock,space.useSpaceLaunchStore,space.withWaitingTiles,space.waitingTileTakenBy);};
useTerminalStore.subscribe(()=>f.sync());
const agent=(id,name)=>({id,type:'agent',name,cliId:'claude',cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true});
f.agent=agent;
f.set=sessions=>{useTerminalStore.setState({sessions,activeId:sessions[0]?.id??null});return true;};
/** The grid as the dock holds it: each block's tabs, in the order flexlayout walks them. */
f.blocks=()=>{const out=[];useDockStore.getState().model.visitNodes(n=>{if(n.getType()!=='tabset')return;const kids=n.getChildren().map(c=>{const cfg=c.getConfig()||{};return cfg.sessionId?'t:'+cfg.sessionId:c.getComponent();});if(kids.length)out.push(kids.join('+'));});return out.join(' | ');};
f.deck=()=>{const n=useDockStore.getState().model.getNodeById('dock_chat_deck');return n?{component:n.getComponent(),placement:(n.getConfig()||{}).placement,tabset:n.getParent().getId()}:null;};
f.set([agent('a','Coordinator'),agent('b','Builder'),agent('c','Reviewer'),agent('d','Scout'),{id:'s',type:'terminal',name:'Shell',cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true}]);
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
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout ' + method)); }, 20000); pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result?.value;
  };
  return { call, evaluate, close: () => ws.close() };
}
async function until(expression, label) { for (let n = 0; n < 160; n++) { if (await client.evaluate(expression) === true) return; await delay(50); } throw Error('Timeout: ' + label + ' [' + JSON.stringify(await client.evaluate(expression).catch(e => String(e))) + '] page errors: ' + JSON.stringify(results.errors)); }
async function check(name, expression) { const value = await client.evaluate(expression); assert.equal(value, true, name + ' [' + JSON.stringify(value) + ']'); results.checks.push(name); console.log('PASS ' + name); }
const run = expression => client.evaluate('(()=>{' + expression + ';return true})()');

async function main() {
  const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
  server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'zustand', 'flexlayout-react'] }, plugins: [{ name: 'chat-deck-dock-fixture', configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url?.split('?')[0] !== '/__chat-deck-dock.html') return next();
      try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, fixtureHtml)); } catch (error) { next(error); }
    });
  } }] });
  await server.listen();
  const profile = path.join(artifact, 'profile-' + Date.now());
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=900,600', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target, cdp;
  for (let n = 0; n < 80 && !target; n++) {
    try { cdp = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); target = (await (await fetch('http://127.0.0.1:' + cdp + '/json/list')).json()).find(t => t.type === 'page'); } catch { }
    if (!target) await delay(100);
  }
  assert.ok(target, 'browser target');
  client = await connect(target);
  await client.call('Runtime.enable');
  await client.call('Page.enable');
  await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__chat-deck-dock.html' });
  await until('window.__fixture?.ready===true', 'the real stores loaded');

  await check('a Space of four agents and a shell is five cells, auto-tiled', '(()=>{const b=__fixture.blocks();return (b==="t:a | t:b | t:c | t:d | t:s"&&__fixture.dock.getState().isAutoGrid())||b})()');

  await run('__fixture.lib.showAllAsChatTabs("b")');
  await check('gathered, the dock holds the tabs\' block first and the shell\'s cell beside it: no cell is left for a tab\'s tile', '(()=>{const b=__fixture.blocks();return b==="chat-deck | t:s"||b})()');
  await check('the block is a grid block of its own at the grid\'s first place, and the grid is still auto-tiled', '(()=>{const d=__fixture.deck();return (d.component==="chat-deck"&&d.placement.mode==="cell"&&d.placement.index===0&&d.tabset==="tabset_panel_dock_chat_deck"&&__fixture.dock.getState().isAutoGrid())||d})()');
  await check('the active terminal is the tab that was asked for', '__fixture.store.getState().activeId==="b"');

  await run('__fixture.lib.pullOutOfChatTabs("c")');
  await check('a tab pulled out has its cell again, beside the block; the others have none', '(()=>{const b=__fixture.blocks();return b==="chat-deck | t:c | t:s"||b})()');

  await run('const all=__fixture.store.getState().sessions.map(s=>({sessionId:s.id,name:s.name,isAgent:s.type==="agent"}));__fixture.dock.getState().arrangeTerminalGrid(all,"c")');
  await check('a re-tile handed every session, as a restore does, still gives a tab\'s tile no cell', '(()=>{const b=__fixture.blocks();return b==="chat-deck | t:c | t:s"||b})()');
  await run('__fixture.dock.getState().addTerminalToGrid({sessionId:"a",name:"Coordinator",isAgent:true},"a")');
  await check('nor does appending one', '(()=>{const b=__fixture.blocks();return b==="chat-deck | t:c | t:s"||b})()');

  await run('__fixture.store.setState(s=>({sessions:s.sessions.filter(x=>x.id!=="s")}))');
  await run('__fixture.lib.addToChatTabs("c")');
  await check('with every session a tab the block is the whole grid, and the dock is not an empty Space', '(()=>{const b=__fixture.blocks(),d=__fixture.dock.getState();return (b==="chat-deck"&&!d.hasTerminalCells()&&d.hasActivePanels())||[b,d.hasTerminalCells(),d.hasActivePanels()]})()');
  await check('the tabs stand in the order they joined', '__fixture.store.getState().sessions.filter(s=>s.chatDeck!==undefined).sort((x,y)=>x.chatDeck-y.chatDeck).map(s=>s.id).join("")==="abdc"');
  await run('__fixture.store.setState(s=>({sessions:[...s.sessions,__fixture.agent("e","Helper")]}))');
  await check('a new agent started beside the tabs gets a cell of its own', '(()=>{const b=__fixture.blocks();return b==="chat-deck | t:e"||b})()');

  await run('const d=__fixture.dock.getState();d.fromJson(JSON.parse(JSON.stringify(d.toJson())))');
  await check('the block and its place survive a save and a restore of the layout', '(()=>{const b=__fixture.blocks(),d=__fixture.deck();return (b==="chat-deck | t:e"&&d&&d.placement.mode==="cell")||[b,d]})()');

  await run('__fixture.lib.backToGrid()');
  await check('Back to grid gives every tab its cell again, and the block leaves after them', '(()=>{const b=__fixture.blocks();return (b.split(" | ").sort().join(",")==="t:a,t:b,t:c,t:d,t:e"&&__fixture.deck()===null&&__fixture.dock.getState().isAutoGrid())||b})()');
  await check('every tile is a terminal again and none has a place among the tabs', '__fixture.store.getState().sessions.every(s=>s.chatDeck===undefined&&!s.guiMode)');

  await run('__fixture.mod.toggleTerminalFullscreen("a")');
  await check('a tile sent to full screen is the block taking the whole workspace: what the right panel steps aside for', '__fixture.mod.terminalFullscreen("a")===true&&__fixture.mod.tileFullscreen(__fixture.dock.getState().model)===true');
  await run('__fixture.mod.toggleTerminalFullscreen("a")');
  await check('and out of it, no tile is', '__fixture.mod.terminalFullscreen("a")===false&&__fixture.mod.tileFullscreen(__fixture.dock.getState().model)===false');

  await run('__fixture.dock.getState().dropTerminal("e","a","right")');
  await until('__fixture.dock.getState().isAutoGrid()===false', 'a hand-arranged grid');
  await run('__fixture.lib.showAllAsChatTabs("a")');
  await check('in a hand-arranged grid, gathering every agent leaves the block as the whole grid', '(()=>{const b=__fixture.blocks();return b==="chat-deck"||b})()');
  await run('const d=__fixture.dock.getState();d.model.doAction(__fixture.flex.Actions.maximizeToggle(d.model.getNodeById("dock_chat_deck").getParent().getId()))');
  await check('a block that is not a tile, taking the dock alone, is not a full-screen tile: the right panel stays beside it', '(()=>{const m=__fixture.dock.getState().model;return !!m.getMaximizedTabset()&&__fixture.mod.tileFullscreen(m)===false})()');
  await run('const d=__fixture.dock.getState();d.model.doAction(__fixture.flex.Actions.maximizeToggle(d.model.getMaximizedTabset().getId()))');
  await run('__fixture.lib.pullOutOfChatTabs("d")');
  await check('and one pulled out stands beside it', '(()=>{const b=__fixture.blocks().split(" | ").sort().join(",");return b==="chat-deck,t:d"||b})()');
  await run('__fixture.lib.backToGrid()');
  await check('and back, every agent has a cell and the block is gone', '(()=>{const b=__fixture.blocks();return (b.split(" | ").sort().join(",")==="t:a,t:b,t:c,t:d,t:e"&&__fixture.deck()===null)||b})()');

  await run('__fixture.lib.showAllAsChatTabs("a")');
  await run('__fixture.store.setState(s=>({sessions:s.sessions.filter(x=>x.id==="e")}))');
  await check('agents closed while they stand among the tabs leave the block to the ones that remain', '(()=>{const b=__fixture.blocks();return (b==="chat-deck"&&__fixture.store.getState().sessions.map(s=>s.id).join("")==="e")||b})()');
  await run('__fixture.store.setState({sessions:[]})');
  await check('a Space with no sessions holds no block', '__fixture.deck()===null&&!__fixture.dock.getState().hasActivePanels()');
  await check('none of it reached the shell for anything but listening', '__fixture.unexpected.every(k=>k.startsWith("on"))||__fixture.unexpected');

  const rightPanel = fs.readFileSync(path.join(repo, 'src/renderer/components/right-panel/RightPanel.tsx'), 'utf8');
  assert.match(rightPanel, /const fullscreenTile = useDockStore\(\(s\) => tileFullscreen\(s\.model\)\);/, 'the right panel reads whether a tile is in full screen');
  assert.match(rightPanel, /if \(fullscreenTile\) \{\s*if \(!panel\.collapsed\) \{ closedForFullscreen\.current = true; panel\.setCollapsed\(true\); \}\s*\} else if \(closedForFullscreen\.current\) \{\s*closedForFullscreen\.current = false;\s*if \(panel\.collapsed\) panel\.setCollapsed\(false\);/, 'it closes for the full screen and is opened again only if it was the full screen that closed it');
  results.checks.push('the right panel steps aside for a tile in full screen');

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
});
