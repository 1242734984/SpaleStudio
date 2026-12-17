// The web link's page (src/web, built as web.html) in a real headless browser, against the stand-in listener in
// scripts/web-link-mock.mjs: no key, a wrong key, the agents by project, a conversation read and written to, a
// question answered, a terminal's screen and keys, Git, files, a phone's width, and the link dropping and coming back.
//
//   node scripts/check-web-client-browser.cjs [--dist <built renderer folder>]
//
// Without --dist the page alone is built into a temporary folder first (SPALE_WEB_PAGE_ONLY, see
// vite.renderer.config.ts).

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const repo = path.resolve(__dirname, '..');
const artifact = fs.mkdtempSync(path.join(os.tmpdir(), 'spale-web-client-'));
const results = { checks: [], errors: [], console: [], scope: 'Built web.html in headless Chrome against scripts/web-link-mock.mjs (Contract 2 headers, hand-written WebSocket); no app, no native side' };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const argAt = process.argv.indexOf('--dist');
let browser, ws, call, evaluate, mock, dist, built;

function pass(name) { results.checks.push(name); console.log(`PASS ${name}`); }
async function until(expression, label, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await evaluate(expression); if (last) return last; } catch (e) { last = String(e.message || e); }
    await delay(60);
  }
  const terminal = await evaluate('(() => { const s = document.querySelector(".xterm-screen"); const h = document.querySelector(".web-terminal-screen"); return s && h ? { screen: s.offsetWidth + "x" + s.offsetHeight, holder: h.clientWidth + "x" + h.clientHeight } : null; })()').catch(() => null);
  throw new Error(`${label}: timed out (${JSON.stringify(last)})${terminal ? ` terminal ${JSON.stringify(terminal)}` : ''}`);
}
const q = (value) => JSON.stringify(value);
const text = (selector) => evaluate(`(document.querySelector(${q(selector)})?.innerText ?? '')`);
const exists = (selector) => evaluate(`!!document.querySelector(${q(selector)})`);
const visible = (selector) => evaluate(`(() => { const e = document.querySelector(${q(selector)}); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`);
/** Clicks the first element matching the selector whose text or aria-label holds `label` (any, when none is given). */
async function click(selector, label) {
  const done = await evaluate(`(() => {
    const all = [...document.querySelectorAll(${q(selector)})];
    const e = ${label === undefined ? 'all[0]' : `all.find((x) => (x.innerText || '').includes(${q(label)}) || (x.getAttribute('aria-label') || '').includes(${q(label)}) || (x.getAttribute('title') || '').includes(${q(label)}))`};
    if (!e) return false;
    e.scrollIntoView({ block: 'center' });
    e.click();
    return true;
  })()`);
  assert.ok(done, `click ${selector} ${label ?? ''}`);
}
/** Types into a field the way a person does: focus, select what is there, insert. */
async function type(selector, value, { replace = true } = {}) {
  const found = await evaluate(`(() => { const e = document.querySelector(${q(selector)}); if (!e) return false; e.focus(); if (${replace} && e.select) e.select(); return true; })()`);
  assert.ok(found, `type into ${selector}`);
  await call('Input.insertText', { text: value });
}
async function key(name, code, keyCode, text) {
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode });
}
/** Nothing the page draws is green (what a program prints in its terminal is the program's own). */
async function noGreen(label) {
  const found = await evaluate(`(() => {
    const green = (value) => {
      const rgb = /rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?\\)/.exec(value);
      const srgb = /color\\(srgb ([\\d.e-]+) ([\\d.e-]+) ([\\d.e-]+)(?: \\/ ([\\d.]+))?\\)/.exec(value);
      const m = rgb ?? srgb;
      if (!m || (m[4] !== undefined && Number(m[4]) < 0.05)) return false;
      const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) * (srgb && !rgb ? 255 : 1));
      // Green is a hue between yellow and cyan, with colour enough to be seen as such.
      const max = Math.max(r, g, b), min = Math.min(r, g, b), light = (max + min) / 510;
      if (max - min < 1) return false;
      const saturation = (max - min) / 255 / (1 - Math.abs(2 * light - 1));
      const hue = max === r ? 60 * (((g - b) / (max - min)) % 6) : max === g ? 60 * ((b - r) / (max - min) + 2) : 60 * ((r - g) / (max - min) + 4);
      return hue >= 70 && hue <= 170 && saturation > 0.2 && light > 0.1 && light < 0.95;
    };
    const out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('.xterm')) continue;
      const style = getComputedStyle(e);
      for (const key of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor', 'outlineColor', 'fill', 'stroke']) {
        if (key.startsWith('border') && parseFloat(style[key.replace('Color', 'Width')]) === 0) continue;
        if (key === 'outlineColor' && style.outlineStyle === 'none') continue;
        if (green(style[key])) out.push(e.tagName + '.' + e.className + ' ' + key + ' ' + style[key]);
      }
    }
    return out.slice(0, 5);
  })()`);
  assert.deepEqual(found, [], `${label}: nothing green`);
}
async function shot(name) {
  const image = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(artifact, `${name}.png`), Buffer.from(image.data, 'base64'));
}
async function size(width, height, mobile) {
  await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await call('Emulation.setTouchEmulationEnabled', { enabled: mobile });
}
async function open(url) {
  await call('Page.navigate', { url });
  await until('document.readyState === "complete" && !!document.querySelector("#root")', `load ${url}`);
}
/** Loads the page afresh: going from one address to the same with another #fragment would not load it again. */
async function reopen(url) {
  await call('Page.navigate', { url: 'about:blank' });
  await until('location.href === "about:blank"', 'blank');
  await open(url);
}
const typed = (id) => mock.state.typed[id] ?? '';
async function typedHas(id, part) {
  for (let i = 0; i < 100 && !typed(id).includes(part); i++) await delay(50);
  assert.ok(typed(id).includes(part), `${JSON.stringify(part)} reached the terminal: ${JSON.stringify(typed(id))}`);
}

function buildPage() {
  if (argAt > 0) return path.resolve(process.argv[argAt + 1]);
  built = path.join(artifact, 'dist');
  const vite = path.join(repo, 'node_modules', 'vite', 'bin', 'vite.js');
  const run = spawnSync(process.execPath, [vite, 'build', '--config', 'vite.renderer.config.ts', '--outDir', built, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: repo, env: { ...process.env, SPALE_WEB_PAGE_ONLY: '1' }, encoding: 'utf8', windowsHide: true,
  });
  if (run.status !== 0) throw new Error(`The page did not build:\n${run.stdout}\n${run.stderr}`);
  return built;
}

async function main() {
  dist = buildPage();
  assert.ok(fs.existsSync(path.join(dist, 'web.html')), 'web.html is built');
  const page = fs.readFileSync(path.join(dist, 'web.html'), 'utf8');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(page), 'web.html has no inline script (the listener sends script-src self)');
  const { startWebLinkMock, MOCK_TOKEN } = await import(pathToFileURL(path.join(repo, 'scripts', 'web-link-mock.mjs')).href);
  mock = await startWebLinkMock({ dist });
  const origin = mock.origin;
  const wrongKey = 'f'.repeat(64);
  assert.notEqual(wrongKey, MOCK_TOKEN);

  const response = await fetch(`${origin}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  pass('The stand-in listener serves web.html with the link\'s headers');

  const profile = path.join(artifact, 'chrome');
  const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => p && fs.existsSync(p));
  assert.ok(exe, 'Browser available');
  browser = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--disable-background-networking', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target, spawnError;
  browser.on('error', (e) => { spawnError = e; });
  for (let i = 0; i < 150; i++) {
    if (spawnError) throw spawnError;
    try {
      const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
      if (target) break;
    } catch { /* not up yet */ }
    await delay(80);
  }
  assert.ok(target, 'Browser target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const m = JSON.parse(event.data);
    if (m.id) {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') results.errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') results.console.push(m.params.entry.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') results.console.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout ${method}`)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Log.enable');
  await size(1440, 900, false);

  // ---------------------------------------------------------------- the key
  await reopen(`${origin}/`);
  await until('document.body.innerText.includes("Settings in SpaleStudio")', 'no key: where to get the link');
  await delay(400);
  assert.equal(mock.opened(), 0, 'with no key the page does not open /link');
  assert.equal(await evaluate('typeof window.spalestudio'), 'undefined', 'the page has no app bridge');
  pass('No key: one sentence says to get the link from Settings, and /link is not opened');

  await reopen(`${origin}/#k=abc`);
  await until('document.body.innerText.includes("This link is not complete")', 'a broken key is named');
  assert.equal(mock.opened(), 0);
  pass('A broken key: the page says the link is not complete');

  await reopen(`${origin}/#k=${wrongKey}`);
  await until('document.body.innerText.includes("This link is not valid any more")', 'wrong key: the refusal sentence');
  assert.equal(await evaluate('location.hash'), '', 'the key is taken out of the address bar');
  assert.ok(await exists('.web-gate button'), 'a way to try once more');
  const tries = mock.opened();
  await delay(2500);
  assert.equal(mock.opened(), tries, 'a refused page does not keep trying (five wrong keys lock the link)');
  pass('Wrong key: the listener\'s refusal is shown and the page stops trying');

  await reopen(mock.link);
  await until('!!document.querySelector(".web-projects .web-session")', 'the agents are listed');
  assert.equal(await evaluate('location.hash'), '', 'the key is taken out of the address bar');
  assert.equal(await evaluate('localStorage.getItem("spale.web.key")'), MOCK_TOKEN, 'the key is kept for the next visit');
  assert.equal(await evaluate('document.title'), 'SpaleStudio on lab-pc');

  // ---------------------------------------------------------------- the agents by project
  const projects = await evaluate('[...document.querySelectorAll(".web-project")].map((p) => ({ name: p.querySelector(".web-project-name").innerText, agents: [...p.querySelectorAll(".web-session strong")].map((s) => s.innerText), states: [...p.querySelectorAll(".web-state")].map((s) => s.innerText) }))');
  assert.deepEqual(projects.map((p) => p.name), ['shop-app', 'docs-site', 'Other sessions']);
  assert.deepEqual(projects[0].agents, ['Max', 'Ivy']);
  assert.deepEqual(projects[2].agents, ['PowerShell']);
  assert.deepEqual(projects[0].states, ['Idle', 'Waiting for an answer']);
  assert.ok((await text('.web-project')).includes('Allow Bash: npm test?'), 'the question shows under the agent that asks');
  assert.ok(mock.called('sessions.watch').length >= 1, 'the page watches the sessions');
  pass('Session list: agents by project, with their state and question');

  // ---------------------------------------------------------------- a conversation
  await click('.web-session', 'Max');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("All tests pass")', 'the conversation is read');
  const conversation = await text('.chat-transcript');
  assert.ok(conversation.includes('Add a total to the cart page.'), 'the person\'s message');
  assert.ok(await exists('.chat-transcript strong'), 'markdown is drawn as in the app');
  assert.ok(await exists('.chat-work-group'), 'a command run by the agent');
  if (!conversation.includes('npm test')) {
    assert.match(conversation, /Ran \d commands|Ran 1 command/, 'several tools are one line that says what they were');
    await click('.chat-work-group__toggle');
    assert.ok((await text('.chat-work-group')).includes('npm test'), 'which opens to each of them');
  }
  assert.ok(mock.called('session.transcript').some((c) => c.params.sessionId === 's-max' && c.params.limit === 200));
  await until('!!document.querySelector(".chat-transcript .hljs-string")', 'code is highlighted as in the app');
  await shot('desktop-conversation');
  await noGreen('desktop-conversation');
  pass('Opening an agent shows its conversation, drawn by the app\'s ChatTranscript');

  const sentFrom = mock.calls.length;
  await type('.asg-composer textarea', 'Rename the button.');
  await click('.asg-send');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Done: Rename the button.")', 'the answer arrives with a transcript push');
  assert.deepEqual(mock.called('session.send', sentFrom).map((c) => c.params), [{ sessionId: 's-max', text: 'Rename the button.' }]);
  assert.equal(await evaluate('document.querySelector(".asg-composer textarea").value'), '', 'the composer is emptied');
  pass('Sending a message: session.send, then the reply arrives live');

  const resetFrom = mock.calls.length;
  mock.newConversation('s-max', [{ id: 'n1', role: 'user', text: 'Start over with the header.' }, { id: 'n2', role: 'assistant', text: 'Starting with the header.' }]);
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Starting with the header.")', 'the new conversation is read');
  assert.ok(!(await text('.chat-transcript')).includes('Add a total to the cart page.'), 'nothing of the old conversation stays');
  assert.ok(mock.called('session.transcript', resetFrom).some((c) => typeof c.params.after === 'string'), 'read on from the cursor it had');
  pass('A new conversation in the same agent replaces the old one (the cursor is reset)');

  mock.state.replyMs = 60_000;
  const stopFrom = mock.calls.length;
  await type('.asg-composer textarea', 'Rewrite the whole page.');
  await click('.asg-send');
  await until('!!document.querySelector(".asg-stop")', 'a working agent can be stopped');
  assert.equal(await text('.web-agent-meta .web-state'), 'Thinking', 'what the agent is doing');
  await click('.asg-stop');
  await until('!document.querySelector(".asg-stop")', 'stopped');
  assert.deepEqual(mock.called('session.interrupt', stopFrom).map((c) => c.params), [{ sessionId: 's-max' }]);
  mock.state.replyMs = 500;
  pass('Stopping a working agent: session.interrupt');

  // ---------------------------------------------------------------- a question
  await click('.web-session', 'Ivy');
  await until('!!document.querySelector(".tile-ask .prompt-answer")', 'the question card');
  const ask = await text('.tile-ask');
  assert.ok(ask.includes('Ivy asks for permission'), ask);
  assert.ok(ask.includes('Allow Bash: npm test?'), ask);
  const options = await evaluate('[...document.querySelectorAll(".prompt-answer .prompt-answer-label")].map((e) => e.innerText)');
  assert.deepEqual(options, ['Yes', "Yes, and don't ask again for npm test", 'No']);
  await type('.asg-composer textarea', 'Then run the linter.');
  await click('.asg-send');
  await until('document.querySelector(".held-list")?.innerText.includes("Then run the linter.")', 'a message written while the agent asks waits');
  assert.equal(mock.called('session.send', sentFrom + 1).filter((c) => c.params.sessionId === 's-ivy').length, 0, 'nothing is sent while the agent asks');
  const answerFrom = mock.calls.length;
  await click('.prompt-answer', 'Yes');
  await until('!document.querySelector(".tile-ask")', 'the card goes once answered');
  assert.deepEqual(mock.called('session.answer', answerFrom).map((c) => c.params), [{ sessionId: 's-ivy', answer: 'Yes' }]);
  assert.deepEqual(mock.state.answered, { sessionId: 's-ivy', choice: 'Yes' });
  await until('document.querySelector(".chat-transcript")?.innerText.includes("All 12 tests pass.")', 'the agent goes on');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Done: Then run the linter.")', 'the waiting message is sent once the agent is free');
  pass('An approval answered with the app\'s answer buttons (session.answer), and a message held until then');

  // ---------------------------------------------------------------- the chips of the agent's tile (agent.chips, agent.pick)
  const chip = (label) => `document.querySelector(${q(`.asg-composer button[aria-label="${label}"] .asg-chip-label`)})?.innerText`;
  await click('.web-session', 'Max');
  await until(`${chip('Model')} === "Sonnet 5"`, 'the model chip names what agent.chips says the tile shows');
  assert.equal(await evaluate(chip('Reasoning effort')), 'High');
  assert.equal(await text('.asg-composer .acct-chip .asg-chip-label'), 'Claude Code login');
  assert.ok(mock.called('agent.chips').some((c) => c.params.sessionId === 's-max'), 'read with agent.chips');
  const pickFrom = mock.calls.length;
  await click('.asg-composer button[aria-label="Model"]');
  await until('!!document.querySelector(".asg-menu .asg-menu-row")', 'the model list');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".asg-menu .asg-menu-row-title")].map((e) => e.innerText)'), ['Opus 5', 'Sonnet 5']);
  await click('.asg-menu .asg-menu-row', 'Opus 5');
  await until(`${chip('Model')} === "Opus 5"`, 'the chip shows the pick');
  assert.deepEqual(mock.called('agent.pick', pickFrom).map((c) => c.params), [{ sessionId: 's-max', chip: 'model', id: 'claude-opus-5' }]);
  assert.deepEqual(mock.state.chipCommands['s-max'], ['/model claude-opus-5'], 'typed into the agent once, as the tile types it');
  await click('.asg-composer button[aria-label="Reasoning effort"]');
  await until('!!document.querySelector(".effort-popover .effort-scale button")', 'the effort dial');
  await click('.effort-popover .effort-scale button', 'Max');
  await until(`${chip('Reasoning effort')} === "Max"`, 'the effort chip shows the pick');
  assert.deepEqual(mock.called('agent.pick', pickFrom).at(-1).params, { sessionId: 's-max', chip: 'effort', id: 'max' });
  await key('Escape', 'Escape', 27);
  await click('.asg-composer .acct-chip');
  await until('!!document.querySelector(".acct-menu .acct-pick")', 'the account list');
  const accounts = await text('.acct-menu');
  assert.ok(accounts.includes('Work') && accounts.includes('API key') && accounts.includes('Default'), accounts);
  assert.ok(!(await exists('.acct-menu input')), 'no way to type a key or a login on the page');
  await click('.acct-menu .acct-pick', 'Work');
  await until('document.querySelector(".asg-composer .acct-chip .asg-chip-label")?.innerText === "Work"', 'the account chip shows the pick');
  assert.deepEqual(mock.called('agent.pick', pickFrom).at(-1).params, { sessionId: 's-max', chip: 'account', id: 'acct-work' });
  // Picked while the agent works, a change waits for the end of its turn, as in the tile.
  mock.state.replyMs = 1500;
  await type('.asg-composer textarea', 'Tidy the styles.');
  await click('.asg-send');
  await until('!!document.querySelector(".asg-stop")', 'the agent works');
  await click('.asg-composer button[aria-label="Model"]');
  await until('!!document.querySelector(".asg-menu .asg-menu-row")', 'the model list');
  await click('.asg-menu .asg-menu-row', 'Sonnet 5');
  await until(`${chip('Model')} === "Sonnet 5"`, 'the chip shows the pick at once');
  assert.equal(mock.state.chipCommands['s-max'].length, 2, 'nothing is typed into a working agent');
  assert.ok(mock.called('agent.pick', pickFrom).at(-1) && (await evaluate('document.querySelector(\'.asg-composer button[aria-label="Model"]\').title')).includes('changes when the current turn ends'), 'the chip says it waits');
  await until('!document.querySelector(".asg-stop")', 'the turn ends', 6000);
  for (let i = 0; i < 40 && mock.state.chipCommands['s-max'].length < 3; i++) await delay(50);
  assert.deepEqual(mock.state.chipCommands['s-max'], ['/model claude-opus-5', '/effort max', '/model claude-sonnet-5']);
  mock.state.replyMs = 500;
  // A CLI that changes these in a list of its own (OpenCode): the chip opens that list in its terminal.
  mock.setChips('s-max', { picker: true });
  await click('.web-session', 'Ivy');
  await until('document.querySelector(\'.asg-composer button[aria-label="Model"] .asg-chip-label\')?.innerText === "GPT-6 Codex"', 'another agent, its own chips');
  await click('.web-session', 'Max');
  await until('!!document.querySelector(\'.asg-composer button[aria-label="Model"]\') && !document.querySelector(\'.asg-composer button[aria-label="Model"]\').hasAttribute("aria-haspopup")', 'a chip that opens the CLI\'s own list');
  await click('.asg-composer button[aria-label="Model"]');
  await until('document.querySelector(".web-tabs [aria-selected=true]")?.innerText === "Terminal"', 'its list is in the terminal, which shows');
  assert.deepEqual(mock.called('agent.pick', pickFrom).at(-1).params, { sessionId: 's-max', chip: 'model' });
  assert.equal(mock.state.chipCommands['s-max'].at(-1), '/models');
  mock.setChips('s-max', { picker: false });
  await click('.web-tabs button', 'Conversation');
  await shot('desktop-chips');
  await noGreen('desktop-chips');
  pass('Chips: model, effort and account as agent.chips says the tile shows them, picked with agent.pick, waiting for a turn\'s end, and a CLI\'s own list opened in its terminal');

  // ---------------------------------------------------------------- the "/" list (agent.commands)
  const commandsFrom = mock.calls.length;
  await until('!document.querySelector(".asg-stop")', 'the agent is free');
  await type('.asg-composer textarea', '/');
  await until('!!document.querySelector(".chat-command-menu [role=option]")', 'typing / opens the list');
  const listed = await evaluate('[...document.querySelectorAll(".chat-command-menu [role=option] strong")].map((e) => e.innerText)');
  for (const name of ['/clear', '/context', '/deploy-shop', '/model', '/effort']) assert.ok(listed.includes(name), `${name} in ${listed}`);
  assert.ok(mock.called('agent.commands', commandsFrom).some((c) => c.params.sessionId === 's-max'), 'read with agent.commands');
  await type('.asg-composer textarea', '/mod');
  await until('document.querySelector(".chat-command-menu [aria-selected=true] strong")?.innerText === "/model"', '/model first');
  await key('Enter', 'Enter', 13, '\r');
  await until('!!document.querySelector(".asg-menu .asg-menu-row")', '/model opens the model chip, as in the tile');
  assert.equal(await evaluate('document.querySelector(".asg-composer textarea").value'), '', 'and is not typed as a message');
  await key('Escape', 'Escape', 27);
  await until('!document.querySelector(".asg-menu .asg-menu-row")', 'closed');
  const slashSent = mock.calls.length;
  await type('.asg-composer textarea', '/cont');
  await until('document.querySelector(".chat-command-menu [aria-selected=true] strong")?.innerText === "/context"', '/context first');
  await key('Enter', 'Enter', 13, '\r');
  await until('document.querySelector(".asg-composer textarea").value === "/context "', 'the command is written in');
  await click('.asg-send');
  await until('document.querySelector(".web-tabs [aria-selected=true]")?.innerText === "Terminal"', 'a command answered on the terminal\'s screen shows the terminal');
  assert.deepEqual(mock.called('session.send', slashSent).map((c) => c.params), [{ sessionId: 's-max', text: '/context' }]);
  await click('.web-tabs button', 'Conversation');
  await until('!document.querySelector(".asg-stop")', 'the agent is free');
  await type('.asg-composer textarea', '/deploy-shop');
  await click('.asg-send');
  for (let i = 0; i < 40 && !mock.called('session.send', slashSent).some((c) => c.params.text === '/deploy-shop'); i++) await delay(50);
  await delay(300);
  assert.equal(await evaluate('document.querySelector(".web-tabs [aria-selected=true]")?.innerText'), 'Conversation', 'a project\'s own command stays in the chat');
  pass('The "/" list: agent.commands as the tile\'s composer has it, /model opening the chip, and a command answered in the terminal showing it');

  // ---------------------------------------------------------------- files sent with a message (agent.attach)
  await until('!document.querySelector(".asg-stop")', 'the agent is free');
  const filesDir = path.join(artifact, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  const note = path.join(filesDir, 'notes.txt');
  const photo = path.join(filesDir, 'shop photo.png');
  const old = path.join(filesDir, 'old.txt');
  const huge = path.join(filesDir, 'huge.bin');
  fs.writeFileSync(note, 'Remember the coupons.\n');
  // A real picture with 5 MiB after its end, so it shows as one and still needs three parts.
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(photo, Buffer.concat([pixel, require('node:crypto').randomBytes(5 * 1024 * 1024 + 7)]));
  fs.writeFileSync(old, 'old\n');
  fs.writeFileSync(huge, Buffer.alloc(21 * 1024 * 1024));
  const attachFrom = mock.calls.length;
  const pickFiles = async (files) => {
    const { root } = await call('DOM.getDocument', { depth: -1 });
    const { nodeId } = await call('DOM.querySelector', { nodeId: root.nodeId, selector: '.asg-composer input[type=file]' });
    await call('DOM.setFileInputFiles', { nodeId, files });
  };
  await pickFiles([note, photo, old, huge]);
  await until('document.querySelector(".chat-inline-error")?.innerText.includes("huge.bin is larger than 20 MiB")', 'a file over 20 MiB is refused in a plain sentence');
  await until('document.querySelectorAll(".chat-attachment-strip .chat-file").length === 3 && !document.querySelector(".chat-attachment-strip .chat-file-upload")', 'three files sent to the agent\'s computer', 20000);
  assert.ok(await exists('.chat-attachment-strip img'), 'an image shows as one');
  await until('document.querySelector(".chat-attachment-strip img")?.naturalWidth === 1', 'drawn from the file picked');
  const parts = mock.called('agent.attach', attachFrom).map((c) => ({ name: c.params.name, part: c.params.part, parts: c.params.parts, size: c.params.data.length, upload: !!c.params.upload }));
  assert.deepEqual(parts.map((p) => [p.name, p.part, p.parts, p.upload]), [['notes.txt', 0, 1, false], ['shop photo.png', 0, 3, false], ['shop photo.png', 1, 3, true], ['shop photo.png', 2, 3, true], ['old.txt', 0, 1, false]]);
  assert.ok(parts.every((p) => p.size < 3 * 1024 * 1024), 'every part fits in one message of the link (4 MiB)');
  const sha = (file) => require('node:crypto').createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  assert.equal(mock.state.attached[1].sha1, sha(photo), 'the parts join into the very file');
  assert.equal(mock.state.attached[1].size, fs.statSync(photo).size);
  assert.ok(mock.state.attached[1].path.endsWith('\\shop-photo.png'), mock.state.attached[1].path);
  await click('.chat-attachment-strip .chat-file-action', 'old.txt');
  await until('document.querySelectorAll(".chat-attachment-strip .chat-file").length === 2', 'a file taken out again');
  const fileSent = mock.calls.length;
  await type('.asg-composer textarea', 'Look at these.');
  await shot('desktop-attachments');
  await noGreen('desktop-attachments');
  await click('.asg-send');
  await until('!document.querySelector(".chat-attachment-strip")', 'the files go with the message');
  const sentText = mock.called('session.send', fileSent).map((c) => c.params.text);
  assert.deepEqual(sentText, [`Look at these. ${mock.state.attached[0].path} ${mock.state.attached[1].path}`], 'the message names where each file is, as a file dropped on the terminal');
  pass('Files: picked in the browser, sent in parts with agent.attach, one over 20 MiB refused, and named in the message as a dropped file is');

  // ---------------------------------------------------------------- SpaleChat and Swarm beside the agents
  await until('document.querySelector(\'.web-threads[aria-label="SpaleChat"]\')?.innerText.includes("Release notes")', 'SpaleChat is listed');
  assert.ok((await text('.web-threads[aria-label="Swarms"]')).includes('Checkout'), 'and the Swarms');
  assert.ok(mock.called('overview').length >= 1, 'listed with overview');
  await click('.web-threads .web-session', 'Release notes');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Here is a first draft")', 'the chat is read');
  assert.ok(mock.called('chat.read').some((c) => c.params.id === 'c-notes'));
  const chatFrom = mock.calls.length;
  await type('.asg-composer textarea', 'Add the date.');
  await click('.asg-send');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Noted: Add the date.")', 'the answer arrives with the chat push');
  assert.deepEqual(mock.called('chat.send', chatFrom).map((c) => c.params), [{ id: 'c-notes', text: 'Add the date.' }]);
  await shot('desktop-spalechat');
  await noGreen('desktop-spalechat');
  pass('SpaleChat: listed beside the agents, read with chat.read, written to with chat.send, the answer read again on its push');

  await click('.web-threads .web-session', 'Checkout');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Build the payment form")', 'the Swarm is read');
  const swarmRows = await text('.chat-transcript');
  for (const part of ['From Lead to Builder', 'From Builder to you', 'Start with the payment form.', 'The form is in; tests pass.']) assert.ok(swarmRows.includes(part), `${part} in ${swarmRows}`);
  const swarmFrom = mock.calls.length;
  await click('.asg-composer button[aria-label="Send to"]');
  await until('!!document.querySelector(".asg-menu .asg-menu-row")', 'whom to send to');
  await click('.asg-menu .asg-menu-row', '@Builder');
  await type('.asg-composer textarea', 'Add a test for the form.');
  await click('.asg-send');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Add a test for the form.")', 'the message is in the Swarm');
  assert.deepEqual(mock.called('swarm.send', swarmFrom).map((c) => c.params), [{ id: 'sw-checkout', target: 'ag-build', text: 'Add a test for the form.' }]);
  assert.ok((await text('.chat-transcript')).includes('From you to Builder'));
  await click('.web-agent-head .web-button', 'Stop');
  await until('!!document.querySelector(".web-dialog")', 'stopping asks first');
  await click('.web-dialog button', 'Stop');
  await until('[...document.querySelectorAll(".web-agent-head .web-button")].some((b) => b.innerText.includes("Resume"))', 'stopped');
  assert.equal(mock.called('swarm.stop', swarmFrom).length, 1);
  await click('.web-agent-head .web-button', 'Resume');
  await until('[...document.querySelectorAll(".web-agent-head .web-button")].some((b) => b.innerText.includes("Stop"))', 'working again');
  assert.equal(mock.called('swarm.resume', swarmFrom).length, 1);
  const fits = await evaluate('(() => { const r = document.querySelector(".asg-composer textarea").getBoundingClientRect(); return { bottom: Math.round(r.bottom), height: innerHeight, page: document.documentElement.scrollHeight }; })()');
  assert.ok(fits.bottom <= fits.height && fits.page <= fits.height, `the composer is on screen: ${JSON.stringify(fits)}`);
  await shot('desktop-swarm');
  await noGreen('desktop-swarm');
  await click('.web-swarm-agent', 'Lead');
  await until('document.querySelector(".web-agent h2")?.innerText === "Max"', 'a Swarm agent opens as the agent it is');
  pass('Swarm: listed, read with swarm.read, written to one agent with swarm.send, stopped (asking first) and resumed, its agent opened');

  // ---------------------------------------------------------------- a terminal
  await click('.web-session', 'PowerShell');
  await until('document.querySelector(".web-tabs [aria-selected=true]")?.innerText === "Terminal"', 'a terminal opens on its terminal');
  await until('document.querySelector(".web-terminal .xterm-rows")?.innerText.includes("PS C:\\\\work\\\\tools>")', 'the first screen');
  assert.ok(mock.called('terminal.watch').some((c) => c.params.sessionId === 's-term'));
  await evaluate('document.querySelector(".web-terminal .xterm-helper-textarea").focus()');
  await call('Input.insertText', { text: 'dir' });
  await key('Enter', 'Enter', 13, '\r');
  await until('document.querySelector(".web-terminal .xterm-rows")?.innerText.includes("dir")', 'typed keys come back on the screen');
  await typedHas('s-term', 'dir\r');
  await type('.web-terminal-line input', 'echo hi');
  await click('.web-terminal-line button');
  await click('.web-key', 'Control and C');
  await typedHas('s-term', 'echo hi\r');
  await typedHas('s-term', '\x03');
  await shot('desktop-terminal');
  pass('Terminal: the screen from terminal.watch, keys typed on it, a line and a key from the phone row');

  // ---------------------------------------------------------------- Git
  await click('.web-session', 'Max');
  await click('.web-tabs button', 'Git');
  await until('document.querySelector(".web-git")?.innerText.includes("notes/todo.md")', 'the changes');
  const groups = await evaluate('[...document.querySelectorAll(".web-change-group")].map((g) => ({ title: g.querySelector(".web-change-head span").innerText, files: [...g.querySelectorAll(".web-change-path")].map((e) => e.innerText) }))');
  assert.deepEqual(groups, [{ title: 'Conflicts', files: ['src/merge.ts'] }, { title: 'Staged', files: ['README.md'] }, { title: 'Changes', files: ['src/cart.ts'] }, { title: 'Not tracked yet', files: ['notes/todo.md'] }]);
  // The app sends Git's own two letters for each file (M., .M, ??, UU): each row is marked by what happened to it.
  const marks = await evaluate('Object.fromEntries([...document.querySelectorAll(".web-change")].map((row) => [row.querySelector(".web-change-path").innerText, row.querySelector(".web-change-letter").innerText + " " + row.querySelector(".web-change-letter").title]))');
  assert.deepEqual(marks, { 'src/merge.ts': 'C conflicted', 'README.md': 'M modified', 'src/cart.ts': 'M modified', 'notes/todo.md': 'U untracked' });
  assert.ok((await text('.web-git-branch')).includes('main'));
  assert.ok((await text('.web-git')).includes('Show the cart total'), 'recent commits');
  await click('.web-change-path', 'src/cart.ts');
  await until('document.querySelector(".web-diff")?.innerText.includes("sum + item")', 'a file\'s diff');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".web-diff-line code")).fontVariantLigatures'), 'none', 'code in a diff is shown as typed');
  pass('Git: changes by area, branch, recent commits and a file\'s diff');

  await click('.web-icon', 'Stage src/cart.ts');
  await until('[...document.querySelectorAll(".web-change-group")].find((g) => g.querySelector(".web-change-head span").innerText === "Staged")?.innerText.includes("src/cart.ts")', 'staged');
  assert.deepEqual(mock.called('git.stage').at(-1).params, { folder: 'C:\\work\\shop-app', paths: ['src/cart.ts'] });
  await click('.web-icon', 'Unstage README.md');
  await until('!([...document.querySelectorAll(".web-change-group")].find((g) => g.querySelector(".web-change-head span").innerText === "Staged")?.innerText ?? "").includes("README.md")', 'unstaged');
  pass('Git: stage and unstage one file');

  const discardFrom = mock.calls.length;
  await click('.web-icon', 'Discard the changes to notes/todo.md');
  await until('!!document.querySelector(".web-dialog")', 'discarding asks first');
  await click('.web-dialog button', 'Cancel');
  await until('!document.querySelector(".web-dialog")', 'the question closes');
  assert.equal(mock.called('git.discard', discardFrom).length, 0, 'nothing discarded on Cancel');
  await click('.web-icon', 'Discard the changes to notes/todo.md');
  await click('.web-dialog button', 'Discard');
  await until('!document.querySelector(".web-git")?.innerText.includes("notes/todo.md")', 'discarded');
  assert.deepEqual(mock.called('git.discard', discardFrom).map((c) => c.params.paths), [['notes/todo.md']]);
  pass('Git: discarding asks first and is not done on Cancel');

  const commitFrom = mock.calls.length;
  await click('.web-button', 'Commit');
  await until('document.querySelector(".web-git .web-problem")?.innerText.includes("Write a message for the commit.")', 'an empty message is refused');
  assert.equal(mock.called('git.commit', commitFrom).length, 0, 'no commit without a message');
  await type('.web-commit-message', 'Fix the cart total');
  await click('.web-button', 'Commit');
  await until('document.querySelector(".web-git")?.innerText.includes("The commit is made.")', 'committed');
  assert.deepEqual(mock.called('git.commit', commitFrom).map((c) => c.params.message), ['Fix the cart total']);
  await until('document.querySelector(".web-commit-subject")?.innerText === "Fix the cart total"', 'the new commit leads the recent ones');
  assert.equal(await evaluate('document.querySelector(".web-commit-message").value'), '');
  // Git refuses the next one (nothing is staged any more): its own words stay on show after the state is read again.
  await type('.web-commit-message', 'Nothing to commit');
  await click('.web-button', 'Commit');
  await until('document.querySelector(".web-git .web-problem")?.innerText.includes("Nothing is staged to commit.")', 'what Git said when it refused is shown');
  await delay(1200);
  assert.equal(await text('.web-git .web-problem'), 'Nothing is staged to commit.', 'and it is still there once the state was read again');
  assert.equal(await evaluate('document.querySelector(".web-commit-message").value'), 'Nothing to commit', 'the message that was not used is kept');
  await type('.web-commit-message', '');
  pass('Git: a refused action keeps what Git said');
  await click('.web-button', 'Push');
  await until('document.querySelector(".web-git")?.innerText.includes("Pushed to the remote.")', 'pushed');
  assert.ok(await exists('.web-output'), 'git says what it did');
  await click('.web-button', 'Pull');
  await until('document.querySelector(".web-git")?.innerText.includes("Pulled from the remote.")', 'pulled');
  await click('.web-button', 'Fetch');
  await until('document.querySelector(".web-git")?.innerText.includes("Fetched from the remote.")', 'fetched');
  await click('.web-list-row button', 'Switch');
  await until('document.querySelector(".web-git-branch")?.innerText.includes("feature/login")', 'switched');
  assert.deepEqual(mock.called('git.switch').at(-1).params, { folder: 'C:\\work\\shop-app', branch: 'feature/login' });
  await type('.web-git input[aria-label="New branch name"]', 'fix/total');
  await click('.web-button', 'Create and switch');
  await until('document.querySelector(".web-git-branch")?.innerText.includes("fix/total")', 'created');
  await click('.web-commit-head', 'Show the cart total');
  await until('document.querySelector(".web-commit-detail")?.innerText.includes("src/cart.ts")', 'a commit opens with its files');
  assert.ok(mock.called('git.commitDetail').some((c) => c.params.oid === 'c3f1a2b4d5e6f708192a3b4c5d6e7f8091a2b3c4'));
  await shot('desktop-git');
  await noGreen('desktop-git');
  pass('Git: a commit refused with an empty message, then made; push, pull, fetch, switching and a new branch');

  // ---------------------------------------------------------------- files
  await click('.web-tabs button', 'Files');
  await until('document.querySelector(".web-tree")?.innerText.includes("README.md")', 'the tree');
  const top = await evaluate('[...document.querySelectorAll(".web-tree > li > .web-tree-row .web-tree-name")].map((e) => e.innerText.trim())');
  assert.deepEqual(top, ['docs', 'generated', 'logs', 'src', '.gitignore', 'logo.png', 'package.json', 'README.md']);
  await click('.web-tree-name', 'generated');
  await until('document.querySelector(".web-tree [role=note]")?.innerText === "Only the first 5000 of 5002 entries are shown."', 'a folder wider than files.list sends says so', 15000);
  await click('.web-tree-name', 'generated');
  await until('!document.querySelector(".web-tree [role=note]")', 'folded again');
  await click('.web-tree-name', 'src');
  await until('document.querySelector(".web-tree")?.innerText.includes("cart.ts")', 'a folder opens');
  await click('.web-tree-name', 'README.md');
  await until('document.querySelector(".web-editor")?.value.startsWith("# shop-app")', 'a text file opens');
  const saveFrom = mock.calls.length;
  await type('.web-editor', '# shop-app\n\nA small shop, now with a total.\n');
  assert.ok((await text('.web-files-editor .web-toolbar')).includes('Not saved'));
  await click('.web-button', 'Save');
  await until('document.querySelector(".web-files-editor")?.innerText.includes("The file is saved.")', 'saved');
  assert.equal(mock.state.files.get('README.md').text, '# shop-app\n\nA small shop, now with a total.\n');
  assert.equal(typeof mock.called('files.write', saveFrom)[0].params.modifiedAt, 'number', 'saved over the version that was opened');
  pass('Files: a text file opened, edited and saved');

  await click('.web-tree-name', 'app.ts');
  await until('document.querySelector(".web-editor")?.value.includes("console.log")', 'another file opens');
  mock.changeFile('src/app.ts', 'console.log("changed on lab-pc");\n');
  await type('.web-editor', 'console.log("changed here");\n');
  await click('.web-button', 'Save');
  await until('document.querySelector(".web-files-editor .web-problem")?.innerText.includes("The file changed since it was read.")', 'the refusal is shown');
  assert.equal(mock.state.files.get('src/app.ts').text, 'console.log("changed on lab-pc");\n', 'the other change is not overwritten');
  assert.equal(await evaluate('document.querySelector(".web-editor").value'), 'console.log("changed here");\n', 'what was typed is kept');
  await click('.web-files-editor .web-link', 'Open the version there now');
  await until('document.querySelector(".web-editor")?.value.includes("changed on lab-pc")', 'the version there opens');
  pass('Files: saving over a file changed meanwhile is refused in a plain sentence');

  await click('.web-tree-name', 'logo.png');
  await until('document.querySelector(".web-files-editor")?.innerText.includes("not text")', 'a binary file says so');
  await click('.web-tree-name', 'logs');
  await until('document.querySelector(".web-tree")?.innerText.includes("build.log")', 'the folder opens');
  await click('.web-tree-name', 'build.log');
  await until('document.querySelector(".web-files-editor")?.innerText.includes("too large")', 'a large file says so');

  await click('.web-tree-name', 'README.md');
  await click('.web-files-tree .web-icon', 'New file');
  await type('#web-name-input', 'bad:name');
  await click('.web-name button', 'Create');
  await until('document.querySelector(".web-name .web-problem")?.innerText.includes("A name cannot hold")', 'a bad name is refused');
  await type('#web-name-input', 'NOTES.md');
  await click('.web-name button', 'Create');
  await until('document.querySelector(".web-tree")?.innerText.includes("NOTES.md")', 'a new file');
  assert.ok(mock.state.files.has('NOTES.md'));
  await click('.web-files-tree .web-icon', 'New folder');
  await type('#web-name-input', 'drafts');
  await click('.web-name button', 'Create');
  await until('!!document.querySelector(".web-tree [title=drafts]")', 'a new folder');
  assert.equal(mock.state.files.get('drafts').kind, 'dir');
  await click('.web-tree-act', 'Rename NOTES.md');
  await type('#web-name-input', 'TODO.md');
  await click('.web-name button', 'Rename');
  await until('document.querySelector(".web-tree")?.innerText.includes("TODO.md")', 'renamed');
  assert.ok(mock.state.files.has('TODO.md') && !mock.state.files.has('NOTES.md'));
  const deleteFrom = mock.calls.length;
  await click('.web-tree-act', 'Delete TODO.md');
  await until('document.querySelector(".web-dialog")?.innerText.includes("TODO.md goes to the Recycle Bin on lab-pc.")', 'deleting asks first');
  await click('.web-dialog button', 'Cancel');
  assert.equal(mock.called('files.delete', deleteFrom).length, 0);
  await click('.web-tree-act', 'Delete TODO.md');
  await click('.web-dialog button', 'Delete');
  await until('!document.querySelector(".web-tree")?.innerText.includes("TODO.md")', 'deleted');
  assert.ok(!mock.state.files.has('TODO.md'));
  await shot('desktop-files');
  await noGreen('desktop-files');
  pass('Files: new file and folder, rename, and delete that asks first');

  // ---------------------------------------------------------------- a new agent, closing one
  await click('.web-icon', 'New agent in shop-app');
  await until('!!document.querySelector(".web-new select")', 'the new agent form');
  await type('.web-new textarea', 'Write the release notes.');
  await click('.web-new button[type=submit]');
  await until('document.querySelector(".web-agent h2")?.innerText === "Nova"', 'the new agent opens');
  const created = mock.called('session.create').at(-1).params;
  assert.equal(created.kind, 'agent'); assert.equal(created.cli, 'claude'); assert.equal(created.workspaceId, 'ws-shop'); assert.equal(created.cwd, 'C:\\work\\shop-app'); assert.equal(created.prompt, 'Write the release notes.');
  await until('[...document.querySelectorAll(".web-project")][0].innerText.includes("Nova")', 'listed under its project');
  await click('.web-icon', 'New agent in docs-site');
  await until('!!document.querySelector(".web-new select")', 'the form again');
  await click('.web-new button[type=submit]');
  await until('document.querySelector(".web-new .web-problem")?.innerText.includes("Open that workspace in SpaleStudio first")', 'a refusal is shown as said');
  pass('New agent: create.options, session.create in a project, and a refusal shown');

  await click('.web-session', 'Nova');
  await click('.web-agent-head .web-button', 'Close agent');
  await until('!!document.querySelector(".web-dialog")', 'closing asks first');
  await click('.web-dialog button', 'Close');
  await until('![...document.querySelectorAll(".web-session strong")].some((e) => e.innerText === "Nova")', 'closed and gone from the list');
  assert.equal(mock.called('session.close').length, 1);
  assert.ok(!mock.state.sessions.some((s) => s.name === 'Nova'));
  pass('Closing an agent asks first, then session.close');

  // ---------------------------------------------------------------- the link drops and comes back
  await click('.web-session', 'Max');
  await until('!!document.querySelector(".chat-transcript")', 'conversation');
  const before = mock.calls.length;
  mock.refuseConnections(true);
  mock.dropAll();
  await until('document.querySelector(".web-lost")?.innerText === "Connection lost. Trying again."', 'a plain line while the link is down');
  assert.ok(await exists('.chat-transcript'), 'what was read stays on screen');
  await delay(1500);
  mock.refuseConnections(false);
  await until('!document.querySelector(".web-lost")', 'the link comes back', 20000);
  for (let i = 0; i < 60 && !mock.called('sessions.watch', before).length; i++) await delay(50);
  assert.ok(mock.called('sessions.watch', before).length >= 1, 'watching again after the link comes back');
  assert.ok(mock.called('session.transcript', before).length >= 1, 'the open conversation is read again');
  const resend = mock.calls.length;
  await type('.asg-composer textarea', 'Still there?');
  await click('.asg-send');
  await until('document.querySelector(".chat-transcript")?.innerText.includes("Done: Still there?")', 'works again');
  assert.equal(mock.called('session.send', resend).length, 1);
  pass('The link drops: "Connection lost. Trying again." and it comes back on its own');

  // ---------------------------------------------------------------- a phone
  await size(390, 844, true);
  await reopen(`${origin}/`);
  await until('!!document.querySelector(".web-projects .web-session")', 'the kept key connects without the link');
  assert.equal(await visible('.web-side'), true);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= 390'), true, 'nothing wider than the phone');
  await shot('phone-list');
  await click('.web-session', 'Max');
  await until('!!document.querySelector(".chat-transcript")', 'the agent opens');
  assert.equal(await visible('.web-side'), false, 'the list and the agent are two screens');
  assert.equal(await visible('.web-agent .web-back'), true, 'a way back to the list');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= 390'), true);
  await shot('phone-conversation');
  await noGreen('phone-conversation');
  await click('.web-tabs button', 'Terminal');
  await until('!!document.querySelector(".web-terminal .xterm-rows")', 'the terminal on a phone');
  assert.equal(await visible('.web-terminal-line input'), true, 'a line to type into on a phone');
  assert.equal(await visible('.web-terminal-keys'), true, 'keys a phone keyboard does not have');
  await until('(() => { const s = document.querySelector(".web-terminal .xterm-screen")?.getBoundingClientRect(); return !!s && s.width <= 390 && s.width > 200; })()', 'the terminal screen is fitted to the phone');
  await shot('phone-terminal');
  await click('.web-agent .web-back');
  await until('!!document.querySelector(".web-side") && getComputedStyle(document.querySelector(".web-side")).display !== "none"', 'back to the list');
  pass('Phone width: one column, the list and the open agent as two screens, a terminal that fits');

  // ---------------------------------------------------------------- a light browser
  await size(1440, 900, false);
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await reopen(`${origin}/`);
  await until('document.documentElement.dataset.theme === "light" && !!document.querySelector(".web-session")', 'the light theme');
  await click('.web-session', 'Ivy');
  await until('!!document.querySelector(".chat-transcript")', 'conversation');
  await shot('light-conversation');
  await noGreen('light-conversation');
  await click('.web-tabs button', 'Git');
  await until('!!document.querySelector(".web-git-branch")', 'Git');
  await click('.web-change-path');
  await until('!!document.querySelector(".web-diff-line")', 'a diff');
  await shot('light-git');
  await noGreen('light-git');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  pass('A light browser gets the light theme, with nothing green');

  // ---------------------------------------------------------------- the language of that computer
  await size(1440, 900, false);
  mock.setLanguage('zh-CN');
  const zh = JSON.parse(fs.readFileSync(path.join(repo, 'src/renderer/locales/zh-CN.json'), 'utf8')).messages;
  await reopen(`${origin}/`);
  await until(`document.querySelector(".web-side-head h2")?.innerText === ${q(zh.Agents)}`, 'the page speaks the language SpaleStudio speaks there');
  assert.equal(await text('.web-state'), zh.Idle, 'a state worked out by the page');
  await click('.web-session', 'Max');
  await until(`document.querySelector(".web-tabs button")?.innerText === ${q(zh.Conversation)}`, 'the tabs');
  await click('.web-tabs button', zh.Git);
  await until('!!document.querySelector(".web-git-branch")', 'Git is read');
  assert.ok(zh['Write a message for the commit.'], 'the page\'s sentence has its translation');
  await click('.web-button', zh.Commit);
  await until(`document.querySelector(".web-git .web-problem")?.innerText === ${q(zh['Write a message for the commit.'])}`, 'a sentence set by the page is translated');
  await click('.web-threads .web-session', 'Checkout');
  const fromLead = zh['From {0} to {1}'].replace('{0}', 'Lead').replace('{1}', 'Builder');
  await until(`document.querySelector(".chat-transcript")?.innerText.includes(${q(fromLead)})`, 'who wrote to whom in a Swarm, in that language');
  assert.equal(await evaluate('document.querySelector(".asg-composer textarea").placeholder'), zh['Direct the Swarm…']);
  await evaluate('localStorage.removeItem("spale.web.language")');
  mock.setLanguage('en');
  pass('Language: the page follows language.get, with its own texts translated');

  assert.deepEqual(results.errors, [], 'no exception in the page');
  const csp = results.console.filter((line) => /Content Security Policy/i.test(line));
  assert.deepEqual(csp, [], 'nothing the link\'s Content-Security-Policy blocks');
}

main().catch((e) => { results.errors.push(String(e.stack || e)); console.error(e); process.exitCode = 1; }).finally(async () => {
  if (call) try { await call('Browser.close'); } catch { /* already gone */ }
  if (ws) ws.close();
  if (browser) { for (let i = 0; i < 40 && browser.exitCode === null; i++) await delay(100); if (browser.exitCode === null) browser.kill(); }
  if (mock) await mock.close();
  if (built) fs.rmSync(built, { recursive: true, force: true });
  fs.writeFileSync(path.join(artifact, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ checks: results.checks.length, artifact, errors: results.errors.length }));
});
