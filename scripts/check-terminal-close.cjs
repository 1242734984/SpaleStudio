const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { createStore } = require('zustand/vanilla');
const root = path.resolve(__dirname, '..');
const notices = [];
const toast = createStore(() => ({ addToast: (...args) => notices.push(args) }));
const timers = new Map(); let nextTimer = 0;
const closed = [], writes = [];
const nativePending = new Map();
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const exits = new Set();
const native = {
  onTerminalExit(cb) { exits.add(cb); return () => exits.delete(cb); },
  terminalClose(id) { closed.push(id); return nativePending.get(id)?.promise; },
  terminalWrite(id, data) { writes.push([id, data]); if (writes.length === 1) throw Error('synchronous write failure'); return Promise.reject(Error('async write failure')); },
};
const modules = {
  zustand: { create: init => createStore(init) },
  './toast-store': { useToastStore: toast },
  '../lib/terminal-history': { forgetTerminalArchive() {} },
  '../lib/terminal-io': { terminalArchiveId() {}, endTerminalIO() {} },
  '../lib/agent-session-input': { forgetAgentGuiRequest() {} },
  '../lib/swarm/agent-focus': { forgetTerminalLines() {} },
  '../lib/memory/capture': { captureMemory() {} },
  '../lib/terminal-input': { writeTerminal: (id, data) => native.terminalWrite(id, data) },
  '../lib/terminal-names': { terminalNamedLike: () => undefined },
  '../lib/agent-screen': { forgetAgentScreen() {} },
};
function load(file) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, {
    exports, console: { ...console, error() {} },
    queueMicrotask, window: { spalestudio: native, clearTimeout(id) { timers.delete(id); }, setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; } },
    require(name) { assert(name in modules, 'Unmocked dependency ' + name); return modules[name]; },
  }, { filename: file });
  return exports;
}
const pending = modules['../lib/terminal-close'] = load('src/renderer/lib/terminal-close.ts');
const terminal = load('src/renderer/stores/terminal-store.ts').useTerminalStore;
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const tick = async ms => { for (const [id, timer] of [...timers]) if (timer.ms <= ms) { timers.delete(id); timer.fn(); } await flush(); };
let checks = 0;
function check(name, fn) { fn(); checks++; console.log('ok  ' + name); }
async function main() {
  const first = deferred(), second = deferred(), late = deferred();
  let invoked = 0;
  const firstTask = pending.trackTerminalClose('first', () => { invoked++; return first.promise; });
  const duplicate = pending.trackTerminalClose('first', () => { throw Error('must not run'); });
  const secondTask = pending.trackTerminalClose('second', () => second.promise);
  const handled = secondTask.catch(() => {});
  check('close is registered synchronously before callbacks/store removal', () => { assert(pending.hasPendingTerminalClose('first')); assert.equal(invoked, 0); assert.equal(firstTask, duplicate); });
  let finished = false;
  const waiting = pending.awaitPendingTerminalCloses().then(() => { finished = true; });
  await flush(); first.resolve(); await flush();
  check('reopen waits for every asynchronous close, not only the first', () => { assert.equal(invoked, 1); assert.equal(finished, false); assert(!pending.hasPendingTerminalClose('first')); });
  const lateTask = pending.trackTerminalClose('late', () => late.promise);
  second.reject(Error('archive flush failed')); await handled; await flush();
  check('failed close settles without skipping a newly registered close', () => { assert(!pending.hasPendingTerminalClose('second')); assert(pending.hasPendingTerminalClose('late')); assert.equal(finished, false); });
  late.resolve(); await lateTask; await waiting;
  check('finished close records are released and the waiter completes', () => { assert.equal(finished, true); assert(!pending.hasPendingTerminalClose('late')); });
  await pending.trackTerminalClose('throwing', () => { throw Error('sync IPC failure'); }).catch(() => {});
  await pending.awaitPendingTerminalCloses();
  check('synchronous IPC errors also release pending entries', () => assert(!pending.hasPendingTerminalClose('throwing')));

  const agent = { id: 'agent', type: 'agent', name: 'Agent', cwd: 'C:/fixture', shell: 'cmd' };
  const plain = { ...agent, id: 'plain', type: 'terminal', name: 'Shell' };
  terminal.setState({ sessions: [agent, plain], activeId: 'agent' });
  nativePending.set('agent', deferred()); nativePending.set('plain', deferred());
  let registeredAtRemoval = false;
  const off = terminal.subscribe((state, previous) => {
    if (previous.sessions.some(s => s.id === 'agent') && !state.sessions.some(s => s.id === 'agent')) registeredAtRemoval = pending.hasPendingTerminalClose('agent');
  });
  terminal.getState().removeSession('agent');
  terminal.getState().removeSession('plain');
  let restored = false;
  const reopen = pending.awaitPendingTerminalCloses().then(() => { restored = true; });
  await flush();
  check('actual removal registers both closes before hiding their tiles', () => { assert(registeredAtRemoval); assert(pending.hasPendingTerminalClose('plain')); assert.equal(terminal.getState().sessions.length, 0); });
  check('plain close starts immediately while agent retains its exit grace', () => { assert.deepEqual(closed, ['plain']); assert.deepEqual(writes, [['agent', '\x03']]); assert.equal(restored, false); });
  nativePending.get('plain').resolve(); await tick(250);
  check('both Ctrl-C attempts happen despite sync/async write failures', () => { assert.equal(writes.length, 2); assert.equal(restored, false); assert.deepEqual(closed, ['plain']); });
  await tick(1200);
  check('agent native close is still requested after the full grace', () => { assert.deepEqual(closed, ['plain', 'agent']); assert.equal(restored, false); });
  nativePending.get('agent').reject(Error('archive flush timeout'));
  await reopen; await flush();
  check('native close error is reported and cannot strand future reopen', () => { assert.equal(restored, true); assert.equal(notices.length, 1); assert(notices[0][1].includes('archive flush timeout')); assert(!pending.hasPendingTerminalClose('agent')); });
  off();
  const retained = { ...plain, id: 'awaited', name: 'Awaited shell' };
  terminal.setState({ sessions: [retained], activeId: retained.id });
  nativePending.set(retained.id, deferred());
  const firstClose = terminal.getState().closeSessionAndWait(retained.id);
  const failureHandled = firstClose.catch(error => error.message);
  await flush();
  check('workspace close keeps the tile until native acknowledgement', () => assert.equal(terminal.getState().sessions[0].id, retained.id));
  nativePending.get(retained.id).reject(Error('native did not stop'));
  assert.equal(await failureHandled, 'native did not stop');
  check('failed awaited close preserves terminal and permits retry', () => { assert.equal(terminal.getState().sessions[0].id, retained.id); assert(!pending.hasPendingTerminalClose(retained.id)); });
  nativePending.set(retained.id, deferred());
  const retry = terminal.getState().closeSessionAndWait(retained.id);
  await flush(); nativePending.get(retained.id).resolve(); await retry; await flush();
  check('acknowledged retry removes tile without a duplicate native close', () => { assert.equal(terminal.getState().sessions.length, 0); assert.equal(closed.filter(id => id === retained.id).length, 2); });

  const batchA = { ...agent, id: 'batch-a', createdAt: 1, workspaceId: 'space-a' };
  const batchB = { ...agent, id: 'batch-b', createdAt: 2, workspaceId: 'space-a' };
  const foreign = { ...plain, id: 'foreign', createdAt: 3, workspaceId: 'space-b' };
  const chat = { ...agent, id: 'chat-owned', createdAt: 4, chatOwned: true };
  terminal.setState({ sessions: [batchA, batchB, foreign, chat], activeId: batchA.id });
  nativePending.set(batchA.id, deferred()); nativePending.set(batchB.id, deferred());
  const visibleStates = [];
  const offBatch = terminal.subscribe((state, before) => { if (state.sessions !== before.sessions) visibleStates.push(state.sessions.map(s => s.id)); });
  const closedBefore = closed.length;
  const together = terminal.getState().closeSessionsAndWait([batchA.id, batchB.id, batchA.id, chat.id]);
  await flush();
  check('workspace batch synchronously registers every owned close and excludes Chat', () => {
    assert(pending.hasPendingTerminalClose(batchA.id)); assert(pending.hasPendingTerminalClose(batchB.id));
    assert(!pending.hasPendingTerminalClose(chat.id)); assert(!pending.hasPendingTerminalClose(foreign.id));
  });
  await tick(1200);
  check('all agent PTYs begin closing after one shared grace interval', () => {
    assert.deepEqual(closed.slice(closedBefore), [batchA.id, batchB.id]);
  });
  nativePending.get(batchA.id).resolve(); await flush();
  check('early native acknowledgement does not remove one tile or resize the other', () => {
    assert.equal(visibleStates.length, 0); assert.equal(terminal.getState().sessions.length, 4);
  });
  nativePending.get(batchB.id).resolve(); await together;
  check('both acknowledged tiles leave in one store and grid commit', () => {
    assert.equal(visibleStates.length, 1); assert.deepEqual(visibleStates[0], [foreign.id, chat.id]);
    assert.equal(closed.slice(closedBefore).length, 2);
  });
  offBatch();

  const leaves = { ...agent, id: 'leaves', createdAt: 41, workspaceId: 'space-a' };
  const stays = { ...agent, id: 'stays', createdAt: 42, workspaceId: 'space-a' };
  terminal.setState({ sessions: [leaves, stays], activeId: leaves.id });
  const beforeExit = closed.length, writesBefore = writes.length;
  const quick = terminal.getState().closeSessionsAndWait([leaves.id, stays.id]);
  await flush(); for (const cb of [...exits]) cb(leaves.id, 0); await flush();
  check('an agent that left is closed at once, without the rest of its grace', () => { assert.deepEqual(closed.slice(beforeExit), [leaves.id]); });
  await tick(250);
  check('and gets no second Ctrl-C; one that stayed does', () => { assert.deepEqual(writes.slice(writesBefore).map(w => w[0]).sort(), [leaves.id, stays.id, stays.id]); });
  await tick(1200); await quick;
  check('one that stayed is closed after the full grace, and nothing listens on', () => { assert.deepEqual(closed.slice(beforeExit), [leaves.id, stays.id]); assert.equal(exits.size, 0); });

  const batchGood = { ...plain, id: 'batch-good', createdAt: 5 };
  const batchFailed = { ...plain, id: 'batch-failed', createdAt: 6 };
  terminal.setState({ sessions: [batchGood, batchFailed, foreign], activeId: batchGood.id });
  nativePending.set(batchGood.id, deferred()); nativePending.set(batchFailed.id, deferred());
  const partialClose = terminal.getState().closeSessionsAndWait([batchGood.id, batchFailed.id]).catch(e => e.message);
  await flush(); nativePending.get(batchFailed.id).reject(Error('native still active')); await flush();
  check('one rejected close still waits for the other acknowledgement', () => assert.equal(terminal.getState().sessions.length, 3));
  nativePending.get(batchGood.id).resolve();
  assert.equal(await partialClose, 'native still active');
  check('failed batch retains only the failed terminal and unrelated workspace', () => {
    assert.deepEqual(terminal.getState().sessions.map(s => s.id), [batchFailed.id, foreign.id]);
  });
  nativePending.set(batchFailed.id, deferred());
  const retryBatch = terminal.getState().closeSessionsAndWait([batchFailed.id]);
  await flush(); nativePending.get(batchFailed.id).resolve(); await retryBatch;
  check('failed batch can retry without closing a successful or foreign terminal twice', () => {
    assert.equal(closed.filter(id => id === batchGood.id).length, 1);
    assert.equal(closed.filter(id => id === batchFailed.id).length, 2);
    assert(!closed.includes(foreign.id));
  });
  const original = { ...plain, id: 'reused', createdAt: 7 };
  terminal.setState({ sessions: [original], activeId: original.id });
  nativePending.set(original.id, deferred());
  const oldClose = terminal.getState().closeSessionsAndWait([original.id]);
  await flush();
  const replacement = { ...original, createdAt: 8, workspaceId: 'replacement-space' };
  terminal.setState({ sessions: [replacement] });
  nativePending.get(original.id).resolve(); await oldClose;
  check('old batch acknowledgement cannot erase a replacement with the same runtime id', () => assert.equal(terminal.getState().sessions[0], replacement));

  terminal.setState({ sessions: [original], activeId: original.id });
  nativePending.set(original.id, deferred());
  const singleOldClose = terminal.getState().closeSessionAndWait(original.id);
  await flush(); terminal.setState({ sessions: [replacement] });
  nativePending.get(original.id).resolve(); await singleOldClose;
  check('single awaited close also preserves a replacement generation', () => assert.equal(terminal.getState().sessions[0], replacement));
  terminal.setState({ sessions: [batchA, batchB, foreign], activeId: batchA.id });
  let acknowledgedCommits = 0;
  const offAck = terminal.subscribe((state, before) => { if (state.sessions !== before.sessions) acknowledgedCommits++; });
  const closeCount = closed.length;
  terminal.getState().removeStoppedSessions([batchA, batchB]);
  check('controller-acknowledged removals use one grid commit without another native close', () => {
    assert.equal(acknowledgedCommits, 1); assert.deepEqual(terminal.getState().sessions.map(s => s.id), [foreign.id]);
    assert.equal(closed.length, closeCount);
  });
  offAck();
  console.log(`${checks} terminal close lifecycle checks passed (real store, fake timers/native boundary).`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
