// One page with real parts of the app in it, in a headless Chromium of its own, for the check-*-browser.cjs scripts.
// Nothing of the person's browser is used: a new profile in a scratch folder, and both are ended and removed after.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const repo = path.resolve(__dirname, '..');
/** For a stub of lib/open-spale-chat.ts: a new chat as the app makes it, without the pages around it. `folder` is where chats go. */
const openNewChatStub = folder => "import {chatDefaultConfig,lastChatAgent,useChatStore as chats} from '../stores/chat-store';import {chatFolder as chatsGo} from './chat-folder';export async function openNewSpaleChat(folder){"
  + "const s=chats.getState();const blank=s.blankChat(folder);if(blank){openSpaleChat(blank);return blank;}const list=s.providers.length?s.providers:await s.loadProviders();"
  + "const made=await s.create(chatDefaultConfig(list,folder||chatsGo()||" + JSON.stringify(folder) + ",lastChatAgent(s.threads,folder,s.selectedId)));openSpaleChat(made.id);return made.id;}";
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function chromium() {
  const candidates = process.platform === 'win32'
    ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')]
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const found = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
  if (!found || !fs.existsSync(found)) throw Error('No Chromium browser found. Set CHROME_PATH to its executable; this check never installs a browser.');
  return found;
}

async function connect(url, errors) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const packet = JSON.parse(event.data);
    const waiter = packet.id && pending.get(packet.id);
    if (waiter) { pending.delete(packet.id); clearTimeout(waiter.timer); packet.error ? waiter.reject(Error(packet.error.message)) : waiter.resolve(packet.result); }
    else if (packet.method === 'Runtime.exceptionThrown') errors.push(packet.params.exceptionDetails.exception?.description || packet.params.exceptionDetails.text);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout ' + method)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

/**
 * `module` is the page's script. It sets `window.__fixture.ready = true` when it stands. `run` gets the page:
 * `evaluate`, `settle(expression)`, `check(name, expression)` (true, or what is wrong), `click(selector)`,
 * `type(text)`, `press(key)`, `shot(name, selector)`, `theme(name)`.
 * `packages` are the CommonJS ones the page needs besides React. Pictures go to the folder given as the first argument, if there is one.
 */
async function inBrowser({ name, port, module, head = '', viewport = [1200, 900], packages = [], run }) {
  const asked = process.argv.slice(2).find(arg => !arg.startsWith('--'));
  const artifact = asked ? path.resolve(asked) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-' + name + '-'));
  fs.mkdirSync(artifact, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-' + name + '-run-'));
  const errors = [], failures = [];
  let passed = 0, server, browser, client;
  const exited = new Promise(resolve => { browser = null; server = null; inBrowser.exit = resolve; });
  const html = `<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><title>${name}</title><style>html,body{margin:0}body{background:var(--bg-base,#0a0a0a)}</style>${head}</head><body><main id="root"></main><script type="module">${module}</script></body></html>`;
  try {
    const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
    const page = '/__' + name + '.html';
    server = await createServer({
      configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(work, 'vite-cache'), logLevel: 'error',
      server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', ...packages] },
      plugins: [{ name: name + '-fixture', enforce: 'pre', configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.url?.split('?')[0] !== page) return next();
          res.setHeader('Content-Type', 'text/html');
          void vite.transformIndexHtml(page, html).then(out => res.end(out), next);
        });
      } }],
    });
    await server.listen();
    const profile = path.join(work, 'profile');
    browser = spawn(chromium(), ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=' + viewport.join(','), 'about:blank'], { windowsHide: true, stdio: 'ignore' });
    browser.once('exit', inBrowser.exit);
    let target;
    for (let n = 0; n < 100 && !target; n++) {
      try {
        const cdp = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
        target = (await (await fetch('http://127.0.0.1:' + cdp + '/json/list')).json()).find(t => t.type === 'page');
      } catch { }
      if (!target) await delay(100);
    }
    assert.ok(target, 'Chromium did not open a page');
    client = await connect(target.webSocketDebuggerUrl, errors);
    const { call } = client;
    const evaluate = async expression => {
      const answer = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
      return answer.result?.value;
    };
    const settle = async (expression, ms = 4000) => {
      for (let waited = 0; waited < ms; waited += 50) { if (await evaluate(expression) === true) return true; await delay(50); }
      return false;
    };
    const check = async (title, expression) => {
      const value = await evaluate(expression);
      if (value === true) { passed += 1; console.log('PASS  ' + title); return; }
      failures.push(title);
      console.log('FAIL  ' + title + '\n      ' + JSON.stringify(value));
    };
    const click = async selector => {
      const at = await evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});if(!n)return null;n.scrollIntoView({block:'nearest'});const b=n.getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2}})()`);
      assert.ok(at, 'Nothing to click: ' + selector);
      for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      await delay(60);
    };
    const type = async text => { await call('Input.insertText', { text }); await delay(60); };
    const press = async (key, code = key, vk = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38 }[key]) => {
      for (const kind of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type: kind, key, code, windowsVirtualKeyCode: vk, ...(key === 'Enter' && kind === 'keyDown' ? { text: '\r' } : {}) });
      await delay(60);
    };
    const theme = async value => { await evaluate('document.documentElement.dataset.theme=' + JSON.stringify(value) + ';true'); await delay(250); };
    const shot = async (file, selector) => {
      const box = await evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.max(0,b.x-8),y:Math.max(0,b.y-8),width:b.width+16,height:b.height+16}})()`);
      const taken = await call('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1.5 } });
      fs.writeFileSync(path.join(artifact, file + '.png'), Buffer.from(taken.data, 'base64'));
    };
    await call('Runtime.enable');
    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride', { width: viewport[0], height: viewport[1], deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: 'http://127.0.0.1:' + port + page });
    assert.ok(await settle('window.__fixture?.ready===true', 60000), 'The page did not come up: ' + errors.join('\n'));
    await run({ evaluate, settle, check, click, type, press, theme, shot, delay, call });
    assert.deepEqual(errors, [], 'Errors on the page');
    assert.equal(failures.length, 0, failures.length + ' check(s) failed');
    console.log(`${name}: ${passed} checks passed`);
  } catch (error) {
    console.error(error.stack || String(error));
    process.exitCode = 1;
  } finally {
    if (client) { try { await client.call('Browser.close'); } catch { } client.close(); }
    if (browser) { await Promise.race([exited, delay(4000)]); if (browser.exitCode === null) browser.kill(); }
    if (server) await server.close();
    await delay(200);
    // A browser just closed may hold a file a moment longer: what is left in the temp folder is no failure.
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { }
    if (!asked) fs.rmSync(artifact, { recursive: true, force: true });
  }
}

module.exports = { inBrowser, repo, delay, openNewChatStub };
