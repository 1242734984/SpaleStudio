import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import ts from 'typescript';

const root = process.cwd();
const logger = path.join(root, 'src/renderer/lib/swarm/debug-log.ts');
const focus = path.join(root, 'src/renderer/lib/swarm/agent-focus.ts');
const settings = path.join(root, 'src/renderer/components/modals/SettingsModal.tsx');
const permissionsSection = path.join(root, 'src/renderer/components/settings/SwarmPermissionsSection.tsx');

async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? filesIn(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))).flat();
}

async function runtime(development: boolean, mutatedSource?: string) {
  const bundle = await build({
    entryPoints: [logger], bundle: true, write: false, platform: 'node', format: 'cjs', metafile: true,
    define: { __SPALE_SWARM_DEBUG__: String(development), 'import.meta.hot': 'fixture.hot' },
    plugins: [{ name: 'native-write-fixture', setup(plugin) {
      if (mutatedSource !== undefined) plugin.onLoad({ filter: /debug-log\.ts$/ }, args => args.path === logger ? { contents: mutatedSource, loader: 'ts' } : undefined);
      plugin.onResolve({ filter: /.*/ }, args => {
        if (args.importer.replaceAll('\\', '/') === logger.replaceAll('\\', '/') && args.path === './fs') return { path: args.path, namespace: 'fixture' };
      });
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: 'export const writeFile=(path,body)=>globalThis.fixture.write(path,body);', loader: 'js',
      }));
    } }],
  });
  assert.ok(!Object.keys(bundle.metafile!.inputs).some(file => /(?:^|[\\/])stores[\\/]/.test(file)), 'logger does not import stateful stores');
  const writes: Array<{ path: string; body: string }> = [];
  const timers = new Map<number, { callback: () => void; due: number }>();
  const listeners = new Map<string, Set<(event: any) => void>>();
  const storage = new Map<string, string>();
  const capturedConsole: unknown[][] = [];
  let timerId = 0, contextReads = 0, attempts = 0, now = 0;
  let rejectWrites = false, storageThrows = false;
  let releaseWrite: (() => void) | undefined;
  let holdWrite = false;
  let disposeLogger: (() => void) | undefined;
  const module = { exports: {} as Record<string, (...args: any[]) => any> };
  const window: Record<string, unknown> = {
    addEventListener(type: string, listener: (event: any) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: (event: any) => void) { listeners.get(type)?.delete(listener); },
  };
  const fixture = { hot: { dispose(fn: () => void) { disposeLogger = fn; } }, async write(path: string, body: string) {
    attempts++;
    if (holdWrite) { holdWrite = false; await new Promise<void>(resolve => { releaseWrite = resolve; }); }
    if (rejectWrites) throw new Error('SECRET_WRITE_ERROR');
    writes.push({ path, body });
  } };
  const testConsole = { info: (...args: unknown[]) => capturedConsole.push(args), warn() {}, error() {} };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, window, fixture, TextEncoder, console: testConsole,
    localStorage: {
      getItem: (key: string) => { if (storageThrows) throw new Error('storage unavailable'); return storage.get(key) ?? null; },
      setItem: (key: string, value: string) => { if (storageThrows) throw new Error('storage unavailable'); storage.set(key, value); },
    },
    setTimeout: (callback: () => void, ms = 0) => { timers.set(++timerId, { callback, due: now + ms }); return timerId; },
    clearTimeout: (id: number) => timers.delete(id),
  });
  const api = module.exports;
  const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
  const tick = async (ms = 3000) => {
    now += ms;
    for (const [id, timer] of [...timers]) { if (timer.due <= now && timers.delete(id)) timer.callback(); }
    await settle();
  };
  const fire = (kind: string, event: unknown) => { for (const listener of listeners.get(kind) ?? []) listener(event); };
  const assignment = { label: 'Builder 4', currentTaskId: 'layout-task' };
  assert.equal(timers.size, 0, 'import creates no timers');
  assert.equal(listeners.size, 0, 'import installs no window listeners');
  api.installSwarmDebug(() => { contextReads++; return [assignment]; });
  api.installSwarmDebug();
  api.bindSwarmDebug('ws', '/fixture/project', 'scope');
  assert.equal(api.isSwarmDebugEnabled(), development, 'development on and release off by default');
  assert.equal(listeners.get('error')?.size, 1);
  assert.equal(listeners.get('unhandledrejection')?.size, 1);
  if (!development) {
    api.swarmDebug('mail', { body: 'SECRET_DISABLED' }, 'ws');
    assert.equal(contextReads, 0, 'disabled logging reads no assignments');
    assert.equal(api.swarmDebugBytes(), 0);
    assert.equal(timers.size, 0);
  }
  api.setSwarmDebugEnabled(true);
  api.swarmDebug('wake', { label: 'Builder 4', why: 'mail' }, 'ws');
  api.swarmDebug('wake-skip', { agent: 'Builder 4', why: 'mail', reason: 'a permission menu is open in its terminal' }, 'ws');
  api.swarmDebug('status', { label: 'Builder 4', previousStatus: 'idle', status: 'running' }, 'ws');
  api.swarmDebug('admission', { label: 'Builder 4', scheduling: 'admitted' }, 'ws');
  api.swarmDebug('parking', { label: 'Builder 4', scheduling: 'parked' }, 'ws');
  api.swarmDebug('scheduling', { label: 'Builder 4', scheduling: 'queued' }, 'ws');
  api.swarmDebug('stop', { label: 'Builder 4' }, 'ws');
  api.swarmDebug('cli-dead', { label: 'Builder 4' }, 'ws');
  api.swarmDebug('save', { label: 'Builder 4', failed: true }, 'ws');
  api.swarmDebug('notify', { label: 'Builder 4', status: 'idle' }, 'ws');
  api.swarmDebug('hook', { label: 'Builder 4', hook: 'PostToolUse', tool_input: { content: 'SECRET_TOOL' } }, 'ws');
  for (const hook of ['StopFailure', 'Interrupt', 'SubagentStart']) api.swarmDebug('hook', { hook }, 'ws');
  for (const reason of ['automatic delivery is off in Swarm permissions', 'automatic delivery was switched off in Swarm permissions']) {
    api.swarmDebug('wake-skip', { reason }, 'ws');
  }
  api.swarmDebug('mail', { type: 'escalation', from: 'Builder 4', body: 'SECRET_MAIL', content: 'SECRET_CONTENT' }, 'ws');
  api.swarmDebug('send', { target: 'Builder 4', prompt: 'SECRET_PROMPT', text: 'SECRET_TEXT', terminal: 'SECRET_TERMINAL', file: { content: 'SECRET_FILE' } }, 'ws');
  api.swarmDebug('resume-fresh', { label: 'Builder 4', reason: 'SECRET_REASON', error: 'SECRET_ERROR', detail: 'SECRET_DETAIL' }, 'ws');
  api.swarmDebug('SECRET_KIND', 'SECRET_STRING', 'ws');
  api.swarmDebug('choices', { model: 'SECRET_MODEL', caps: { flag: 'SECRET_CAP' } }, 'ws');
  for (const key of ['agent', 'label', 'agentId', 'taskId', 'id', 'sessionId', 'from', 'to', 'target']) {
    api.swarmDebug('send', { [key]: 'I'.repeat(100) + 'SECRET_' + key }, 'ws');
    api.swarmDebug('send', { [key]: { content: 'SECRET_OBJECT_' + key } }, 'ws');
  }
  for (const key of ['type', 'status', 'state', 'scheduling', 'why', 'what', 'step', 'hook', 'source', 'cli', 'previousStatus']) {
    api.swarmDebug('status', { [key]: 'SECRET_ENUM_' + key }, 'ws');
  }
  for (const key of ['count', 'bytes', 'pending', 'attempt', 'enabled', 'success', 'wasRunning']) {
    api.swarmDebug('status', { [key]: 'SECRET_SCALAR_' + key }, 'ws');
  }
  api.swarmDebug('mail', { agents: [{ text: 'SECRET_AGENT' }, 'A'.repeat(100) + 'SECRET_AGENT_TAIL'],
    delivery: [{ label: { text: 'SECRET_DELIVERY' }, state: 'SECRET_STATE' }, { label: 'L'.repeat(100) + 'SECRET_DELIVERY_TAIL', state: 'queued' }] }, 'ws');
  const ignored = Object.defineProperty({}, 'body', { get() { throw new Error('body was accessed'); } });
  api.swarmDebug('mail', ignored, 'ws');
  fire('error', { message: 'SECRET_CRASH', filename: 'SECRET_PATH', error: { stack: 'SECRET_STACK' } });
  fire('unhandledrejection', { reason: new Error('SECRET_REJECTION') });
  testConsole.warn('[swarm] SECRET_CONSOLE', { body: 'SECRET_CONSOLE_BODY' });
  await tick();
  assert.equal(writes.length, 1, 'one coalesced flush, including after release opt-in on an already bound swarm');
  const log = writes[0];
  assert.equal(log.path, '/fixture/project/.spale/swarms/scope/debug.log');
  assert.ok(!log.body.includes('SECRET_'), 'accepted-field and payload canaries are excluded from disk');
  assert.ok(!JSON.stringify(api.swarmDebugLines()).includes('SECRET_'), 'accepted-field canaries are excluded from the buffer');
  for (const marker of ['Builder 4', 'layout-task', 'permission-menu', 'admitted', 'parked', 'PostToolUse', 'StopFailure', 'Interrupt', 'SubagentStart', 'delivery-off', 'unhandledrejection', 'renderer', '"previousStatus":"idle"', '"status":"running"']) assert.ok(log.body.includes(marker), marker);
  assert.equal((log.body.match(/"reason":"delivery-off"/g) ?? []).length, 2, 'both delivery-policy explanations become one safe category');
  for (const kind of ['wake', 'wake-skip', 'scheduling', 'notify', 'hook', 'stop', 'cli-dead', 'save']) assert.ok(log.body.includes(' ' + kind + ' '), kind + ' remains an identifiable mechanics event');
  assert.ok(!log.body.includes('SECRET_'), 'all payload, error, stack, path and unknown-string canaries are excluded');
  assert.ok(!JSON.stringify(api.swarmDebugLines()).includes('SECRET_'), 'buffer uses the same content filter');
  assert.equal(capturedConsole.length, 0, 'logger does not copy diagnostics into the console');
  assert.match(log.body, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  assignment.currentTaskId = 'next-task';
  api.swarmDebug('status', { status: 'idle' }, 'ws');
  assert.ok(api.swarmDebugLines().at(-1).includes('next-task'), 'assignment context stays current');
  api.installSwarmDebug(() => { throw new Error('SECRET_CONTEXT'); });
  api.swarmDebug('error', { failed: true }, 'ws');
  assert.ok(api.swarmDebugLines().at(-1).includes('contextUnavailable'));
  assert.ok(!api.swarmDebugLines().at(-1).includes('SECRET_'));

  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  api.swarmDebug('mail', { body: 'x'.repeat(5 * 1024 * 1024), content: Array(100_000).fill(cyclic) }, 'ws');
  for (let i = 0; i < 3500; i++) api.swarmDebug('bridge', { count: i }, 'ws');
  assert.equal(api.swarmDebugLines().length, 3000, 'line cap');
  assert.ok(api.swarmDebugBytes() <= 4 * 1024 * 1024, 'byte cap');
  assert.ok(api.swarmDebugLines().every((line: string) => line.length < 1400), 'untrusted payload cannot inflate a line');
  api.installSwarmDebug(() => Array.from({ length: 16 }, () => ({ label: 'L'.repeat(100), currentTaskId: 'T'.repeat(100) })));
  for (let i = 0; i < 1500; i++) api.swarmDebug('status', { status: 'running' }, 'ws');
  assert.ok(api.swarmDebugBytes() <= 4 * 1024 * 1024, 'large assignment context still obeys the byte cap');
  assert.ok(api.swarmDebugLines().length < 1500, 'byte bound evicts entries before the line bound');
  api.installSwarmDebug(() => [assignment]);
  api.setSwarmDebugEnabled(false);
  assert.equal(api.swarmDebugBytes(), 0, 'off clears the pending buffer');
  assert.equal(timers.size, 0, 'off cancels queued flush');
  const disabledReads = contextReads;
  fire('error', { message: 'SECRET_DISABLED' });
  api.swarmDebug('mail', { body: 'SECRET_DISABLED' }, 'ws');
  await tick();
  assert.equal(contextReads, disabledReads);
  assert.equal(writes.length, 1, 'off never flushes queued events');

  api.setSwarmDebugEnabled(true);
  rejectWrites = true;
  const attemptsBefore = attempts;
  await tick(); await tick(); await tick(); await tick();
  assert.equal(attempts - attemptsBefore, 3, 'persistent write failures stop retrying after three attempts');
  assert.equal(timers.size, 0);
  rejectWrites = false;
  api.swarmDebug('status', { label: 'Builder 4', status: 'running' }, 'ws');
  await tick();
  assert.equal(writes.length, 2, 'new event retries retained diagnostics after a failed bridge recovers');
  assert.ok(writes.at(-1)!.body.includes('debug-write'));
  assert.ok(!writes.at(-1)!.body.includes('SECRET_'));

  holdWrite = true;
  api.swarmDebug('bridge', { count: 91 }, 'ws');
  await tick();
  api.swarmDebug('bridge', { count: 92 }, 'ws');
  assert.equal(timers.size, 1, 'only the in-flight write deadline remains; no overlapping flush');
  releaseWrite!();
  await settle();
  await tick();
  assert.ok(writes.at(-1)!.body.includes('"count":92'), 'event arriving during a write reaches the next flush');

  api.bindSwarmDebug('other', '/fixture/other', 'other-scope');
  api.swarmDebug('mail', { label: 'Other agent' }, 'other');
  api.swarmDebug('mail', { label: 'Only first workspace' }, 'ws');
  await tick();
  assert.ok(!writes.findLast(write => write.path.includes('other-scope'))!.body.includes('Only first workspace'), 'workspace events stay in their own log');

  holdWrite = true;
  const writtenBeforeHang = writes.filter(write => write.path.includes('/scope/')).length;
  api.swarmDebug('bridge', { count: 93 }, 'ws');
  await tick();
  api.swarmDebug('stop', { label: 'Final stop', success: true }, 'ws');
  api.unbindSwarmDebug('ws');
  const attemptsWhileHeld = attempts;
  await tick(10_000);
  assert.ok(writes.findLast(write => write.path.includes('other-scope'))!.body.includes('Other agent'), 'a hung workspace does not block other destinations beyond its deadline');
  await tick(); await tick(); await tick();
  assert.ok(attempts > attemptsWhileHeld, 'other destinations can still write');
  const beforeRelease = writes.filter(write => write.path.includes('/scope/')).length;
  assert.equal(beforeRelease, writtenBeforeHang, 'timed-out native writes never overlap on the same destination');
  releaseWrite!(); await settle(); await tick();
  assert.ok(writes.filter(write => write.path.includes('/scope/')).length > beforeRelease);
  assert.ok(writes.findLast(write => write.path.includes('/scope/'))!.body.includes('Final stop'), 'late native completion is repaired with the final snapshot before unbinding');
  const afterUnbind = writes.filter(write => write.path.includes('/scope/')).length;
  api.swarmDebug('bridge', { count: 94 }, 'other'); await tick();
  assert.equal(writes.filter(write => write.path.includes('/scope/')).length, afterUnbind, 'successfully drained destination no longer receives writes');
  api.bindSwarmDebug('ws', '/fixture/project', 'scope');
  rejectWrites = true;
  api.swarmDebug('stop', { label: 'Retry final stop' }, 'ws');
  api.unbindSwarmDebug('ws'); await settle(); await tick(); await tick();
  rejectWrites = false;
  api.swarmDebug('bridge', { count: 95 }, 'other'); await tick();
  assert.ok(writes.findLast(write => write.path.includes('/scope/'))!.body.includes('Retry final stop'), 'failed unbind retains its destination and pending stop until recovery');

  storage.set('spale.swarm.debug', '0'); fire('storage', { key: 'spale.swarm.debug' });
  assert.equal(api.swarmDebugBytes(), 0); assert.equal(timers.size, 0);
  storage.set('spale.swarm.debug', '1'); fire('storage', { key: 'spale.swarm.debug' });
  assert.equal(api.isSwarmDebugEnabled(), true); assert.equal(timers.size, 1);
  storageThrows = true;
  api.setSwarmDebugEnabled(false); assert.equal(api.isSwarmDebugEnabled(), false);
  api.setSwarmDebugEnabled(true); assert.equal(api.isSwarmDebugEnabled(), true, 'runtime switch works when storage is unavailable');
  api.unbindSwarmDebug('ws'); api.unbindSwarmDebug('other');
  await settle(); await tick();
  assert.equal(timers.size, 0, 'detached swarms stop scheduling writes');
  api.bindSwarmDebug('ws', '/fixture/project', 'scope');
  disposeLogger!();
  assert.equal(timers.size, 0, 'hot disposal cancels queued writes');
  assert.ok([...listeners.values()].every(set => set.size === 0), 'hot disposal removes error and storage listeners');
  assert.equal(window.__spaleSwarmDebug, undefined, 'hot disposal removes the old buffer accessor');
  assert.equal(api.swarmDebugBytes(), 0);
  console.log('PASS diagnostics ' + (development ? 'development' : 'release') + ': defaults, opt-in, metadata, no content, bounds, off, failures, serialization, scope and storage.');
}

async function focusRuntime(development: boolean) {
  const bundle = await build({ entryPoints: [focus], bundle: true, write: false, platform: 'node', format: 'cjs',
    define: { __SPALE_SWARM_DEBUG__: String(development), 'import.meta.hot': 'undefined' } });
  const module = { exports: {} as Record<string, (...args: any[]) => any> };
  const window: Record<string, unknown> = {};
  const logs: unknown[] = [];
  let timers = 0;
  let enabled = true;
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, window, TextEncoder,
    localStorage: { getItem: () => enabled ? null : '0' },
    console: { info: (...args: unknown[]) => logs.push(args), warn() {}, error() {} },
    setTimeout: () => { timers++; return timers; }, clearTimeout() {} });
  const api = module.exports;
  const event = { mode: 'global', outcome: 'reader', location: 'tool', agentId: 'private-id', path: '/private/path', text: 'private-output' };
  for (let i = 0; i < 60; i++) api.recordFocusResolution(event);
  api.recordFocusResolution({ ...event, mode: 'private-name' });
  const snapshot = api.focusResolutionDiagnostics();
  assert.equal(timers, 0, 'focus analytics starts no timer or flush');
  const serialized = JSON.stringify(snapshot);
  for (const secret of ['private-id', '/private/path', 'private-output', 'private-name']) assert.ok(!serialized.includes(secret), 'analytics accepts only anonymous categories');
  if (development) {
    assert.equal(snapshot.counts['global:reader:tool'], 60);
    assert.equal(snapshot.events.length, 40, 'diagnostic history is bounded');
    assert.equal(logs.length, 60);
    assert.equal(typeof window.__spaleFocusDiagnostics, 'function');
    enabled = false;
    api.recordFocusResolution(event);
    assert.equal(api.focusResolutionDiagnostics().counts['global:reader:tool'], 60, 'existing debug switch also pauses focus diagnostics');
  } else {
    assert.equal(Object.keys(snapshot.counts).length, 0);
    assert.equal(snapshot.events.length, 0);
    assert.equal(logs.length, 0);
    assert.equal(window.__spaleFocus, undefined);
    assert.equal(window.__spaleFocusDiagnostics, undefined);
  }
}


async function settingsRuntime() {
  const imports = new Map<string, Set<string>>();
  for (const file of [settings, permissionsSection]) {
    const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const names = imports.get(node.moduleSpecifier.text) ?? new Set<string>();
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) if (!item.isTypeOnly) names.add((item.propertyName ?? item.name).text);
      imports.set(node.moduleSpecifier.text, names);
    }
  }
  const effects: Array<() => unknown> = [], values: boolean[] = [];
  let policyRevision = 1, failSave = false;
  const policyValues: Record<string, string> = { 'swarm.diagnostics': 'false' };
  const fixture: any = { inPermissions: false, effects, enabled: false,
    stub(name: string) {
      if (name === 'getAllExtensionManifests') return () => [];
      if (name.endsWith('Store')) {
        const state = () => name === 'useSettingsStore' ? fixture.settings : name === 'useExtensionsStore' ? { installed: {} }
          : name === 'useAndroidStore' ? { toolchain: null, detectToolchain: async () => {} }
          : name === 'useThemeStore' ? { mode: 'dark', setMode() {} } : name === 'useSwarmStore' ? { swarms: {} } : {};
        return Object.assign((selector?: (s: any) => unknown) => selector ? selector(state()) : state(), { getState: state });
      }
      return /^[A-Z_]+$/.test(name) ? {} : () => null;
    },
    setEnabled(value: boolean) { fixture.enabled = value; values.push(value); },
  };
  const norm = (file: string) => file.replaceAll('\\', '/');
  const bundle = await build({ stdin: { contents: `export { SettingsModal } from ${JSON.stringify(norm(settings))};
    export { SwarmPermissionCenter } from ${JSON.stringify(norm(permissionsSection))};
    export { loadSwarmPermissions } from './src/renderer/lib/swarm/permission-policy';
    export { DEFAULT_SETTINGS } from './src/shared/constants';`, resolveDir: root, loader: 'ts' },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'transform',
    define: { __SPALE_SWARM_DEBUG__: 'false' },
    plugins: [{ name: 'mounted-settings-route', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, args => {
        if (args.path === 'react' || args.path === 'react-dom' || args.path === 'lucide-react' || args.path.endsWith('.css')) return { path: args.path, namespace: 'fixture' };
        if (norm(args.importer) === norm(permissionsSection) && args.path.endsWith('/debug-log')) return { path: 'logger-setter', namespace: 'fixture' };
        if (args.path.includes('/stores/') || args.path.endsWith('/AllowButton')) return { path: args.path, namespace: 'fixture' };
        if (norm(args.importer) !== norm(settings)) return;
        if (args.path.endsWith('/SwarmPermissionsSection') || args.path.includes('/shared/')) return;
        return { path: args.path, namespace: 'fixture' };
      });
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
        if (args.path.endsWith('.css')) return { loader: 'js', contents: '' };
        if (args.path === 'react') return { loader: 'js', contents: `export const useState=v=>[typeof v==='function'?v():v,()=>{}];
          export const useRef=v=>({current:v}),useCallback=f=>f,useMemo=f=>f(),useSyncExternalStore=(subscribe,get)=>get();
          export const useEffect=f=>{if(fixture.inPermissions)fixture.effects.push(f)};
          const React={createElement:(type,props,...children)=>({type,props:{...props,children},children}),Fragment:'fragment',useState,useRef,useEffect,useCallback,useMemo,useSyncExternalStore};export default React;` };
        if (args.path === 'react-dom') return { loader: 'js', contents: 'export const createPortal=node=>node;' };
        if (args.path === 'logger-setter') return { loader: 'js', contents: 'export const setSwarmDebugEnabled=value=>fixture.setEnabled(value);' };
        return { loader: 'js', contents: [...(imports.get(args.path) ?? [])].map(name => `export const ${name}=fixture.stub(${JSON.stringify(name)});`).join('\n') };
      });
    } }],
  });
  const module = { exports: {} as any };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, fixture, console,
    window: { spalestudio: {
      swarmPermissionsGet: async () => ({ revision: policyRevision, values: { ...policyValues }, requests: [] }),
      swarmPermissionsSet: async (key: string, value: string) => {
        if (failSave) return { ok: false, error: 'fixture save refused' };
        policyValues[key] = value;
        return { ok: true, snapshot: { revision: ++policyRevision, values: { ...policyValues }, requests: [] } };
      },
    } }, setInterval: () => 1, clearInterval() {},
  });
  fixture.settings = { isOpen: true, activeSection: 'ai-agents', settings: module.exports.DEFAULT_SETTINGS,
    closeSettings() {}, setSection() {}, updateSettings() {} };
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  await module.exports.loadSwarmPermissions();
  const findToggle = (node: any): any => {
    if (!node || typeof node !== 'object') return;
    if (node.type?.name === 'SwarmPermissionsSection') {
      fixture.inPermissions = true;
      try { return findToggle(node.type(node.props)); } finally { fixture.inPermissions = false; }
    }
    if (node.props?.id === 'permission-swarm.diagnostics') return node;
    for (const child of Array.isArray(node) ? node : node.children ?? []) { const found = findToggle(child); if (found) return found; }
  };
  const render = async () => {
    const control = findToggle(module.exports.SettingsModal());
    fixture.inPermissions = true;
    try { module.exports.SwarmPermissionCenter(); } finally { fixture.inPermissions = false; }
    for (const effect of effects.splice(0)) effect();
    await settle();
    return control;
  };
  let toggle = await render();
  assert.ok(toggle, 'the real SettingsModal ai-agents route mounts the diagnostics permission control');
  assert.equal(toggle.props.value, 'false'); assert.equal(fixture.enabled, false);
  toggle.props.onChange({ target: { value: 'true' } }); await settle(); toggle = await render();
  assert.equal(toggle.props.value, 'true'); assert.equal(fixture.enabled, true);
  failSave = true;
  toggle.props.onChange({ target: { value: 'false' } }); await settle(); toggle = await render();
  assert.equal(toggle.props.value, 'true'); assert.equal(fixture.enabled, true, 'an unconfirmed permission change cannot affect the runtime');
  failSave = false;
  toggle.props.onChange({ target: { value: 'false' } }); await settle(); toggle = await render();
  assert.equal(toggle.props.value, 'false'); assert.equal(fixture.enabled, false);
  assert.ok(values.includes(true) && values.includes(false));
  const appSource = ts.createSourceFile('App.tsx', await readFile(path.join(root, 'src/renderer/App.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let mountedCenter = false;
  const findCenter = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(appSource) === 'SwarmPermissionCenter') mountedCenter = true; ts.forEachChild(node, findCenter); };
  findCenter(appSource);
  assert.ok(mountedCenter, 'the app mounts the confirmed-permission runtime listener outside Settings');
  fixture.settings.isOpen = false;
  assert.equal(await render(), undefined, 'the test follows the actual modal visibility and section route');
  console.log('PASS real SettingsModal route fixture: mounted protected diagnostics control, confirmed on/off and failed-save boundary.');
}

async function privacyMutants() {
  const source = await readFile(logger, 'utf8');
  const mutations = [
    [".slice(0, 100)", ''],
    ['output[key] = identity(input[key])', 'output[key] = input[key]'],
    ["wakeReasons.get(input.reason) ?? 'unclassified'", 'input.reason'],
    ["typeof input[key] === 'string' && values.includes(input[key] as string)", "typeof input[key] === 'string'"],
    ["typeof input[key] === 'number' && Number.isFinite(input[key])", 'input[key] !== undefined'],
    ['input.agents.slice(0, 16).map(identity).filter(Boolean)', 'input.agents.slice(0, 16)'],
    ['label: identity(item.label)', 'label: item.label'],
  ];
  for (const [before, after] of mutations) {
    assert.ok(source.includes(before), 'mutation target exists: ' + before);
    await assert.rejects(runtime(false, source.replace(before, after)), (error: any) =>
      error?.code === 'ERR_ASSERTION' && error.message.includes('canaries'), 'privacy mutant must fail the accepted-field canary assertion');
  }
  console.log('PASS seven accepted-field privacy mutants are rejected.');
}

async function main() {
  await runtime(true); await runtime(false);
  await focusRuntime(true); await focusRuntime(false);
  await settingsRuntime();
  await privacyMutants();
  if (process.argv[2]) {
    const out = path.resolve(process.argv[2]);
    const files = await filesIn(out);
    const artifacts = files.filter(file => /\.(js|html|css)$/.test(file));
    const newestSource = Math.max(...await Promise.all([logger, focus, settings, 'vite.renderer.config.ts', 'src/renderer/lib/swarm/controller.ts'].map(async file => (await stat(file)).mtimeMs)));
    assert.ok((await stat(path.join(out, 'index.html'))).mtimeMs >= newestSource, 'release artifact is stale');
    const text = (await Promise.all(artifacts.map(file => readFile(file, 'utf8')))).join('\n');
    for (const marker of ['spale.swarm.debug', 'debug.log', 'swarm.diagnostics']) assert.ok(text.includes(marker), marker + ' is missing from release');
    console.log('PASS supplied release artifacts include the runtime logger and switch.');
  } else console.log('NOT RUN packaged release/native UI: no fresh artifact supplied; runtime/component fixtures only.');
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
