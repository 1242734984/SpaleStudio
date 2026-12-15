// A computer saved without its account: the account is found before ssh is typed, once for all the terminals opened
// on it together, and kept with the computer. One nobody knows is said, and the terminal still opens. The native
// half (which account got in before, and whether one is let in now) is tested in src-tauri/src/sshaccount.rs.
import type { SshAccountTold, SshReach } from '../src/shared/types';

async function main() {
  const asked: SshReach[] = [];
  // The command line each terminal was about to be opened with: the launch is followed up to there and ended.
  const created: string[] = [];
  let tell: () => Promise<SshAccountTold> = async () => ({ host: '', user: '', state: 'unknown', tried: '' });
  const api: Record<string, unknown> = {
    sshAccount: async (reach: SshReach) => { asked.push(reach); return tell(); },
    resourceRequest: async (request: { launchWitness: { shellCommand: string } }) => { created.push(request.launchWitness.shellCommand); return { status: 'refused', reason: 'the check ends here' }; },
    terminalRuntimeStates: async () => [],
    terminalDetectShells: async () => [{ path: 'cmd.exe', isDefault: true }],
    saveSettings: async () => true,
  };
  (globalThis as { window?: unknown }).window = {
    spalestudio: new Proxy(api, { get: (target, key) => (key in target ? target[key as string] : typeof key === 'string' && key.startsWith('on') ? () => () => { } : async () => null) }),
    setTimeout, clearTimeout,
    addEventListener() { }, removeEventListener() { }, dispatchEvent() { return true; },
    matchMedia: () => ({ matches: false, addEventListener() { }, removeEventListener() { } }),
  };
  const Module = await import('node:module');
  const loader = Module.default as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const realLoad = loader._load;
  const inert: unknown = new Proxy(function () { }, { get: (_target, key) => (key === 'then' ? undefined : key === '__esModule' ? true : inert), apply: () => inert });
  loader._load = function (this: unknown, request: string, ...rest: unknown[]) { return request === 'flexlayout-react' ? inert : realLoad.call(this, request, ...rest); };

  const { openSshSession } = await import('../src/renderer/lib/ssh-open');
  const open = (signal?: AbortSignal) => openSshSession(sshComputer('desk')!, null, signal ? { signal } : {}, true)
    .then(() => 'opened', (error: Error) => { if (!error.message.includes('the check ends here') && error.name !== 'AbortError') throw error; return error.name; });
  const { sshComputer } = await import('../src/renderer/stores/ssh-computers-store');
  const { useSettingsStore } = await import('../src/renderer/stores/settings-store');
  const { useToastStore } = await import('../src/renderer/stores/toast-store');

  let failures = 0;
  function check(name: string, ok: boolean, detail?: unknown): void {
    if (ok) { console.log(`PASS  ${name}`); return; }
    failures++;
    console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
  }
  const save = (user: string) => useSettingsStore.setState((state) => ({ settings: { ...state.settings, sshComputers: [{ id: 'desk', name: 'Desk', host: '192.168.50.3', user }] } }) as never);
  const reset = () => { asked.length = 0; created.length = 0; useToastStore.setState({ toasts: [] }); };
  const lines = () => created;
  const toasts = () => useToastStore.getState().toasts.map((toast) => toast.message);

  save('alex');
  await open();
  check('a computer with its account is opened without asking anything', asked.length === 0 && lines()[0].includes('ssh -t alex@192.168.50.3 '), { asked, lines: lines() });

  reset(); save('');
  let release: (() => void) | undefined;
  tell = () => new Promise((resolve) => { release = () => resolve({ host: '192.168.50.3', user: 'alex', state: 'in', tried: 'alex' }); });
  const opening = [1, 2, 3].map(() => open());
  await new Promise((resolve) => setTimeout(resolve, 20));
  check('no ssh is typed before the account is known', created.length === 0 && asked.length === 1, { asked, created: created.length });
  release?.();
  await Promise.all(opening);
  check('three terminals at once ask once and all sign in with that account', asked.length === 1 && created.length === 3 && lines().every((line) => line.includes('ssh -t alex@192.168.50.3 ')), lines());
  check('the account is kept with the computer', sshComputer('desk')?.user === 'alex');
  check('the native side was told where, and no account', asked[0].host === '192.168.50.3' && asked[0].user === '' && asked[0].id === 'desk', asked[0]);
  check('nothing was said about it', toasts().length === 0, toasts());

  reset(); save('');
  tell = async () => ({ host: '192.168.50.3', user: '', state: 'refused', tried: 'sam' });
  await open();
  check('an account nobody knows: the terminal opens as before', created.length === 1 && lines()[0].includes('ssh -t 192.168.50.3 ') && sshComputer('desk')?.user === '', lines());
  check('and it is said who was turned away and where to write the account', toasts().length === 1 && toasts()[0].includes('Desk did not let sam in') && toasts()[0].includes('Settings > SSH'), toasts());

  reset(); save('');
  tell = async () => ({ host: '192.168.50.3', user: 'alex', state: 'refused', tried: 'alex' });
  await open();
  check('an account that got in before is used even when the computer turns it away now', sshComputer('desk')?.user === 'alex' && lines()[0].includes('alex@192.168.50.3') && toasts().length === 0, { lines: lines(), toasts: toasts() });

  reset(); save('');
  tell = async () => { throw new Error('older build'); };
  await open();
  check('a native side that cannot tell changes nothing', created.length === 1 && lines()[0].includes('ssh -t 192.168.50.3 ') && toasts().length === 0, lines());

  reset(); save('');
  const stop = new AbortController();
  tell = async () => { stop.abort(); return { host: '192.168.50.3', user: 'alex', state: 'in', tried: 'alex' }; };
  const stopped = await open(stop.signal);
  check('a launch cancelled while it was found out opens nothing', stopped === 'AbortError' && created.length === 0, { stopped, created: created.length });

  if (failures) { console.log(`${failures} failed`); process.exit(1); }
  console.log('ssh account checks passed');
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
