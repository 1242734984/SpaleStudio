// SpaleStudio on a saved computer is not open, so a terminal asked for there is refused. The person is asked once
// whether to start it, and the terminals go on in their own tiles with the agents that were picked. The native half
// (the start task made over there) is tested in src-tauri/src/terminal_host.rs.
import type { SshReach } from '../src/shared/types';

const SAID_CLOSED = 'SpaleStudio is not open on this computer.\r\nOpen SpaleStudio here, or let your other computers start it (Settings > SSH on this computer).\r\n';
const SAID_OFF = 'SpaleStudio is not open on this computer, and starting it from your other computers is turned off here.\r\nOpen SpaleStudio here, or turn it back on in Settings > SSH > This computer.\r\n';
const SAID_NO_ADMIN = 'Administrator terminals are not allowed on this computer yet.\r\nAllow them once in Settings > SSH on this computer.\r\n';
const END = 'No terminal was opened there.\r\nConnection to 192.168.50.3 closed.\r\n\r\nC:\\proj>';

async function main() {
  let feed: (id: string, data: string) => void = () => { };
  const typed: Array<[string, string]> = [];
  const asked: string[][] = [];
  const allowed: Array<[SshReach, string]> = [];
  let answer: () => Promise<boolean> = async () => true;
  let allow: () => Promise<boolean> = async () => true;
  const api: Record<string, unknown> = {
    onTerminalData: (cb: typeof feed) => { feed = cb; return () => { }; },
    terminalWrite: async (id: string, data: string) => { typed.push([id, data]); return true; },
    showConfirmDialog: async (...args: string[]) => { asked.push(args); return answer(); },
    sshStudioAllowOpen: async (reach: SshReach, name: string) => { allowed.push([reach, name]); return allow(); },
    terminalRuntimeStates: async () => [],
    saveSettings: async () => true,
  };
  (globalThis as { window?: unknown }).window = {
    spalestudio: new Proxy(api, { get: (target, key) => (key in target ? target[key as string] : typeof key === 'string' && key.startsWith('on') ? () => () => { } : async () => null) }),
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() { }, removeEventListener() { }, dispatchEvent() { return true; },
    matchMedia: () => ({ matches: false, addEventListener() { }, removeEventListener() { } }),
  };
  const Module = await import('node:module');
  const loader = Module.default as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const realLoad = loader._load;
  const inert: unknown = new Proxy(function () { }, { get: (_target, key) => (key === 'then' ? undefined : key === '__esModule' ? true : inert), apply: () => inert });
  loader._load = function (this: unknown, request: string, ...rest: unknown[]) { return request === 'flexlayout-react' ? inert : realLoad.call(this, request, ...rest); };

  const { noTerminalThere, watchNoTerminalThere } = await import('../src/renderer/lib/ssh-studio-closed');
  const { useTerminalStore } = await import('../src/renderer/stores/terminal-store');
  const { useSshLaunchStore, sshLaunchPending } = await import('../src/renderer/lib/ssh-launch');
  const { beginTerminalIO } = await import('../src/renderer/lib/terminal-io');
  const { useToastStore } = await import('../src/renderer/stores/toast-store');

  let failures = 0;
  function check(name: string, ok: boolean, detail?: unknown): void {
    if (ok) { console.log(`PASS  ${name}`); return; }
    failures++;
    console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
  }

  check('a computer whose SpaleStudio is closed is told', noTerminalThere(SAID_CLOSED + END) === 'closed');
  check('also in a narrow tile that breaks the lines, with colours between', noTerminalThere('\x1b[2J\x1b[HSpaleStudio is not\r\n open on this comp\r\nuter.\x1b[m\r\nOpen it\r\nNo terminal was op\r\nened there.\r\nConnection to 192.1\r\n68.50.3 closed.') === 'closed');
  check('administrator terminals not allowed there is told apart', noTerminalThere(SAID_NO_ADMIN + END) === 'no-admin');
  check('starting it turned off there is left as it was said', noTerminalThere(SAID_OFF + END) === null);
  check('nothing is concluded while that ssh is still on', noTerminalThere(SAID_CLOSED + 'No terminal was opened there.\r\n') === null);
  check('an agent that only writes about it changes nothing', noTerminalThere(`The message "${SAID_CLOSED}" means the app is closed.\r\n> `) === null);

  const wait = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
  let next = 0;
  const computer = (id: string, admin = false) => ({ id, name: 'Desk', host: '192.168.50.3', user: 'alex', admin });
  const open = (desk: ReturnType<typeof computer>, cliId: string) => {
    const id = `t${++next}`;
    useTerminalStore.setState((state) => ({ sessions: [...state.sessions, { id, name: 'Desk', type: 'terminal', createdAt: next } as never] }));
    beginTerminalIO(id);
    watchNoTerminalThere(id, desk, { computerId: desk.id, password: false, command: cliId === 'codex' ? 'codex' : 'claude', cliId });
    return id;
  };
  const reset = () => { typed.length = 0; asked.length = 0; allowed.length = 0; useToastStore.setState({ toasts: [] }); };

  let desk = computer('desk-1');
  let release: (() => void) | undefined;
  answer = () => new Promise((resolve) => { release = () => resolve(true); });
  const [one, two] = [open(desk, 'claude-code'), open(desk, 'codex')];
  feed(one, SAID_CLOSED); feed(one, END); feed(two, SAID_CLOSED + END);
  await wait();
  check('two terminals on one computer ask once', asked.length === 1 && asked[0][0] === 'SpaleStudio is not open on Desk', asked);
  check('nothing is started or typed before the answer', allowed.length === 0 && typed.length === 0);
  release?.(); await wait();
  check('it is made startable once, at that computer', allowed.length === 1 && allowed[0][0].host === '192.168.50.3' && allowed[0][0].user === 'alex' && allowed[0][1] === 'Desk', allowed);
  check('both terminals sign in again in their own tiles', typed.length === 2 && new Set(typed.map(([id]) => id)).size === 2 && typed.every(([, line]) => /^ssh -t alex@192\.168\.50\.3 ".*attach\.cmd"\r$/.test(line)), typed);
  check('with the agents that were picked still to start', sshLaunchPending(one) && sshLaunchPending(two) && useSshLaunchStore.getState().cliBySession[one] === 'claude-code' && useSshLaunchStore.getState().cliBySession[two] === 'codex');
  feed(one, SAID_CLOSED + END); await wait();
  check('a computer that is still closed after that is not asked about again', asked.length === 1 && typed.length === 2, asked);

  reset(); answer = async () => false; desk = computer('desk-2');
  feed(open(desk, 'codex'), SAID_CLOSED + END); await wait();
  check('a no starts nothing and types nothing', asked.length === 1 && allowed.length === 0 && typed.length === 0);

  reset(); answer = async () => true; allow = async () => { throw new Error('Starting SpaleStudio from your other computers is turned off on Desk.'); }; desk = computer('desk-3');
  feed(open(desk, 'codex'), SAID_CLOSED + END); await wait();
  check('why it could not be started is said, and nothing is typed', typed.length === 0 && useToastStore.getState().toasts.some((toast) => toast.message.includes('turned off on Desk')), useToastStore.getState().toasts);

  reset(); allow = async () => true; desk = computer('desk-4', true);
  const high = open(desk, 'codex');
  feed(high, SAID_CLOSED + END); await wait();
  check('an administrator terminal is asked for again as one', typed.length === 1 && typed[0][1].includes('attach.cmd --admin'), typed);
  feed(high, SAID_NO_ADMIN + END); await wait();
  check('where those are not allowed, a terminal without those rights is offered', asked.length === 2 && asked[1][0] === 'Administrator terminals are not allowed on Desk' && typed.length === 2 && !typed[1][1].includes('--admin'), { asked, typed });

  reset(); desk = computer('desk-5');
  answer = () => new Promise((resolve) => { release = () => resolve(true); });
  const closedTile = open(desk, 'codex');
  feed(closedTile, SAID_CLOSED + END); await wait();
  useTerminalStore.setState((state) => ({ sessions: state.sessions.filter((session) => session.id !== closedTile) }));
  release?.(); await wait();
  check('a tile closed while the question stood gets nothing typed', typed.length === 0, typed);

  if (failures) { console.log(`${failures} failed`); process.exit(1); }
  console.log('ssh studio closed checks passed');
  process.exit(0);
}
void main();
