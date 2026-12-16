const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
function store(initial) {
  let state; const listeners = new Set();
  const api = { getState: () => state, setState: (next) => { const prev = state; state = { ...state, ...(typeof next === 'function' ? next(state) : next) }; for (const f of listeners) f(state, prev); }, subscribe: (f) => { listeners.add(f); return () => listeners.delete(f); } };
  state = typeof initial === 'function' ? initial(api.setState, api.getState) : initial;
  return api;
}
const storage = new Map(), recoveries = new Map(); let saved;
const context = { console, TextEncoder, Date, Math, Map, Set, Promise, queueMicrotask, Event, CustomEvent, AbortController, DOMException, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, crypto: require('node:crypto').webcrypto,
  localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
  window: { spalestudio: { setWindowTitle() {}, projectCurrentSet: async () => {}, projectLoadSession: async id => recoveries.get(id) ?? null, projectSaveSession: v => { saved = v; recoveries.set(v.metadata.id, v); return Promise.resolve(true); } }, dispatchEvent() {} },
};
const terminal = store({ sessions: [], layout: null, activeId: null, minimizedIds: new Set() });
const dock = store({ model: { getNodeById: () => undefined, getMaximizedTabset: () => null, visitNodes() {} }, bump() {} });
const floating = store({ floatingPanels: {} });
const toast = store({ addToast() {} });
const destination = store({ open: null, show: k => destination.setState({ open: k }), land: () => destination.setState({ open: 'dashboard' }), close: () => destination.setState({ open: null }), toggle() {} });
let project, enhanced;
const cache = new Map();
function load(rel) {
  if (cache.has(rel)) return cache.get(rel);
  const source = fs.readFileSync(path.join(root, rel), 'utf8').replaceAll('import.meta.env?.DEV', 'false').replaceAll('import.meta.hot', 'undefined');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {}; cache.set(rel, exports);
  const requireFixture = id => {
    if (id.endsWith('/workspace-panel-model')) return load('src/renderer/lib/workspace-panel-model.ts');
    if (id.endsWith('/tool-windows')) return load('src/renderer/lib/tool-windows.ts');
    if (id === 'zustand') return { create: init => store(init) };
    if (id === 'flexlayout-react') return { Actions: {} };
    if (id === '../lib/memory/close-guards') return { rebindMemoryCloseGuards() {} };
    if (id.endsWith('/right-panel/right-panel-store')) return { openEmulatorPanel() {} };
    if (id.endsWith('/right-panel-owners')) return { confirmAllRightPanelClose: async () => true, runAllRightPanelCleanup: async () => true, consumeRightPanelCloseApproval: () => true, confirmRightPanelClose: async () => true, runRightPanelCleanup: async () => true };
    if (id.endsWith('/project-store') || id === './project-store') return { useProjectStore: project };
    if (id.endsWith('/enhanced-workspace-store') || id === './enhanced-workspace-store') return { useEnhancedWorkspaceStore: enhanced };
    if (id.endsWith('/terminal-store') || id === './terminal-store') return { useTerminalStore: terminal, terminalSerializeAddons: new Map() };
    if (id === './dock-store') return { useDockStore: dock };
    if (id === './destination-store' || id.endsWith('/destination-store')) return { useDestinationStore: destination };
    if (id === './floating-store') return { useFloatingStore: floating, dockProjectFloatingPanels: async () => [] };
    if (id === './open-workspaces-store') return { suspendRowTrackingKeepingRows: fn => rowsModule.suspendRowTrackingKeepingRows(fn) };
    if (id === './toast-store') return { useToastStore: toast };
    if (id.includes('terminal-io')) return { terminalArchiveId: () => null };
    if (id.endsWith('/workspace-terminal-history')) return load('src/renderer/lib/workspace-terminal-history.ts');
    if (id.endsWith('/shared/entity-names')) return load('src/shared/entity-names.ts');
    if (id.endsWith('/entity-isolation')) return load('src/renderer/lib/entity-isolation.ts');
    if (id === './empty-workspaces-rules') return load('src/renderer/stores/empty-workspaces-rules.ts');
    if (id.includes('terminal-history')) return { retainedTerminalArchive: () => null };
    if (id.includes('UnsavedChangesDialog')) return { confirmUnsavedChanges: async () => true };
    if (id.includes('shared/types')) return { SPV_MAGIC: 'SPALE', SPV_FORMAT_VERSION: 1 };
    if (id.endsWith('/tool-windows')) return load('src/renderer/lib/tool-windows.ts');
    if (id.endsWith('/space-stage-store')) return load('src/renderer/stores/space-stage-store.ts');
    if (id.endsWith('/space-setup-drafts')) return load('src/renderer/lib/space-setup-drafts.ts');
    if (id === './shell-count' || id === './powershell') return load('src/renderer/lib/' + id.slice(2) + '.ts');
    if (id.endsWith('/wizard-drafts')) return load('src/renderer/lib/wizard-drafts.ts');
    if (id === './sidebar-rows') return load('src/renderer/stores/sidebar-rows.ts');
    if (id.endsWith('/swarm-popout-state')) return { swarmPoppedOutElsewhere: () => false, useSwarmPopoutStore: { getState: () => ({ popout: null, opening: false }), subscribe: () => () => {} } };
    if (id.endsWith('/project-workspace-restore')) return load('src/renderer/lib/project-workspace-restore.ts');
    throw Error(`Unmocked boundary ${id} in ${rel}`);
  };
  vm.runInNewContext(`(function(require,exports){${js}\n})`, context, { filename: rel })(requireFixture, exports);
  return exports;
}
project = load('src/renderer/stores/project-store.ts').useProjectStore;
const { terminalCompositionKey, buildTerminalConfigs } = load('src/renderer/stores/project-store.ts');
const composition = Array.from({length:4}, (_,i) => ({id:'same-pane-'+i,name:i===0?'Kai':'Agent '+i,cwd:'D:/fixture',type:'agent',cliId:'codex',historyKey:'history-'+i}));
const replacement = composition.map((s,i)=>i===3?{...s,cliId:'opencode',name:'Kai'}:s);
assert.notEqual(terminalCompositionKey(composition),terminalCompositionKey(replacement),'same pane provider change marks a different persisted composition');
assert.equal(terminalCompositionKey(composition),terminalCompositionKey(composition.map(s=>({...s,runtimeProcessId:'poll-only',isActive:true}))),'polling alone does not dirty composition');
assert.deepEqual(Array.from(buildTerminalConfigs(replacement),s=>s.cliId),['codex','codex','codex','opencode'],'three Codex plus one OpenCode survives serialization, including equal names');
assert.equal(buildTerminalConfigs(replacement).length,4);
const rawCloseProject = project.getState().closeProject;
project.setState({ currentProject: { metadata: { id: 'initial', name: 'initial' } } });
enhanced = load('src/renderer/stores/enhanced-workspace-store.ts').useEnhancedWorkspaceStore;
const rowsModule = load('src/renderer/stores/open-workspaces-store.ts');
const rows = rowsModule.useOpenWorkspacesStore;
let failures = 0;
function check(name, fn) { try { fn(); console.log(`PASS ${name}`); } catch (e) { failures++; console.error(`FAIL ${name}: ${e.message}`); } }
const empty = { entries: [], activeKey: null };
check('actual session writer persists an explicitly empty open set', () => {
  project.getState().saveSession([], null, null, false, 'terminals', { openRows: empty });
  assert.deepEqual(JSON.parse(JSON.stringify(saved.openRows ?? null)), empty);
});
check('actual row importer clears old-project rows for explicit []', () => {
  rows.setState({ entries: [{ key: 'old', kind: 'swarm', contents: ['swarm'], name: 'Old', renamed: false }], activeKey: 'old' });
  rows.getState().importRows(empty);
  assert.equal(rows.getState().entries.length, 0); assert.equal(rows.getState().activeKey, null);
});


const clone = v => JSON.parse(JSON.stringify(v));
const helper = load('src/renderer/lib/project-workspace-restore.ts');
const projectData = (id, openRows, timestamp = '2026-09-07T00:00:00Z') => ({ metadata: { id, name: id, updatedAt: timestamp }, terminals: [], layout: null, activeTerminalIndex: 0, openRows });
const mixed = { entries: [
  { key: 'space1', kind: 'terminals', contents: ['terminals'], workspaceId: 'ws1', name: 'One', workspaceName: 'One', renamed: false },
  { key: 'space2', kind: 'terminals', contents: ['terminals'], workspaceId: 'ws2', name: 'Two', workspaceName: 'Two', renamed: false },
  { key: 'swarm', kind: 'swarm', contents: ['swarm'], name: 'SpaleSwarm', renamed: false },
  { key: 'board', kind: 'board', contents: ['board'], name: 'SpaleBoard', renamed: false },
  { key: 'memory', kind: 'memory', contents: ['memory'], name: 'SpaleMemory', renamed: false },
], activeKey: 'swarm' };
check('legacy standalone Emulator row does not reopen a duplicate workspace', () => {
  rows.getState().importRows({ ...mixed, entries: [...mixed.entries, { key: 'emulator', kind: 'emulator', contents: ['emulator'], name: 'SpaleEmulator', renamed: false }] });
  assert.deepEqual(clone(rows.getState().exportRows()), mixed);
});
check('explicit [] is distinct from missing legacy rows', () => {
  assert.equal(helper.hasSavedOpenRows({ openRows: empty }), true);
  assert.equal(helper.hasSavedOpenRows({}), false);
  assert.equal(helper.hasSavedOpenRows({ openRows: { entries: null } }), false);
});
check('legacy recovery cannot override explicitly closed project rows', () => {
  const p = projectData('A', empty); const legacy = projectData('A', undefined, '2026-09-07T01:00:00Z');
  assert.equal(helper.selectProjectWorkspace(p, legacy), p);
});
check('newer recovery restores exact mixed rows, newer saved project wins after closing', () => {
  const p = projectData('A', empty);
  const recovery = { ...projectData('A', mixed), workspaceCapturedAt: '2026-09-07T01:00:00Z' };
  assert.equal(helper.selectProjectWorkspace(p, recovery), recovery);
  const closed = projectData('A', empty, '2026-09-07T02:00:00Z');
  assert.equal(helper.selectProjectWorkspace(closed, recovery), closed);
  assert.equal(helper.selectProjectWorkspace(projectData('B', empty), recovery).metadata.id, 'B');
  assert.equal(helper.selectProjectWorkspace(p, { openRows: mixed }), p);
  const unattributed = { openRows: mixed };
  assert.equal(helper.selectProjectWorkspace(null, unattributed), unattributed);
});
check('grid identity must belong to an open Space and preserves nonactive grid', () => {
  assert.equal(helper.restoredWorkspaceId({ currentWorkspaceId: 'ws2' }, mixed), 'ws2');
  assert.equal(helper.restoredWorkspaceId({ currentWorkspaceId: 'closed' }, empty), null);
});
check('mixed rows and active selection survive actual session writer round trip', () => {
  project.setState({ currentProject: projectData('A', mixed) });
  project.getState().saveSession([], null, null, false, 'history', { openRows: mixed, currentWorkspaceId: 'ws2' });
  assert.deepEqual(clone(saved.openRows), mixed); assert.equal(saved.activeView, 'history');
  assert.equal(saved.currentWorkspaceId, 'ws2'); assert.ok(Date.parse(saved.workspaceCapturedAt));
  rows.getState().importRows(saved.openRows); assert.deepEqual(clone(rows.getState().exportRows()), mixed);
});

const appSource = fs.readFileSync(path.join(root, 'src/renderer/App.tsx'), 'utf8');
const ast = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function declaration(name, callback = false) {
  let found; const visit = n => { if ((ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)) && n.name?.getText(ast) === name) found = n; ts.forEachChild(n, visit); }; visit(ast);
  assert.ok(found, `production ${name} exists`);
  return callback ? found.initializer.arguments[0].getText(ast) : found.getText(ast);
}
const nodes = new Map(); let focusedTab = null, activeView = null, restoreCalls = 0, flushes = 0;
const tab = id => ({ getParent: () => ({ getId: () => `set-${id}`, isMaximized: () => false }) });
const createTab = id => { nodes.set(id, tab(id)); focusedTab = id; };
dock.setState({
  model: { getNodeById: id => nodes.get(id), getMaximizedTabset: () => null, getActiveTabset: () => null, visitNodes: fn => { for (const [id, node] of nodes) fn({ ...node, getId: () => id, getType: () => 'tab', getConfig: () => ({}) }); }, doAction() {} },
  activateTab: id => { focusedTab = id; },
  resetModel: () => { nodes.clear(); },
  toggleSwarm: () => createTab('dock_spale_swarm'), toggleBoard: () => createTab('dock_spale_board'),
  toggleMemory: () => createTab('dock_spale_memory'), toggleAndroidPreview: () => createTab('dock_android_preview'),
  removeTab: id => nodes.delete(id),
});
context.window.dispatchEvent = event => { if (event.type === 'spalestudio:flush-session') flushes++; };
context.window.spalestudio.workspaceLoad = async id => ({ id, name: id, projectId: 'A' });
context.window.spalestudio.workspaceGetLast = () => { throw Error('must never choose a merely saved workspace'); };
const epoch = { current: 0 };
const pendingRestore = { current: null };
const restoreAbort = { current: null };
const appContext = { ...context, ...load('src/renderer/lib/tool-windows.ts'), ...load('src/renderer/lib/entity-isolation.ts'), technicalDetails:()=>({}), reportDiagnostic(){}, resolvedTerminalLaunch:(_provider,res)=>({file:res.file,args:res.args}), savedAgentFallbackNeedsWarning:()=>false, ...load('src/renderer/lib/session-adoption.ts'), ...load('src/renderer/stores/space-launch-store.ts'), ...load('src/renderer/stores/sidebar-rows.ts'), useProjectStore: project, useEnhancedWorkspaceStore: enhanced, useOpenWorkspacesStore: rows, useDockStore: dock, useDestinationStore: destination,
  confirmAllRightPanelClose: async () => true, runAllRightPanelCleanup: async () => true, sweepOrphanSessionsAtBoot: async () => {},
  ...helper, ...rowsModule, ...load('src/renderer/stores/enhanced-workspace-store.ts'), flushAllAgentDrafts: async () => {}, restoreMediaWorkspaceState() {}, projectFloatingSnapshot: { current: null }, dockProjectFloatingPanels: async () => [], bootSweepPromise: undefined, projectRestoreEpoch: epoch, projectRestorePending: pendingRestore, projectRestoreAbort: restoreAbort, setActiveView: v => { activeView = v; },
  applyWorkspaceSnapshot: async (snap, current) => { assert.equal(current(), true); restoreCalls++; if (snap.activeView) activeView = snap.activeView; },
};
const functions = ['countPanels', 'snapshotHasWorkspace', 'snapshotProjectId', 'restoreProjectWorkspace'].map(n => declaration(n)).join('\n');
const compiled = ts.transpileModule(`${functions}\nthis.restoreProject = restoreProjectWorkspace`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
vm.runInNewContext(compiled, appContext);
rowsModule.wireOpenWorkspaces();
async function checkAsync(name, fn) { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failures++; console.error(`FAIL ${name}: ${e.stack}`); } }
async function run() {
  for (const folder of ['C:/new-project', '']) {
    await checkAsync(`creating a new project ${folder ? 'in a selected folder' : 'through Save As'} lands on Dashboard without a workspace or terminal`, async () => {
      let written;
      context.window.spalestudio.projectGetRecent = async () => [];
      context.window.spalestudio.projectCreateFile = async (name, cwd, data) => {
        assert.equal(name, 'Fresh project'); assert.equal(cwd, folder);
        written = clone(data); return folder ? `${folder}/Fresh project.spv` : null;
      };
      context.window.spalestudio.projectSaveAs = async data => { written = clone(data); return 'C:/chosen/Fresh project.spv'; };
      const before = restoreCalls;
      assert.ok(await project.getState().newProject('Fresh project', '', folder));
      assert.deepEqual(written.terminals, []); assert.deepEqual(written.openRows, empty);
      rows.getState().importRows(mixed);
      destination.setState({ open: null });
      await appContext.restoreProject(project.getState().currentProject);
      assert.equal(restoreCalls, before);
      assert.deepEqual(clone(rows.getState().exportRows()), empty);
      assert.equal(enhanced.getState().currentWorkspaceId, null);
      assert.equal(destination.getState().open, 'dashboard');
      project.setState({ isRestoringWorkspace: false });
    });
  }
  await checkAsync('App explicit empty restores no rows and lands on the Dashboard without applying stale dock/terminals', async () => {
    project.setState({ currentProject: projectData('A', empty) });
    storage.set('spale.draft.swarm-wizard', 'durable-step-3');
    const before = restoreCalls; destination.setState({ open: null });
    await appContext.restoreProject({ ...projectData('A', empty), currentWorkspaceId: 'closed', terminals: [{ name: 'must-not-launch' }] });
    assert.equal(restoreCalls, before); assert.deepEqual(clone(rows.getState().entries), []); assert.equal(rows.getState().activeKey, null);
    assert.equal(enhanced.getState().currentWorkspaceId, null); assert.equal(destination.getState().open, 'dashboard');
    assert.equal(storage.get('spale.draft.swarm-wizard'), 'durable-step-3');
    assert.equal(declaration('handleProjectReady', true).includes('hasOpenDraft'), false);
    assert.equal(declaration('handleProjectReady', true).includes('setTimeout'), false);
  });
  await checkAsync('saved empty state does not reopen hidden obsolete terminals', async () => {
    const emptySaved = rows.getState().exportRows(); const before = restoreCalls;
    await appContext.restoreProject({ ...projectData('A', emptySaved), terminals: [{ name: 'obsolete' }] });
    assert.equal(restoreCalls, before); assert.deepEqual(clone(rows.getState().exportRows()), clone(emptySaved));
  });
  await checkAsync('a snapshot carrying the old Home row restores to no rows, landed on the Dashboard', async () => {
    const before = restoreCalls; destination.setState({ open: null });
    await appContext.restoreProject({ ...projectData('A', { entries: [{ key: 'legacy-home', kind: 'home', name: 'Home', contents: [], renamed: false }], activeKey: 'legacy-home' }), terminals: [{ name: 'must-not-launch' }] });
    assert.equal(restoreCalls, before); assert.deepEqual(clone(rows.getState().entries), []); assert.equal(rows.getState().activeKey, null);
    assert.equal(destination.getState().open, 'dashboard');
  });
  await checkAsync('App preserves exact mixed rows and active Swarm across real rebaseline', async () => {
    await appContext.restoreProject({ ...projectData('A', mixed), currentWorkspaceId: 'ws2', activeView: 'history' });
    assert.deepEqual(clone(rows.getState().exportRows()), mixed);
    assert.equal(focusedTab, 'dock_spale_swarm'); assert.equal(activeView, 'history');
    assert.equal(enhanced.getState().currentWorkspaceId, 'ws2');
  });
  await checkAsync('active Board and Space restore without opening another saved workspace', async () => {
    enhanced.setState({ openWorkspace: async () => { throw Error('duplicate workspace launch'); } });
    await appContext.restoreProject({ ...projectData('A', { ...mixed, activeKey: 'board' }), currentWorkspaceId: 'ws2' });
    assert.equal(rows.getState().activeKey, 'board'); assert.equal(focusedTab, 'dock_spale_board');
    terminal.setState({ sessions: [{ id: 'fixture', background: false }] });
    await appContext.restoreProject({ ...projectData('A', { ...mixed, activeKey: 'space2' }), currentWorkspaceId: 'ws2' });
    assert.equal(rows.getState().activeKey, 'space2'); assert.equal(enhanced.getState().currentWorkspaceId, 'ws2');
  });
  await checkAsync('late workspace identity cannot repopulate a newly opened empty project', async () => {
    let finish; context.window.spalestudio.workspaceLoad = () => new Promise(resolve => { finish = resolve; });
    project.setState({ currentProject: projectData('A', mixed) });
    const first = appContext.restoreProject({ ...projectData('A', mixed), currentWorkspaceId: 'ws1' });
    project.setState({ currentProject: projectData('B', empty) }); destination.setState({ open: null });
    await appContext.restoreProject(projectData('B', empty));
    finish({ id: 'ws1', projectId: 'A', name: 'Old' }); await first;
    assert.equal(enhanced.getState().currentWorkspaceId, null);
    assert.deepEqual(clone(rows.getState().entries), []); assert.equal(destination.getState().open, 'dashboard');
  });
  await checkAsync('older same-project identity request cannot override newer explicit close', async () => {
    let finish; context.window.spalestudio.workspaceLoad = () => new Promise(resolve => { finish = resolve; });
    const pending = enhanced.getState().restoreWorkspaceIdentity('ws1');
    await enhanced.getState().restoreWorkspaceIdentity(null);
    finish({ id: 'ws1', projectId: 'B' }); await pending;
    assert.equal(enhanced.getState().currentWorkspaceId, null);
  });
  await checkAsync('closing the last row flushes the empty state on the next microtask, lands on the Dashboard and retains draft', async () => {
    terminal.setState({ sessions: [] });
    await rowsModule.suspendRowTrackingRestoringRows(async () => rows.getState().importRows({ entries: [mixed.entries[2]], activeKey: 'swarm' }));
    const before = flushes; destination.setState({ open: null });
    rows.getState().close('swarm'); await Promise.resolve();
    assert.equal(flushes, before + 1); assert.equal(project.getState().isDirty, true);
    assert.deepEqual(clone(rows.getState().entries), []); assert.equal(rows.getState().activeKey, null);
    assert.equal(destination.getState().open, 'dashboard');
    assert.equal(storage.get('spale.draft.swarm-wizard'), 'durable-step-3');
  });
  await checkAsync('a row closed while its restore is still loading stays closed', async () => {
    terminal.setState({ sessions: [] });
    let loaded; const loading = new Promise(resolve => { loaded = resolve; });
    const restore = rowsModule.suspendRowTrackingRestoringRows(async () => {
      rows.getState().importRows({ ...mixed, activeKey: 'space2' });
      await loading;
      rows.getState().importRows({ ...mixed, activeKey: 'space2' });
      rows.getState().ensureWorkspaceRow('ws2', 'Two', true);
    });
    await Promise.resolve();
    rows.getState().close('space2');
    loaded(); await restore;
    const keys = rows.getState().entries.map(row => row.key);
    assert.equal(keys.includes('space2'), false, keys.join(','));
    assert.equal(rows.getState().entries.some(row => row.workspaceId === 'ws2'), false);
    assert.equal(keys.includes('space1'), true);
    assert.notEqual(rows.getState().activeKey, 'space2');
    await rowsModule.suspendRowTrackingRestoringRows(async () => rows.getState().importRows(mixed));
    assert.equal(rows.getState().entries.some(row => row.key === 'space2'), true);
  });
  await checkAsync('late global recovery cannot rename or restore another project', async () => {
    let finish; let applied = false;
    project.setState({ currentProject: projectData('A', empty) });
    const startupContext = { ...appContext, loadSession: () => new Promise(resolve => { finish = resolve; }),
      useSettingsStore: { getState: () => ({ settings: { startupBehavior: 'restore' } }) },
      restoreProjectRef: { current: async () => { applied = true; } },
    };
    const js = ts.transpileModule(`this.startup = ${declaration('doSessionRestore', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(js, startupContext);
    const old = startupContext.startup();
    while (!finish) await Promise.resolve();
    project.setState({ currentProject: projectData('B', empty) });
    finish({ ...projectData('A', mixed), workspaceName: 'Old A' }); await old;
    assert.equal(applied, false); assert.equal(project.getState().currentProject.workspaceName, undefined);
  });
  await checkAsync('project switch waits for internal old-project restore before teardown/open', async () => {
    const events = []; let finish;
    pendingRestore.current = new Promise(resolve => { finish = resolve; });
    project.setState({ closeProject: () => events.push('close') });
    const switchContext = { ...appContext, clearWorkspace: async before => { if (before && !await before()) return false; events.push('clear'); return true; },
      endProjectProcesses: async () => events.push('end'), setProjectReady() {}, hasRestoredSession: { current: false },
      useSwarmStore: { getState: () => ({ rehydrate() {} }) },
      restoreProjectRef: { current: async () => events.push('restore-new') },
    };
    const js = ts.transpileModule(`this.switchProject = ${declaration('handleSwitchProject', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(js, switchContext);
    const switched = switchContext.switchProject(async () => { events.push('open'); return true; });
    await Promise.resolve(); assert.deepEqual(events, []);
    events.push('old-restore-settled'); finish(); await switched;
    assert.deepEqual(events, ['old-restore-settled', 'end', 'clear', 'close', 'open', 'restore-new']);
    pendingRestore.current = null;
    project.setState({ closeProject: rawCloseProject });
  });
  await checkAsync('right-panel Cancel prevents project epochs, transitions and all producer teardown', async () => {
    const owner = project.getState().currentProject, beforeEpoch = epoch.current, beforeRows = clone(rows.getState().exportRows());
    const calls = []; const signal = new AbortController(); restoreAbort.current = signal;
    const live = { ...appContext, confirmAllRightPanelClose: async () => false,
      beginWorkspaceProjectTransition: async () => calls.push('transition'), endWorkspaceProjectTransition: () => calls.push('end-transition'),
      clearWorkspace: async () => { calls.push('clear'); return true; }, endProjectProcesses: async () => calls.push('stop'),
    };
    vm.runInNewContext(ts.transpileModule(`this.switchProject = ${declaration('handleSwitchProject', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, live);
    assert.equal(await live.switchProject(async () => { calls.push('open'); return true; }), false);
    assert.deepEqual(calls, []); assert.equal(epoch.current, beforeEpoch); assert.equal(signal.signal.aborted, false);
    assert.equal(project.getState().currentProject, owner); assert.deepEqual(clone(rows.getState().exportRows()), beforeRows);
    restoreAbort.current = null;
  });
  await checkAsync('failed right-panel cleanup keeps current project and live terminals after durable save', async () => {
    const owner = project.getState().currentProject, beforeSessions = terminal.getState().sessions;
    const calls = [], saveCurrentSession = project.getState().saveCurrentSession;
    project.setState({ saveCurrentSession: async () => { calls.push('save'); return true; } });
    const live = { ...appContext, runAllRightPanelCleanup: async () => { calls.push('owned-cleanup'); return false; },
      clearWorkspace: async before => { if (before && !await before()) return false; calls.push('clear'); return true; },
      endProjectProcesses: async () => calls.push('stop'),
    };
    vm.runInNewContext(ts.transpileModule(`this.switchProject = ${declaration('handleSwitchProject', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, live);
    try {
      assert.equal(await live.switchProject(async () => { calls.push('open'); return true; }), false);
      assert.deepEqual(calls, ['save', 'owned-cleanup']); assert.equal(project.getState().currentProject, owner);
      assert.equal(terminal.getState().sessions, beforeSessions);
    } finally { project.setState({ saveCurrentSession }); }
  });
  await checkAsync('reviewed project switch refuses active native work before any panel cleanup', async () => {
    const events=[],saveCurrentSession=project.getState().saveCurrentSession;
    project.setState({saveCurrentSession:async()=>{events.push('save');return true;}});
    const live={...appContext,window:{...context.window,spalestudio:{...context.window.spalestudio,projectProcessesEndIfIdle:async()=>{events.push('idle');throw Error('active emulator');}}},runAllRightPanelCleanup:async()=>{events.push('cleanup');return true;},clearWorkspace:async before=>before(),endProjectProcesses:async()=>events.push('force-stop')};
    vm.runInNewContext(ts.transpileModule(`this.switchProject = ${declaration('handleSwitchProject',true)}`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,live);
    try{await assert.rejects(live.switchProject(async()=>true,{assertIdle:async()=>events.push('assert'),restore:async()=>{}}),/active emulator/);assert.deepEqual(events,['assert','save','assert','idle']);}
    finally{project.setState({saveCurrentSession});}
  });
  await checkAsync('reviewed cleanup cancellation reopens only unchanged project admission', async () => {
    const events=[],saveCurrentSession=project.getState().saveCurrentSession,owner=project.getState().currentProject.metadata.id;
    project.setState({saveCurrentSession:async()=>{events.push('save');return true;}});
    const live={...appContext,window:{...context.window,spalestudio:{...context.window.spalestudio,projectProcessesEndIfIdle:async()=>{events.push('idle');return true;},projectCurrentSet:async id=>events.push('reopen:'+id)}},runAllRightPanelCleanup:async()=>{events.push('cleanup');return false;},clearWorkspace:async before=>before(),endProjectProcesses:async()=>events.push('force-stop')};
    vm.runInNewContext(ts.transpileModule(`this.switchProject = ${declaration('handleSwitchProject',true)}`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,live);
    try{assert.equal(await live.switchProject(async()=>true,{assertIdle:async()=>events.push('assert'),restore:async()=>{}}),false);assert.deepEqual(events,['assert','save','assert','idle','cleanup','reopen:'+owner]);}
    finally{project.setState({saveCurrentSession});}
  });
  await checkAsync('concurrent boot restores both wait for final old-terminal archive closure', async () => {
    let finishClose; let listed = 0; let secondDone = false;
    const closing = new Promise(resolve => { finishClose = resolve; });
    const boot = { ...appContext, ...load('src/renderer/lib/boot-session-sweep.ts'), bootSweep: {}, useTerminalStore: { getState: () => ({ sessions: [] }) },
      window: { spalestudio: { terminalList: async () => { listed++; return [{ id: 'old' }]; }, terminalClose: () => closing, projectCurrentSet: async () => {} } },
      useSwarmStore: { getState: () => ({ hydrate() {}, swarms: {} }) },
    };
    vm.runInNewContext(ts.transpileModule(`${declaration('sweepOrphanSessionsAtBoot')}\nthis.sweep = sweepOrphanSessionsAtBoot`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, boot);
    const first = boot.sweep(); await Promise.resolve();
    const second = boot.sweep().then(() => { secondDone = true; }); await Promise.resolve();
    assert.equal(secondDone, false); assert.equal(listed, 1);
    finishClose(); await Promise.all([first, second]); assert.equal(secondDone, true);
  });
  await checkAsync('RED queued agent restore is aborted before the project-switch barrier', async () => {
    const events = []; let queued; const waiting = new Promise(resolve => { queued = resolve; });
    let cancelledRequests = 0; let published = 0;
    project.setState({ currentProject: projectData('A', mixed) });
    context.window.spalestudio.workspaceLoad = async id => ({ id, projectId: 'A', name: id });
    context.window.spalestudio.getAgents = async () => [];
    context.window.spalestudio.terminalList = async () => [];
    context.window.spalestudio.terminalCreate = async () => { throw Error('queued launch must not create a process'); };
    const source = fs.readFileSync(path.join(root, 'src/renderer/lib/create-terminal-session.ts'), 'utf8');
    const queueAst = ts.createSourceFile('create-terminal-session.ts', source, ts.ScriptTarget.Latest, true);
    const queueNode = queueAst.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'createQueuedTerminal');
    const queueSource = queueNode.getText(queueAst).replace('export async function', 'async function');
    const queueContext = { ...appContext, ...load('src/renderer/lib/resource-launch-witness.ts'), useToastStore: toast,
      terminalCreateAsking: payload => context.window.spalestudio.terminalCreate(payload),
      awaitResourceAdmission: (_request, signal) => new Promise((_resolve, reject) => {
        events.push('queued'); queued();
        const abort = () => reject(new DOMException('cancelled', 'AbortError'));
        signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
      }),
      cancelResourceRequests: async () => { cancelledRequests++; events.push('cancel-admission'); },
      beginTerminalIO: () => { throw Error('queued session cannot publish IO'); },
      registerTerminalAdmission: () => { throw Error('unadmitted session cannot register'); },
    };
    vm.runInNewContext(ts.transpileModule(`${queueSource}\nthis.createQueuedTerminal = createQueuedTerminal`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, queueContext);
    const restoreNode = (() => { let found; const visit = n => { if (ts.isVariableDeclaration(n) && n.name.getText(ast) === 'restoreTerminals') found = n; ts.forEachChild(n, visit); }; visit(ast); return found; })();
    const terminalContext = { ...appContext, createQueuedTerminal: queueContext.createQueuedTerminal,
      awaitPendingTerminalCloses: async () => {},
      useToastStore: toast, resolveSavedTerminal: async () => undefined, savedAgentContinuation: () => undefined, applySavedTerminalIdentity() {},
      settings: { terminal: {}, agentLog: { enabled: false } }, bootSweepDone: true, bootSweepPromise: undefined,
      useSwarmStore: { getState: () => ({ hydrate() {}, swarms: {} }) }, useTerminalStore: terminal,
      prepareAgentCli: async () => ({ file: 'fixture-cli', args: [] }), buildResourceProfile: () => ({}),
      properName: name => name, agentDisplayName: id => id, sessionToAdopt: () => null, ownedSessionToRestore: () => null,
      addSession: () => { published++; }, setLayout: () => { throw Error('cancelled restore must not commit layout'); },
      pendingScrollback: new Map(), pendingAdoptionRepaint: new Set(),
    };
    vm.runInNewContext(ts.transpileModule(`this.restoreTerminals = ${restoreNode.initializer.getText(ast)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, terminalContext);
    let releaseClose; let nativeLists = 0;
    const closeGate = new Promise(resolve => { releaseClose = resolve; });
    terminalContext.awaitPendingTerminalCloses = () => closeGate;
    context.window.spalestudio.terminalList = async () => { nativeLists++; return []; };
    const quickReopen = terminalContext.restoreTerminals([], null, 0);
    await Promise.resolve(); await Promise.resolve();
    assert.equal(nativeLists, 0, 'Saved reopen must not inspect closing processes');
    releaseClose(); await quickReopen;
    assert.equal(nativeLists, 1);
    terminalContext.awaitPendingTerminalCloses = async () => {};
    const working = { ...appContext, restoreTerminals: terminalContext.restoreTerminals };
    vm.runInNewContext(ts.transpileModule(`${declaration('applyWorkspaceSnapshot')}\nthis.applyWorkspaceSnapshot = applyWorkspaceSnapshot`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, working);
    vm.runInNewContext(compiled, working);
    const old = working.restoreProject({ ...projectData('A', mixed), currentWorkspaceId: 'ws1', terminals: [
      { type: 'agent', cliId: 'fixture-provider', cwd: 'fixture', name: 'queued1' },
      { type: 'agent', cliId: 'fixture-provider', cwd: 'fixture', name: 'must-not-start-next' },
    ] });
    await waiting;
    const switchContext = { ...appContext, clearWorkspace: async before => { if (before && !await before()) return false; events.push('clear'); return true; },
      endProjectProcesses: async () => events.push('end'), setProjectReady() {}, hasRestoredSession: { current: false },
      useSwarmStore: { getState: () => ({ rehydrate() {} }) }, restoreProjectRef: { current: async () => events.push('restore-new') },
    };
    vm.runInNewContext(ts.transpileModule(`this.switchProject = ${declaration('handleSwitchProject', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, switchContext);
    await switchContext.switchProject(async () => { events.push('open'); return true; }); await old;
    assert.equal(cancelledRequests, 1); assert.equal(published, 0);
    assert.ok(events.indexOf('cancel-admission') < events.indexOf('clear'));
    assert.equal(events.filter(e => e === 'queued').length, 1);
    assert.ok(events.includes('open'));
    let nativeStarted; const started = new Promise(resolve => { nativeStarted = resolve; }); let nativeFinish; let closed = null;
    context.window.spalestudio.terminalCreate = () => new Promise(resolve => { nativeFinish = resolve; nativeStarted(); });
    context.window.spalestudio.terminalClose = async id => { closed = id; };
    const abort = new AbortController();
    const late = terminalContext.restoreTerminals([{ type: 'terminal', name: 'late', cwd: 'fixture' }], null, 0, undefined, abort.signal);
    await started; abort.abort(); nativeFinish({ id: 'late-native-result' }); await late;
    assert.equal(closed, 'late-native-result'); assert.equal(published, 0);
  });
  await checkAsync('real project switch saves before terminal teardown and restores the other project recovery', async () => {
    const events = [], restored = [];
    const oldProject = projectData('project-A', mixed);
    const newProject = projectData('project-B', empty);
    const latestB = { ...newProject, workspaceCapturedAt: '2026-09-09T00:00:00Z', terminals: [{ name: 'B-last-session', archiveId: 'B-archive' }] };
    recoveries.set('project-B', latestB);
    project.setState({ currentProject: oldProject, currentFilePath: 'A.spv', isDirty: false, closeProject: rawCloseProject });
    enhanced.setState({ currentWorkspaceId: 'ws1', currentWorkspace: { id: 'ws1', name: 'One' } });
    rows.getState().importRows(mixed);
    terminal.setState({ sessions: [{ workspaceId: 'ws1', id: 'A-shell', name: 'A terminal', cwd: 'fixture', archiveId: 'A-archive', isActive: true }, { id: 'A-parked', workspaceId: 'ws2', background: true, workspaceParked: true, name: 'Inactive A', archiveId: 'A-inactive' }], activeId: 'A-shell' });
    const files = store({ openFiles: [], activeFilePath: null });
    context.window.spalestudio.terminalClose = async id => { events.push(`terminal-close:${id}`); };
    context.window.spalestudio.projectOpenPath = async () => ({ data: newProject, filePath: 'B.spv' });
    context.window.spalestudio.projectGetRecent = async () => [];
    let finishSave, saveStarted;
    const saving = new Promise(resolve => { saveStarted = resolve; });
    context.window.spalestudio.projectSaveSession = snapshot => {
      events.push('snapshot'); saved = clone(snapshot); recoveries.set(snapshot.metadata.id, saved); saveStarted();
      return new Promise(resolve => { finishSave = resolve; });
    };
    project.getState().setLiveSnapshotProvider(() => ({
      ...project.getState().currentProject,
      terminals: load('src/renderer/stores/project-store.ts').buildTerminalConfigs(terminal.getState().sessions),
      openRows: rows.getState().exportRows(), currentWorkspaceId: 'ws1',
      workspaceStates: { ws2: { id: 'ws2', projectId: 'project-A', terminalConfigs: [{ name: 'inactive A', archiveId: 'A-inactive' }] } },
    }));
    const live = { ...appContext, useTerminalStore: terminal, useFileExplorerStore: files,
      cleanupProjectRendererResources: async () => { events.push('cleanup'); files.setState({ openFiles: [] }); },
      confirmUnsavedChanges: async () => 'cancel',
      endProjectProcesses: async () => events.push('end'),
      setProjectReady() {}, hasRestoredSession: { current: false },
      useSwarmStore: { getState: () => ({ rehydrate() {} }) },
      restoreProjectRef: { current: async snapshot => { restored.push(clone(snapshot)); events.push('restore'); } },
    };
    vm.runInNewContext(ts.transpileModule(`this.clearWorkspace = ${declaration('clearWorkspace', true)};this.switchProject = ${declaration('handleSwitchProject', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, live);
    project.getState().setProjectSwitcher(live.switchProject);
    const switching = project.getState().requestOpenProjectFromPath('B.spv');
    await saving;
    assert.deepEqual(events, ['snapshot'], 'no process is closed before recovery acknowledges durability');
    assert.equal(terminal.getState().sessions.length, 2);
    finishSave(true);
    assert.equal(await switching, true);
    assert.deepEqual(events, ['snapshot', 'end', 'terminal-close:A-shell', 'terminal-close:A-parked', 'cleanup', 'restore']);
    assert.equal(saved.metadata.id, 'project-A');
    assert.equal(saved.terminals[0].archiveId, 'A-archive');
    assert.equal(saved.workspaceStates.ws2.terminalConfigs[0].archiveId, 'A-inactive');
    assert.deepEqual(saved.openRows, mixed);
    assert.equal(restored[0].terminals[0].name, 'B-last-session');
    assert.equal(project.getState().currentProject.metadata.id, 'project-B');
    assert.equal(terminal.getState().sessions.length, 0);

    events.length = 0;
    terminal.setState({ sessions: [{ id: 'B-shell', name: 'B terminal', archiveId: 'B-new', isActive: true }] });
    const closed = project.getState().requestCloseProject();
    while (!events.length) await Promise.resolve();
    assert.deepEqual(events, ['snapshot']); finishSave(true);
    assert.equal(await closed, true);
    assert.equal(project.getState().currentProject, null);
    assert.equal(recoveries.get('project-B').terminals[0].archiveId, 'B-new');
    assert.deepEqual(events, ['snapshot', 'end', 'terminal-close:B-shell', 'cleanup']);

    events.length = 0;
    project.setState({ currentProject: oldProject, currentFilePath: 'A.spv', isDirty: false });
    terminal.setState({ sessions: [{ id: 'keep-alive', name: 'Keep me', isActive: true }] });
    context.window.spalestudio.projectSaveSession = async () => { events.push('save-failed'); return false; };
    assert.equal(await project.getState().requestCloseProject(), false);
    assert.deepEqual(events, ['save-failed']); assert.equal(terminal.getState().sessions[0].id, 'keep-alive');
    assert.equal(project.getState().currentProject.metadata.id, 'project-A');

    events.length = 0; files.setState({ openFiles: [{ name: 'draft.ts', path: 'draft.ts', isDirty: true }] });
    assert.equal(await project.getState().requestOpenProjectFromPath('B.spv'), false);
    assert.deepEqual(events, []); assert.equal(terminal.getState().sessions[0].id, 'keep-alive');
    project.getState().setLiveSnapshotProvider(null); project.getState().setProjectSwitcher(null);
  });
  await checkAsync('detached dirty editor returns before close preflight and cancellation retains all work', async () => {
    const events = [];
    const files = store({ openFiles: [] });
    project.setState({ currentProject: projectData('float-A', mixed), currentFilePath: 'A.spv', isDirty: false });
    terminal.setState({ sessions: [{ id: 'float-shell', isActive: true }] });
    let returned;
    const live = { ...appContext, useTerminalStore: terminal, useFileExplorerStore: files,
      dockProjectFloatingPanels: () => new Promise(resolve => { returned = () => {
        files.setState({ openFiles: [{ path: 'unsaved.ts', name: 'unsaved.ts', content: 'latest detached edit', isDirty: true }] });
        events.push('adopted'); resolve([{ panelId: 'editor-old', component: 'editor', config: { editorFilePaths: ['unsaved.ts'] }, alwaysOnTop: false }]);
      }; }),
      confirmUnsavedChanges: async () => { events.push('prompt'); return 'cancel'; },
      cleanupProjectRendererResources: async () => events.push('cleanup'),
      endProjectProcesses: async () => events.push('end'),
      setProjectReady() {}, hasRestoredSession: { current: false },
      useSwarmStore: { getState: () => ({ rehydrate() {} }) },
      restoreProjectRef: { current: async () => events.push('restore') },
    };
    vm.runInNewContext(ts.transpileModule(`this.clearWorkspace = ${declaration('clearWorkspace', true)};this.switchProject = ${declaration('handleSwitchProject', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, live);
    const switching = live.switchProject(async () => { events.push('open'); return true; });
    while (!returned) await Promise.resolve();
    assert.deepEqual(events, []); assert.equal(terminal.getState().sessions.length, 1);
    returned(); assert.equal(await switching, false);
    assert.deepEqual(events, ['adopted', 'prompt']);
    assert.equal(files.getState().openFiles[0].content, 'latest detached edit');
    assert.equal(terminal.getState().sessions[0].id, 'float-shell');
    assert.equal(project.getState().currentProject.metadata.id, 'float-A');
    assert.equal(live.projectFloatingSnapshot.current, null);
  });
  await checkAsync('Space switch parks outgoing terminals and preserves owned background work after identity adoption', async () => {
    const closed = [];
    terminal.setState({ sessions: [
      { id: 'old-shell', workspaceId: 'old-space', background: false },
      { id: 'old-build', workspaceId: 'old-space', background: true },
      { id: 'other-swarm', workspaceId: 'independent-swarm', background: true },
      { id: 'new-worker', workspaceId: 'incoming-space', background: true },
    ], minimizedIds: new Set(['old-shell', 'old-build', 'other-swarm']) });
    enhanced.setState({ currentWorkspaceId: 'incoming-space' });
    context.window.spalestudio.terminalClose = async id => closed.push(id);
    const live = { ...appContext, useTerminalStore: terminal, useFileExplorerStore: { getState: () => ({ openFiles: [] }) },
      cleanupProjectRendererResources: async () => {}, confirmUnsavedChanges: async () => 'cancel' };
    vm.runInNewContext(ts.transpileModule(`this.clearWorkspace = ${declaration('clearWorkspace', true)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, live);
    assert.equal(await live.clearWorkspace(undefined, true, 'old-space'), true);
    assert.deepEqual(closed, []);
    assert.deepEqual(terminal.getState().sessions.map(s => s.id), ['old-shell', 'old-build', 'other-swarm', 'new-worker']);
    assert.equal(terminal.getState().sessions.find(s => s.id === 'old-shell').workspaceParked, true);
    assert.equal(terminal.getState().sessions.find(s => s.id === 'old-build').workspaceParked, undefined);
    assert.deepEqual([...terminal.getState().minimizedIds], ['old-shell', 'old-build', 'other-swarm']);
  });
  check('project media teardown drops playback and restores paused queue without changing playlists', () => {
    const media = load('src/renderer/stores/media-store.ts');
    const file = { path: 'movie.mp4', name: 'movie.mp4', mediaType: 'video' };
    media.useMediaStore.setState({ currentItem: file, queue: [file], queueIndex: 0, isPlaying: true, position: 37, duration: 500, volume: 0.4, playlists: [{ id: 'keep' }] });
    const snapshot = media.useMediaStore.getState().getWorkspaceState();
    media.restoreMediaWorkspaceState(null);
    assert.equal(media.useMediaStore.getState().currentItem, null);
    assert.equal(media.useMediaStore.getState().queue.length, 0);
    assert.equal(media.useMediaStore.getState().isPlaying, false);
    media.restoreMediaWorkspaceState(snapshot);
    const state = media.useMediaStore.getState();
    assert.equal(state.currentItem.path, 'movie.mp4'); assert.equal(state.queue.length, 1); assert.equal(state.position, 37);
    assert.equal(state.isPlaying, false); assert.equal(state.duration, 0); assert.equal(state.volume, 0.4); assert.equal(state.playlists[0].id, 'keep');
  });
  console.log(`${failures === 0 ? 'All' : failures} project workspace restore checks ${failures === 0 ? 'passed' : 'failed'}.`);
  if (failures) process.exitCode = 1;
}
run().catch(e => { console.error(e); process.exitCode = 1; });
