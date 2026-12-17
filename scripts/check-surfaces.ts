import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

async function main() {
  let failures = 0;
  function check(name: string, ok: boolean, detail?: unknown): void {
    if (ok) { console.log(`PASS  ${name}`); return; }
    failures++;
    console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
  }

  type Entry = { key: string; kind: string; contents: string[] };
  const calls: string[] = [];
  const events: string[] = [];
  const details: unknown[] = [];
  const state = {
    open: null as string | null,
    stage: null as unknown,
    entries: [] as Entry[],
    activeKey: null as string | null,
    present: new Set<string>(),
    front: { visible: [] as string[], front: null as string | null },
    maximised: false,
    createResult: 'new-swarm' as string | null,
  };
  const hookStore = <S,>(getter: () => S) =>
    Object.assign((sel: (s: S) => unknown) => sel(getter()), { getState: getter, setState: () => {}, subscribe: () => () => {} });
  const rowsState = () => ({
    entries: state.entries, activeKey: state.activeKey,
    activate: (k: string) => { calls.push(`activate:${k}`); state.activeKey = k; },
    goToTool: async (k: string) => { calls.push(`goToTool:${k}`); },
    morphActive: (k: string) => { calls.push(`morphActive:${k}`); },
    createSwarmWorkspace: () => { calls.push('createSwarmWorkspace'); return state.createResult; },
    createToolWindow: (k: string, o?: { newWorkspace?: boolean }) => { calls.push(`createToolWindow:${k}${o?.newWorkspace ? ':new-workspace' : ''}`); return 'new-tool-' + k; },
  });
  const dockState = () => ({
    _version: 0, bump: () => { calls.push('bump'); },
    model: {
      getMaximizedTabset: () => state.maximised ? { getId: () => 'ts-max' } : null,
      doAction: () => { calls.push('unmaximise'); state.maximised = false; },
    },
    toggleSwarm: () => { calls.push('toggleSwarm'); },
    toggleBoard: () => { calls.push('toggleBoard'); },
    toggleMemory: () => { calls.push('toggleMemory'); },
  });
  const destState = () => ({
    open: state.open,
    close: () => { calls.push('destination.close'); state.open = null; },
    show: (k: string) => { calls.push(`destination.show:${k}`); state.open = k; },
    land: () => { calls.push('destination.land'); state.open = 'dashboard'; },
  });
  const TOOL_TAB: Record<string, string> = {
    swarm: 'dock_spale_swarm', chat: 'dock_spale_chat', board: 'dock_spale_board', memory: 'dock_spale_memory',
    skills: 'dock_spale_skills', emulator: 'dock_android_preview',
    dashboard: 'dock_spale_dashboard', plugins: 'dock_spale_plugins',
  };
  const TOOL_OF_TAB = Object.fromEntries(Object.entries(TOOL_TAB).map(([k, v]) => [v, k]));
  const ports: Record<string, object> = {
    '/stores/open-workspaces-store': { useOpenWorkspacesStore: hookStore(rowsState), toolPresent: (k: string) => state.present.has(k), TOOL_TAB },
    '/stores/dock-store': { useDockStore: hookStore(dockState) },
    '/stores/destination-store': { useDestinationStore: hookStore(destState) },
    '/stores/space-stage-store': { PARK_SPACE_SETUP_EVENT: 'spalestudio:park-space-setup', useSpaceStageStore: hookStore(() => ({ stage: state.stage })) },
    '/layout/places': { dockFront: () => state.front },
    '/layout/open-items': {
      toolOfTab: (id: string) => TOOL_OF_TAB[id] ?? null,
      sessionOfTab: (id: string) => { for (const p of ['dock_terminal_', 'dock_agent_']) if (id.startsWith(p)) return id.slice(p.length) || null; return null; },
    },
    '/open-spale-chat': { openNewSpaleChat: async () => { calls.push('openNewSpaleChat'); return 'new-chat'; }, openSpaleChat: (id?: string) => { calls.push(`openSpaleChat${id ? ':' + id : ''}`); } },
    'flexlayout-react': { Actions: { maximizeToggle: (id: string) => ({ type: 'maximize', id }) } },
  };
  (globalThis as unknown as { window: unknown }).window = {
    dispatchEvent: (e: Event) => { events.push(e.type); details.push((e as CustomEvent).detail); return true; },
  };

  const Module = (await import('node:module')).default as unknown as { _load: (request: string, ...args: unknown[]) => unknown };
  const load = Module._load;
  Module._load = function (request: string, ...args: unknown[]) {
    const r = request.replace(/\\/g, '/');
    const key = Object.keys(ports).find((k) => r === k || r.endsWith(k));
    if (key) return ports[key];
    return load.call(this, request, ...args);
  };
  let m: typeof import('../src/renderer/lib/surfaces');
  try { m = await import('../src/renderer/lib/surfaces'); } finally { Module._load = load; }
  const { SURFACES, workModes, openSurface, activeSurface, useActiveSurface, surfaceOnScreen } = m;

  const reset = () => {
    calls.length = 0; events.length = 0; details.length = 0;
    state.open = 'dashboard'; state.stage = null; state.entries = []; state.activeKey = null;
    state.present.clear(); state.front = { visible: [], front: null }; state.maximised = false; state.createResult = 'new-swarm';
  };
  const before = (a: string, b: string) => calls.indexOf(a) >= 0 && calls.indexOf(b) >= 0 && calls.indexOf(a) < calls.indexOf(b);
  const PARK = 'spalestudio:park-space-setup';

  {
    check('five surfaces, in the order the top bar shows them: Space · Swarm · Chat · Board · Memory',
      SURFACES.map((s) => s.id).join(',') === 'space,swarm,chat,board,memory', SURFACES.map((s) => s.id));
    check('the words on the switch', SURFACES.map((s) => s.label).join(',') === 'Space,Swarm,Chat,Board,Memory', SURFACES.map((s) => s.label));
    check('and the full names, for the tooltips',
      SURFACES.map((s) => s.title).join(',') === 'SpaleSpace,SpaleSwarm,SpaleChat,SpaleBoard,SpaleMemory', SURFACES.map((s) => s.title));
    check('each draws with its own mark from home-marks, named by kind', SURFACES.every((s) => s.mark === s.id), SURFACES.map((s) => s.mark));
    check('every handler is a function', SURFACES.every((s) => typeof s.handler === 'function'));
    check('every surface has a tagline and a description', SURFACES.every((s) => s.tagline.length > 0 && s.desc.length > 0));
    check('the hues are distinct, so no two surfaces share a colour', new Set(SURFACES.map((s) => s.hue)).size === SURFACES.length, SURFACES.map((s) => s.hue));
    check('Space is the recommended start and Swarm the advanced one, as the wizard says',
      SURFACES.find((s) => s.id === 'space')?.tag === 'recommended' && SURFACES.find((s) => s.id === 'swarm')?.tag === 'advanced');
    check('workModes is the four you can START — Chat is only ever opened',
      workModes.map((s) => s.id).join(',') === 'space,swarm,board,memory', workModes.map((s) => s.id));
    check('and they are the same objects, not copies', workModes.every((w) => SURFACES.includes(w)));

    const src = readFileSync(join(__dirname, '..', 'src', 'renderer', 'lib', 'surfaces.ts'), 'utf8');
    const ast = ts.createSourceFile('surfaces.ts', src, ts.ScriptTarget.Latest, true);
    let table: ts.ArrayLiteralExpression | undefined;
    (function visit(n: ts.Node) {
      if (ts.isVariableDeclaration(n) && n.name.getText(ast) === 'SURFACES' && n.initializer && ts.isArrayLiteralExpression(n.initializer)) table = n.initializer;
      ts.forEachChild(n, visit);
    })(ast);
    const inline = table?.elements.every((el) => ts.isObjectLiteralExpression(el)
      && el.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(ast) === 'handler' && ts.isArrowFunction(p.initializer)));
    check('SURFACES is an array literal whose handlers are inline arrow functions (the AST contract)', inline === true);
    check('the Chat handler is openSpaleChat — the same door the sidebar’s thread list uses', /id: 'chat'[\s\S]{0,600}?handler: \(\) => \{ openSpaleChat\(\); \}/.test(src));
  }

  {
    reset(); openSurface('chat'); openSurface('chat');
    check('every Chat press requests a new persisted conversation', calls.filter(c => c === 'openNewSpaleChat').length === 2 && !calls.includes('openSpaleChat'), calls);
    check('Chat closes the covering destination before creation', before('destination.close', 'openNewSpaleChat') && state.open === null, calls);
    const chatDoor = readFileSync(join(__dirname, '..', 'src', 'renderer', 'lib', 'open-spale-chat.ts'), 'utf8');
    check('Chat navigation parks setup and opens its app-owned destination', chatDoor.includes('PARK_SPACE_SETUP_EVENT') && chatDoor.includes("useDestinationStore.getState().show('chat')"));

    for (const kind of ['board', 'memory'] as const) {
      for (const existing of [false, true]) {
        reset(); if (existing) state.present.add(kind);
        openSurface(kind); openSurface(kind);
        check(`${kind}: two presses request two independent tool windows (existing=${existing})`, calls.filter(c => c === `createToolWindow:${kind}`).length === 2, calls);
        check(`${kind}: ownership is delegated without morphing or fronting another row`, !calls.some(c => /^(morphActive|goToTool|activate|toggle)/.test(c)), calls);
        check(`${kind}: parks setup and removes the destination before creation`, events[0] === PARK && before('destination.close', `createToolWindow:${kind}`), {calls, events});
      }
    }
    reset(); openSurface('board', { newWorkspace: true });
    check('the "+" menu’s New workspace reaches the row store as a request for a workspace of its own',
      calls.includes('createToolWindow:board:new-workspace'), calls);
    for (const existing of [false, true]) {
      reset(); if (existing) state.present.add('swarm');
      openSurface('swarm'); openSurface('swarm');
      check(`Swarm always creates a fresh workspace (existing=${existing})`, calls.filter(c => c === 'createSwarmWorkspace').length === 2 && !calls.includes('goToTool:swarm'), calls);
      check('Swarm reveals its new setup after creating its scope', before('destination.close', 'createSwarmWorkspace') && before('createSwarmWorkspace', 'toggleSwarm') && events.filter(e => e === 'spalestudio:open-swarm-builder').length === 2, {calls, events});
    }
    reset(); state.createResult = null; openSurface('swarm');
    check('a refused Swarm creation opens no detached setup', !calls.includes('toggleSwarm') && !events.includes('spalestudio:open-swarm-builder'), {calls, events});

    for (const active of [null, 'space', 'swarm']) {
      reset(); state.entries = [{key:'space',kind:'terminals',contents:['terminals']},{key:'swarm',kind:'swarm',contents:['swarm']}]; state.activeKey = active;
      state.stage = {name:'existing draft'};
      openSurface('space'); openSurface('space');
      check(`Space requests fresh setup on every press (active=${active})`, events.length === 2 && events.every(e => e === 'spalestudio:new-workspace') && details.every(d => (d as {fresh?:boolean})?.fresh === true), {events, details});
      check('Space does not front or change an existing workspace', !calls.some(c => c.startsWith('activate:')) && state.activeKey === active && state.open === null, calls);
    }
  }
  {
    const at = (front: string | null, visible: string[] = front ? [front] : []) => { state.front = { visible, front }; return activeSurface(); };
    reset(); state.open = 'dashboard';
    check('nothing is lit while the Dashboard covers the work area (the resting state)', at('dock_spale_chat') === null);
    state.open = 'skills';
    check('nor while any other destination does', at('dock_spale_swarm') === null);
    state.open = null; state.stage = { name: 'draft', step: 'layout', mode: 'create' };
    check('the SpaleSpace wizard on screen lights Space, whatever the dock holds', at('dock_spale_chat') === 'space');
    state.stage = null;
    check('a destination outranks the wizard', (state.open = 'plugins', at(null)) === null);
    state.open = null;

    check('the chat tab in front lights Chat', at('dock_spale_chat') === 'chat');
    check('the swarm tab in front lights Swarm', at('dock_spale_swarm') === 'swarm');
    check('the board tab in front lights Board', at('dock_spale_board') === 'board');
    check('the memory tab in front lights Memory', at('dock_spale_memory') === 'memory');
    check('a terminal tab in front lights Space — a grid of shells is a SpaleSpace, named or not',
      at('dock_terminal_t1') === 'space' && at('dock_agent_t2') === 'space');
    check('a tab that is no surface (Skills, files, history) lights nothing',
      at('dock_spale_skills') === null && at('dock_files') === null);
    check('what was last pointed at wins over what else is visible', at('dock_spale_board', ['dock_terminal_t1', 'dock_spale_board']) === 'board');

    check('unpointed: a tool with the dock to itself is what is on screen', at(null, ['dock_spale_memory']) === 'memory');
    check('unpointed: beside the grid, the grid', at(null, ['dock_spale_memory', 'dock_terminal_t1']) === 'space');
    check('unpointed: an empty dock lights nothing', at(null, []) === null);
    check('unpointed: a Skills tab alone lights nothing', at(null, ['dock_spale_skills']) === null);
    check('surfaceOnScreen is the pure half, exported for the same read elsewhere',
      surfaceOnScreen({ visible: ['dock_spale_chat'], front: 'dock_spale_chat' }) === 'chat');
    check('useActiveSurface exists for the components that must re-render on it', typeof useActiveSurface === 'function');
  }

  {
    const file = (...p: string[]) => readFileSync(join(__dirname, '..', 'src', 'renderer', ...p), 'utf8');
    const sw = file('components', 'layout', 'SurfaceSwitch.tsx');
    const topbar = file('components', 'layout', 'TopBar.tsx');
    const sidebar = file('components', 'layout', 'Sidebar.tsx');
    const css = file('styles', 'components.css');
    const marks = file('components', 'layout', 'home-marks.tsx');

    check('header actions call openSurface without subscribing to the active surface',
      sw.includes('openSurface(s.id)') && !sw.includes('useActiveSurface'));
    check('the sidebar’s "+" New workspace menu always asks for a workspace of its own',
      sidebar.includes('openSurface(mode.id, { newWorkspace: true })'));
    check('header exposes creation actions without permanent pressed state',
      sw.includes('role="group"') && sw.includes('aria-label="Create"') && !sw.includes('aria-pressed') && sw.includes('type="button"') && sw.includes('title={`New ${s.label}`}'));
    check('its marks are the hand-drawn ones, at 16px', sw.includes('<KindMark kind={s.mark} size={16}'));
    check('the top bar mounts it', topbar.includes('<SurfaceSwitch />'));
    check('the switch is a no-drag island in the drag strip',
      /className="topbar-switch no-drag"/.test(sw) || /\.topbar-switch\s*\{[^}]*-webkit-app-region:\s*no-drag/.test(css));
    check('and is centred on the window, not between the clusters',
      /\.topbar\s*\{[^}]*position:\s*relative/.test(css) && /\.topbar-switch\s*\{[^}]*position:\s*absolute[^}]*left:\s*50%/.test(css));
    const chatSidebar = file('components', 'chat', 'SidebarChats.tsx');
    check('the sidebar lights only the selected conversation while Chat is visible',
      sidebar.includes('<SidebarChats collapsed={collapsed} computers={computers} />')
      && chatSidebar.includes("const chatVisible = useDestinationStore(s => s.open === 'chat');")
      && chatSidebar.includes('const selected = chatVisible && !remotePage && thread.id === selectedId;'));
    check('every surface mark exists in home-marks', SURFACES.every((s) => new RegExp(`^  ${s.mark}: \\(`, 'm').test(marks)), SURFACES.map((s) => s.mark));
    check('no Home machinery is reachable from the surface table',
      !/openHome|dismissHome|homeOpen|setHomeOpen|'home'|dock_welcome/.test(readFileSync(join(__dirname, '..', 'src', 'renderer', 'lib', 'surfaces.ts'), 'utf8')));
  }

  console.log(failures === 0 ? '\nAll surface checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
