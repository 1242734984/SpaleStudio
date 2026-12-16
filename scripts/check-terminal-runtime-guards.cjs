const { makeWakeBudgetStub } = require('./wake-budget-stub.cjs');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), vm = require('node:vm');
const ts = require('typescript'), repo = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function moduleFrom(file, deps = {}) {
  const out = {};
  new Function('require', 'exports', compile(read(file)))(() => new Proxy({}, { get: (_, key) => deps[key] }), out);
  return out;
}
const moduleCache = new Map();
function localModule(file) {
  if (moduleCache.has(file)) return moduleCache.get(file);
  const out = {}; moduleCache.set(file, out);
  new Function('require', 'exports', compile(read(file)))(name => {
    let target = path.normalize(path.join(path.dirname(file), name));
    if (target.endsWith('.json')) return { default: JSON.parse(read(target)) };
    return localModule(target + '.ts');
  }, out);
  return out;
}
const { heuristicTurnEnd, createTurnEndTracker } = localModule('src/renderer/lib/pair/readiness.ts');
const { createTurnNotificationWitness } = localModule('src/renderer/lib/notify/turn-witness.ts');
const { stripAnsi } = localModule('src/shared/agent-clis.ts');
const { ownsSwarmTerminal } = moduleFrom('src/renderer/lib/swarm/session-continuity.ts');
let checks = 0;
async function check(name, run) { await run(); checks++; console.log('PASS ' + name); }
const terminal = patch => ({ id: 't1', workspaceId: 'w', name: 'Finn', type: 'agent', cliId: 'codex', resourceProvider: 'codex', historyKey: 'h1', runtimeState: 'agent', runtimeProcessId: 'process-1', isActive: true, pid: 42, ...patch });
const agent = patch => ({ id: 'a', workspaceId: 'w', label: 'Finn', agentType: 'codex', sessionId: 't1', historyKey: 'h1', status: 'idle', pid: 42, ...patch });
function monitorFixture(initial = {}, hooksActive = false) {
  let sessions = [terminal(initial)], cleanup, data, exit, input, hook, serial = 0, now = 0;
  const hookListeners = new Set();
  const hookSnapshot = () => ({ available: true, nodeAvailable: true, listener: { listening: hooksActive }, providers: [{ id: 'codex', cliAvailable: true, configuration: hooksActive ? 'current' : 'missing' }] });
  const subscribers = new Set(), timers = new Map(), writes = [], notices = [], witness = { outputs: 0, observes: 0, forgets: 0, clears: 0 };
  const later = (fn, delay) => { const id = ++serial; timers.set(id, { fn, at: now + delay, delay }); return id; };
  const cancel = id => timers.delete(id);
  const store = { getState: () => ({ sessions }), subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn); } };
  const deps = {
    useEffect: fn => { cleanup = fn(); }, useTerminalStore: store,
    writeTerminal: (...args) => writes.push(args),
    getHookAddonSnapshot: hookSnapshot, loadHookAddons: async () => hookSnapshot(),
    subscribeHookAddons: fn => { hookListeners.add(fn); return () => hookListeners.delete(fn); },
    useNotificationStore: { getState: () => ({ clearPrompts: () => witness.clears++ }) },
    useRunnerStore: { getState: () => ({ markTaskDone() {} }) },
    useEnhancedWorkspaceStore: { getState: () => ({ currentWorkspaceId: 'w' }) },
    providerForSession: id => sessions.find(s => s.id === id)?.cliId,
    swarmAgentForSession: () => undefined, permissionScreen: () => null,
    getAgentCli: () => ({ name: 'Codex' }), stripAnsi,
    createTurnNotificationWitness, onTerminalInput: fn => { input = fn; return () => {}; },
    permissionPatternFor: () => /PERMISSION/, promptForTail: value => /PERMISSION/.test(value) ? { kind: 'permission', question: 'Fixture approval', options: [] } : null,
    CLAUDE_QUESTION_RE: /(?!)/, claudeQuestion: () => undefined,
    pickAutoAcceptOption: () => ({ keys: 'fixture-yes' }), heuristicTurnEnd,
    permissionWitnesses: { output: () => witness.outputs++, observe: () => { witness.observes++; return 'prompt-' + witness.observes; }, forget: () => witness.forgets++ },
    oneLine: x => x, spaceAskPhrase: () => ({ kind: 'needs-input', predicate: 'needs approval' }),
    spaceFinishedPhrase: () => ({ kind: 'done', predicate: 'is ready' }), raise: value => notices.push(value),
  };
  const out = {};
  new Function('require', 'exports', 'window', 'setTimeout', 'clearTimeout', compile(read('src/renderer/hooks/useAgentMonitor.ts')))(
    () => new Proxy({}, { get: (_, key) => deps[key] }), out,
    { spalestudio: {
      claudeHooksState: async () => ({ installed: hooksActive, listening: hooksActive }),
      addonsHooksStatus: async () => ({ available: true, nodeAvailable: true, listener: { listening: hooksActive }, providers: [{ id: 'codex', cliAvailable: true, configuration: hooksActive ? 'current' : 'missing' }] }),
      onClaudeHookEvent: fn => { hook = fn; return () => {}; },
      onTerminalData: fn => { data = fn; return () => {}; }, onTerminalExit: fn => { exit = fn; return () => {}; }, terminalWrite: (...args) => writes.push(args) } }, later, cancel,
  );
  out.useAgentMonitor();
  return {
    writes, notices, witness, timers,
    hookStatus: active => { hooksActive = active; for (const fn of hookListeners) fn(); },
    data: value => data('t1', value), input: value => input?.('t1', value),
    hook: event => hook({ agentId: 't1.stamp', event: { cli: 'codex', ...event } }),
    patch: patch => { sessions = sessions.map(s => ({ ...s, ...patch })); for (const fn of subscribers) fn({ sessions }); },
    remove: () => { sessions = []; for (const fn of subscribers) fn({ sessions }); },
    add: value => { sessions = [value]; for (const fn of subscribers) fn({ sessions }); },
    tick: duration => { const end = now + duration; while (true) { const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].fn(); } now = end; },
    callback: delay => [...timers.values()].find(t => t.delay === delay)?.fn,
    close: () => cleanup(), exit: () => exit('t1', 0),
  };
}
function extract(name) {
  const file = 'src/renderer/lib/swarm/controller.ts', sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  let found; const visit = node => { if (ts.isMethodDeclaration(node) && node.name?.getText(sf) === name) found = node; ts.forEachChild(node, visit); }; visit(sf);
  assert.ok(found, name); return found.getText(sf).replace(/^private\s+/, '');
}
function controllerFixture(patch = {}) {
  let current = terminal(patch), currentAgent = agent(), changeProbe, changeAdmission, changePaste;
  const calls = { probes: 0, admissions: 0, pastes: 0, writes: 0, retires: 0, spawns: 0, processChecks: 0, strikes: 0 };
  const sandbox = {
    console, AbortController, Map, Set, ownsSwarmTerminal,
    wakeBudget: makeWakeBudgetStub(), swarmScopeId: (ws) => 'scope-' + ws,
    useTerminalStore: { getState: () => ({ sessions: current ? [current] : [] }) },
    useSwarmStore: { getState: () => ({ updateAgent() {}, setMessageDelivery() {} }) },
    awaitingPermissionMenu: () => false, isRespawnOnMailEnabled: () => true, terminalComposerHasDraft: () => false, terminalInstances: new Map(), key: label => label.toLowerCase(), emitSwarmEvent() {}, swarmDebug() {}, automaticSwarmDeliveryAllowed: () => true, automaticSwarmProgressAllowed: () => true, loadSwarmPermissions: async () => {},
    createTerminalExecutionIntent:(kind,text,operatorPrefix)=>({requestId:"fixture-request",kind,text,operatorPrefix}),cancelTerminalExecutionIntent:async()=>{},
    tryTerminalExecutionIntent: async () => { calls.admissions++; changeAdmission?.(); return { ok: true }; },
    pasteInstruction: async (_id, _pid, _line, options) => { calls.pastes++; changePaste?.(); if (!options.canWrite()) return 'skipped'; calls.writes++; return 'written'; },
  };
  vm.createContext(sandbox);
  vm.runInContext(compile('globalThis.methods = {' + ['typeAtAgent', 'wakeAgent', 'onHeartbeatStale', 'flushHeldPastes', 'retireDeadCli', 'scopeOf', 'currentFor', 'budgetAnswerLive'].map(extract).join(',') + '};'), sandbox);
  const record = { workspaceId: 'w', status: 'active', agents: [currentAgent], tasks: currentAgent.currentTaskId ? [{ id: currentAgent.currentTaskId, goalId: 'g', title: 'Fixture task', status: 'assigned', ownerAgentLabel: currentAgent.label, notes: [], createdAt: 0, updatedAt: 0 }] : [] };
  const c = {
    ...sandbox.methods, agent: () => currentAgent, swarm: () => record, waking: new Set(), wakeAborts: new Map(), halted: new Set(), watchOnly: new Set(), stopping: new Set(), launching: new Set(), heldPastes: new Map(), yieldBusy: new Set(), parkedInputWitness: new Map(), freshLines: new Set(), noteWakeSkip: () => false, countWake() {}, canWake: () => true, suppress() {}, reconcileRunningScheduling() {}, catchUpWakeText: () => 'catch up', automaticAllowed: () => true, unreadMailNames: async () => undefined, wokenMailBatch: new Map(),
    witnessProbe: { probe: async () => { calls.probes++; changeProbe?.(); return 'ready'; } }, menuTails: { tail: () => '', witnessed: () => true },
    cliGone: async () => { calls.processChecks++; return false; }, policyFor: () => ({ stuckStrikes: { get: () => 0, set: () => calls.strikes++, delete() {} } }),
    reengage: () => calls.spawns++, continueMission() {},
  };
  return { calls, c, get agent() { return currentAgent; }, patch: value => { current = { ...current, ...value }; }, agentPatch: value => { currentAgent = { ...currentAgent, ...value }; },
    onProbe: fn => { changeProbe = fn; }, onAdmission: fn => { changeAdmission = fn; }, onPaste: fn => { changePaste = fn; } };
}
(async () => {
  const output = f => {
    f.data('Updated the requested source file.\n');
    f.data('Validated the requested behavior.\n');
    f.data('All relevant checks passed.\n\u203a \n');
    f.tick(2500);
  };
  await check('idle ANSI redraws never count as generated output', () => {
    const tracker = createTurnEndTracker();
    for (let i = 0; i < 3; i++) tracker.feed('\x1b[?25l\x1b[2K\r\u203a \r\x1b[?25h');
    assert.equal(tracker.sample('codex', false).bigChunks, 0);
    assert.equal(heuristicTurnEnd(tracker.sample('codex', false)), false);
  });
  await check('full previous-response redraw without submitted input never notifies', () => {
    const f = monitorFixture(); output(f); output(f); assert.equal(f.notices.length, 0); f.close();
  });
  await check('real submission and apparent completion output never infer a finished turn', () => {
    const f = monitorFixture(); f.input('Fix the bug\r'); output(f); assert.equal(f.notices.length, 0);
    output(f); assert.equal(f.notices.length, 0);
    f.input('Check the next task\r'); output(f); assert.equal(f.notices.length, 0); f.close();
  });
  await check('empty Enter, erased input and cancelled turns never arm a completion', () => {
    const f = monitorFixture();
    for (const input of ['\r', '  \r', 'x\x7f\r', 'draft\x15\r', 'draft\x17\r', 'draft\x0b\r', 'draft\x1b[D\r', 'work\r\x03', 'work\r\x1b', '/status\r']) { f.input(input); output(f); }
    assert.equal(f.notices.length, 0); f.close();
  });
  await check('submitted multiline paste cannot turn terminal output into a completion notice', () => {
    const f = monitorFixture(); f.input('\x1b[200~line one\nline two\n\x1b[201~'); output(f);
    assert.equal(f.notices.length, 0); f.input('\r'); output(f); assert.equal(f.notices.length, 0); f.close();
  });
  await check('a verified native completion consumes the fallback witness', () => {
    const f = monitorFixture(); f.input('Fix the bug\r'); f.hook({ hook_event_name: 'Stop' }); output(f);
    assert.equal(f.notices.length, 0); f.close();
  });
  await check('interrupted hook clears a submitted task', () => {
    const f = monitorFixture(); f.input('Fix the bug\r'); f.hook({ hook_event_name: 'Interrupt' }); output(f);
    assert.equal(f.notices.length, 0); f.close();
  });
  await check('other archives and child hooks cannot emit completion through the PTY monitor', () => {
    const f = monitorFixture({ archiveId: 'current' }); f.input('Fix the bug\r');
    f.hook({ hook_event_name: 'Stop', spale_archive_id: 'old' });
    f.hook({ hook_event_name: 'Stop' });
    f.hook({ hook_event_name: 'Stop', parent_session_id: 'child-parent' });
    output(f); assert.equal(f.notices.length, 0); f.close();
  });
  await check('Codex with native completion hooks never emits a second fallback notice', async () => {
    const f = monitorFixture({}, true); await Promise.resolve(); f.input('Fix the bug\r'); output(f);
    assert.equal(f.notices.length, 0); f.close();
  });
  await check('hook availability changes never enable heuristic completion notifications', async () => {
    const f = monitorFixture({}, true); await Promise.resolve();
    f.hookStatus(false); await Promise.resolve(); f.input('Fix the bug\r'); output(f); assert.equal(f.notices.length, 0);
    f.hookStatus(true); await Promise.resolve(); f.input('Check next\r'); output(f); assert.equal(f.notices.length, 0); f.close();
  });
  await check('process replacement clears a submitted turn witness', () => {
    const f = monitorFixture(); f.input('Fix the bug\r'); f.patch({ runtimeProcessId: 'next' }); output(f);
    assert.equal(f.notices.length, 0); f.close();
  });
  await check('permission choices cannot create a new task witness', () => {
    const witness = createTurnNotificationWitness(); witness.input('1\r', true); assert.equal(witness.finish(), false);
    witness.input('real task\r'); witness.input('1\r', true); assert.equal(witness.finish(), true);
    for (const cancel of ['\x03', '\x1b']) { witness.input('real task\r'); witness.input(cancel, true); assert.equal(witness.finish(), false); }
  });
  await check('durable provider ownership preserves legacy and unknown startup terminals', () => {
    assert.equal(ownsSwarmTerminal('w', agent(), terminal()), true);
    assert.equal(ownsSwarmTerminal('w', agent(), terminal({ type: 'terminal', runtimeState: undefined, runtimeProcessId: undefined, cliId: undefined })), true);
    assert.equal(ownsSwarmTerminal('w', agent(), terminal({ runtimeState: 'unknown' })), true);
  });
  for (const patch of [{ runtimeState: 'shell' }, { runtimeState: 'ended' }, { cliId: 'claude' }, { historyKey: 'other' }, { historyBindingValid: false }]) await check('ownership rejects ' + JSON.stringify(patch), () => {
    assert.equal(ownsSwarmTerminal('w', agent(), terminal(patch)), false);
  });
  await check('confirmed shell output never activates permission or idle handling', () => {
    const f = monitorFixture({ runtimeState: 'shell' }); f.data('Claude PERMISSION'); f.tick(10000);
    assert.equal(f.witness.outputs, 0); assert.equal(f.notices.length, 0); assert.equal(f.writes.length, 0); assert.equal(f.timers.size, 0); f.close();
  });
  await check('agent-to-shell transition clears prompts and invalidates a late callback', () => {
    const f = monitorFixture({ autoAccept: true }); f.data('PERMISSION'); const late = f.callback(500); f.patch({ runtimeState: 'shell', type: 'terminal' }); late(); f.tick(10000);
    assert.equal(f.witness.observes, 0); assert.equal(f.notices.length, 0); assert.equal(f.writes.length, 0); assert.ok(f.witness.clears > 0); f.close();
  });
  for (const patch of [{ runtimeProcessId: 'process-2' }, { archiveId: 'new-archive' }, { pid: 999 }, { cliId: 'claude' }, { type: 'terminal' }]) await check('monitor resets permission state on ' + JSON.stringify(patch), () => {
    const f = monitorFixture(); f.data('PERMISSION'); const late = f.callback(500); f.patch(patch); late(); f.data('fresh output'); f.tick(500);
    assert.equal(f.witness.observes, 0); assert.equal(f.notices.length, 0); assert.equal(f.writes.length, 0); f.close();
  });
  await check('replacement agent gets a fresh auto-accept startup delay', () => {
    const f = monitorFixture({ autoAccept: true }); f.data('initial output'); f.tick(4000); f.notices.length = 0;
    f.patch({ runtimeProcessId: 'process-2' }); f.data('PERMISSION'); f.tick(500);
    assert.equal(f.writes.length, 0); assert.equal(f.notices.length, 1);
    f.tick(3500); f.data('PERMISSION'); f.tick(500); assert.equal(f.writes.length, 1); f.close();
  });
  await check('old idle callback cannot announce completion for a replacement process', () => {
    const f = monitorFixture(); f.data('old generated output'); const late = f.callback(2500); f.patch({ runtimeProcessId: 'process-2' }); late(); assert.equal(f.notices.length, 0); f.close();
  });
  await check('removed and reused terminal IDs invalidate callbacks even with identical metadata', () => {
    const f = monitorFixture(); f.data('PERMISSION'); const late = f.callback(500); f.remove(); f.add(terminal()); late(); assert.equal(f.witness.observes, 0); f.close();
  });
  await check('monitor cleanup invalidates timers already queued by the event loop', () => {
    const f = monitorFixture(); f.data('PERMISSION'); const late = f.callback(500); f.close(); late(); assert.equal(f.witness.observes, 0); assert.equal(f.timers.size, 0);
  });
  for (const patch of [{ runtimeState: 'shell' }, { runtimeState: 'ended' }, { cliId: 'claude' }, { historyBindingValid: false }]) await check('Swarm holds changed runtime before probe or admission ' + JSON.stringify(patch), async () => {
    const f = controllerFixture(patch); assert.equal(await f.c.typeAtAgent(f.agent, 'fixture instruction', true), 'held');
    assert.equal(f.calls.probes + f.calls.admissions + f.calls.pastes, 0);
  });
  await check('unchanged owned agent still receives its instruction', async () => {
    const f = controllerFixture(); assert.equal(await f.c.typeAtAgent(f.agent, 'fixture instruction', true), 'written'); assert.equal(f.calls.writes, 1);
  });
  await check('process replacement during probe stops before the paste', async () => {
    const f = controllerFixture(); f.onProbe(() => f.patch({ runtimeProcessId: 'process-2' })); assert.equal(await f.c.typeAtAgent(f.agent, 'fixture instruction'), 'held'); assert.equal(f.calls.pastes, 0);
  });
  await check('shell transition during admission stops before paste', async () => {
    const f = controllerFixture(); f.onAdmission(() => f.patch({ runtimeState: 'shell' })); assert.equal(await f.c.typeAtAgent(f.agent, 'fixture instruction'), 'held'); assert.equal(f.calls.pastes, 0);
  });
  await check('canWrite rejects late replacement and held mail never auto-respawns its shell', async () => {
    const f = controllerFixture(); f.agentPatch({ status: 'done' }); f.onPaste(() => f.patch({ runtimeState: 'shell' }));
    f.c.heldPastes.set('w', [{ agentId: 'a', line: 'fixture instruction' }]); await f.c.flushHeldPastes();
    assert.equal(f.calls.writes, 0); assert.equal(f.calls.spawns, 0); assert.equal(f.c.heldPastes.get('w').length, 1);
  });
  await check('automatic wake and stale heartbeat leave a confirmed shell untouched', async () => {
    const f = controllerFixture({ runtimeState: 'shell' }); f.agentPatch({ currentTaskId: 'task-1' });
    assert.equal(await f.c.wakeAgent('w', f.agent, 'fixture wake'), false); await f.c.onHeartbeatStale('w', 'a'); await f.c.retireDeadCli('w', f.agent);
    assert.equal(f.calls.processChecks + f.calls.probes + f.calls.pastes + f.calls.strikes + f.calls.spawns, 0);
  });
  console.log(`Runtime identity safety: ${checks} checks passed; no native process, terminal, or provider was contacted.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
