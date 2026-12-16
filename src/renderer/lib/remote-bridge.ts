/**
 * The window's own calls as part of the one protocol (docs/protocol.md, "The window's calls").
 *
 * The window calls the native side by name: `window.spalestudio.boardSummary()`. In the protocol that same call
 * is the method `bridge.boardSummary`, its arguments in `args`, and both come in through one place: `request` in
 * `src-tauri/src/window_init.js`. The window makes every call. A client outside the window makes the ones listed
 * here, which only read, and gives them nothing but short words and numbers: never a path, so the rule that
 * files and Git stay inside project folders (`remote-files.ts`) holds for these calls too.
 *
 * What changes something is not on the list, and that is on purpose. The window keeps what it shows in its own
 * stores; a change made behind them (a terminal started, a workspace saved, a setting written) would leave the
 * window showing what is no longer true. Changes go through the protocol's own methods, which make them the way
 * the window does. Neither is anything that holds or hands out a secret or the access to this computer.
 */

type Params = Record<string, unknown>;

declare module '../../shared/types' {
  interface IpcApi {
    /**
     * The protocol's one way in: `bridge.<name>` with `args`, or a method the page answers. `conn` is the
     * connection of a client outside the window; the window's own requests have none.
     */
    request?: (method: string, params?: Params, conn?: number) => unknown;
    /** The page hands over the answerer of its own methods and their names. */
    answerRequests?: (answer: ((method: string, params: Params, conn?: number) => unknown) | null, names?: string[]) => void;
  }
}

export const BRIDGE_PREFIX = 'bridge.';

/** The calls a client outside the window may make: each only reads, and takes at most words and numbers. */
export const BRIDGE_READS: ReadonlySet<string> = new Set([
  // The app and the computer it runs on.
  'getSettings', 'getHomePath', 'getPlaces', 'networkGetMode', 'gameModeGet', 'extensionsList',
  'toolchainDetectAll', 'terminalDetectShells', 'agentHooksList', 'resourceSnapshot',
  // Which browser is which, on this computer and on the others.
  'ownBrowsers', 'browserPlaces',
  // Projects and their workspaces.
  'projectGetRecent', 'workspaceList', 'workspacePresets', 'workspaceWindows', 'workspaceGetLast',
  // Terminals and agents, as the native side sees them.
  'terminalList', 'terminalRuntimeStates', 'agentBusList', 'usageSummary',
  // What was typed and kept.
  'getHistory', 'searchHistory', 'getSnippets', 'searchSnippets',
  // Notes and study.
  'notesGetAll', 'notesSearch', 'notebooksGetAll', 'studyStatsGet', 'studySessionsGet',
  // The Board and Memory.
  'boardProjectsGet', 'boardSummary', 'boardTasksGet',
  'memoryHubsGet', 'memorySummary', 'memoryNotesGet', 'memorySearch',
  // Android devices.
  'androidListDevices', 'androidListAvds', 'androidDetectToolchain',
]);

const MOST_ARGS = 4;
const MOST_TEXT = 200;
/** A word or a short phrase: nothing that could name a file, a folder, a drive or an address. */
const PLAIN = /^[^/\\:\u0000-\u001f\u007f]*$/;

/** The arguments of an outside call, or the reason they are refused. */
export function bridgeArgs(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MOST_ARGS) throw new Error(`Such a call takes at most ${MOST_ARGS} values.`);
  for (const one of value) {
    const fine = one === null || typeof one === 'boolean' || (typeof one === 'number' && Number.isFinite(one))
      || (typeof one === 'string' && one.length <= MOST_TEXT && PLAIN.test(one));
    if (!fine) throw new Error('Such a call takes short words and numbers only, never a path.');
  }
  return [...value];
}

/** The name of the window's call a method stands for, or null when the method is not one. */
export function bridgeName(method: unknown): string | null {
  if (typeof method !== 'string' || !method.startsWith(BRIDGE_PREFIX)) return null;
  const name = method.slice(BRIDGE_PREFIX.length);
  return /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(name) ? name : null;
}

/**
 * Answers `bridge.<name>` for a client outside the window, or null when the method is not such a call. The call
 * itself is made through the same `request` the window's own calls go through.
 */
export function outsideBridge(method: unknown): ((p: Params) => unknown) | null {
  const name = bridgeName(method);
  if (!name) return null;
  return (p) => {
    if (!BRIDGE_READS.has(name)) throw new Error("Only SpaleStudio's own window makes that call.");
    const args = bridgeArgs(p.args);
    const request = window.spalestudio.request;
    if (!request) throw new Error('This SpaleStudio does not do that.');
    return request(`${BRIDGE_PREFIX}${name}`, { args });
  };
}

/** The page's own methods about these calls. */
export function remoteBridgeMethods(): Record<string, (p: Params) => unknown> {
  return {
    // Which of the window's calls a client outside the window may make.
    'bridge.calls': () => ({ calls: [...BRIDGE_READS].sort(), mostArgs: MOST_ARGS, mostText: MOST_TEXT }),
  };
}
