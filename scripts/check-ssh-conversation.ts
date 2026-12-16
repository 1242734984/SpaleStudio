// A Claude Code on another computer comes back into the very conversation it held, and what was said in it shows here:
// which of that computer's sessions is the one in a tile, what moves a tile to another conversation, how a long one
// arrives in parts, and how what is read there and what is said here make one list. The native half (the visit, the
// part of a long file that is fetched, the paging) is tested in src-tauri/src/sshconversation.rs.
import type { SshConversationRun, TerminalSession } from '../src/shared/types';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

async function main() {
  let runs: SshConversationRun[] = [];
  const reads: string[] = [];
  let answer: (conversation: string, cursor: string) => unknown = () => ({ messages: [], more: false });
  const named: Array<{ user: string; reply: string }> = [];
  const api: Record<string, unknown> = {
    terminalSshConversations: async () => runs,
    terminalSshConversationRead: async (_id: string, _there: unknown, _key: string, conversation: string, cursor: string) => {
      reads.push(`${conversation.slice(0, 1)}:${cursor}`);
      const given = answer(conversation, cursor);
      if (given instanceof Error) throw given;
      return given;
    },
    nameConversation: async (exchange: { user: string; reply: string }) => { named.push(exchange); return { ok: true, title: 'Fix the harbour lights' }; },
  };
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  (globalThis as { window?: unknown }).window = {
    spalestudio: new Proxy(api, { get: (target, key) => (key in target ? target[key as string] : typeof key === 'string' && key.startsWith('on') ? () => () => { } : async () => null) }),
    setTimeout, clearTimeout, localStorage: (globalThis as { localStorage?: unknown }).localStorage,
    addEventListener() { }, removeEventListener() { },
    matchMedia: () => ({ matches: false, addEventListener() { }, removeEventListener() { } }),
  };
  const Module = await import('node:module');
  const loader = Module.default as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const realLoad = loader._load;
  const inert: unknown = new Proxy(function () { }, { get: (_target, key) => (key === 'then' ? undefined : key === '__esModule' ? true : inert), apply: () => inert });
  loader._load = function (this: unknown, request: string, ...rest: unknown[]) { return request === 'flexlayout-react' ? inert : realLoad.call(this, request, ...rest); };

  const { chooseRun, movesConversation, typedLine, bringPast, startSshConversations, FIND_MS, PAST_TIMING } = await import('../src/renderer/lib/ssh-conversation');
  const { useRemotePastStore } = await import('../src/renderer/lib/remote-past');
  const { setPast, reportedMessages, pastMessages, noteSaid, observeTileReport } = await import('../src/renderer/lib/tile-reports');
  const { conversationTitle } = await import('../src/renderer/lib/tile-titles');
  const { useSshLaunchStore, tileConversationThere } = await import('../src/renderer/lib/ssh-launch');
  const { useTerminalStore } = await import('../src/renderer/stores/terminal-store');
  const { emitTerminalInput } = await import('../src/renderer/lib/swarm/terminal-feed');

  let failures = 0;
  let passed = 0;
  function check(name: string, ok: boolean, detail?: unknown): void {
    if (ok) { passed++; console.log(`PASS  ${name}`); return; }
    failures++;
    console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
  }
  const wait = (ms = 20) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const run = (conversation: string, cwd: string, started: number, pid = 1): SshConversationRun => ({ pid, conversation, cwd, started });
  const none = new Set<string>();

  // Which session is the tile's.
  const t = 1_000_000_000_000;
  check('the one it knows is the one, wherever it is', chooseRun([run(A, '/a', t), run(B, '/b', t)], { known: B, folder: '/a' }, none)?.conversation === B);
  check('the only one in its folder', chooseRun([run(A, '/home/kim/site', t), run(B, '/home/kim/other', t)], { folder: '~/site' }, none)?.conversation === A);
  check('a Windows folder, however it is written', chooseRun([run(A, 'C:\\Work\\Site', t)], { folder: 'c:/work/site/' }, none)?.conversation === A);
  check('two that could be it are neither', chooseRun([run(A, '/s', t), run(B, '/s', t)], { folder: '/s' }, none) === null);
  check('one that another tile holds is not this one', chooseRun([run(A, '/s', t), run(B, '/s', t)], { folder: '/s' }, new Set([A]))?.conversation === B);
  check('one that began at another time is somebody else\'s', chooseRun([run(A, '/s', t - 3_600_000)], { folder: '/s', since: t }, none) === null);
  check('what is no conversation id is never taken', chooseRun([run('; rm -rf ~', '/s', t)], { folder: '/s' }, none) === null);

  // What a typed line does.
  check('/clear and /resume move to another conversation', movesConversation('/clear') === 'yes' && movesConversation(' /resume abc') === 'yes');
  check('a word the menu completes may', movesConversation('/cl') === 'maybe' && movesConversation('/res') === 'maybe');
  check('and what is said does not', movesConversation('clear the table') === null && movesConversation('/model') === null && movesConversation('/') === null);
  check('a typed line is followed through corrections', typedLine('/cleat', '\x7fr\r').sent === '/clear' && typedLine('abc', '\x15/new\r').sent === '/new');
  check('and arrow keys and pasted marks are not text', typedLine('/cle', '\x1b[D\x1b[200~ar\x1b[201~\r').sent === '/clear');

  // What was said there and what is said here.
  const said = (id: string) => reportedMessages(id, 'run').map((m) => m.text).join(' | ');
  noteSaid('m1', 'run', 'old words', 1_000);
  noteSaid('m1', 'run', 'carry on', 500_000);
  setPast('m1', 'run', A, [
    { id: 'u1', role: 'user', text: 'Fix the lights' }, { id: 't1', role: 'tool', text: 'Read lights.ts' }, { id: 'a1', role: 'assistant', text: 'Done.' },
    { id: 'u2', role: 'user', text: 'carry  on' }, { id: 'a2', role: 'assistant', text: 'Next one.' },
  ], 600_000, 610_000);
  check('the past stands first and nothing is said twice', said('m1') === 'Fix the lights | Done. | carry  on | Next one.', said('m1'));
  check('with what it did in between, for the chat', pastMessages('m1', 'run')?.map((m) => m.id).join() === 'u1,t1,a1,u2,a2');
  const once = reportedMessages('m1', 'run');
  check('read twice it is the same list', reportedMessages('m1', 'run') === once && pastMessages('m1', 'run') === pastMessages('m1', 'run'));
  noteSaid('m1', 'run', 'carry on', 700_000);
  check('the same words said again after that are said again', said('m1').endsWith('Next one. | carry on'), said('m1'));
  check('what has no past is what was reported', pastMessages('m2', 'run') === null && observeTileReport('m2', { hook_event_name: 'Stop', spale_archive_id: 'run', last_assistant_message: 'Hi' }) && said('m2') === 'Hi');

  // A tile that came back into its conversation.
  const tile = (id: string, conversation: string | undefined, folder: string): TerminalSession => ({
    id, name: 'Rey', cwd: 'C:/Users/me', shell: 'powershell', isActive: true, archiveId: 'run', ssh: { computer: 'pc-1', cli: 'claude', folder, ...(conversation ? { conversation } : {}) },
  } as unknown as TerminalSession);
  useTerminalStore.setState({ sessions: [tile('s1', A, '/srv/site'), tile('s2', undefined, '/srv/site')] } as never);
  PAST_TIMING.arriving = 5;
  let asks = 0;
  answer = (_conversation, cursor) => {
    asks += 1;
    if (asks < 3) return new Error('The conversation is still arriving.');
    if (!cursor) return { title: 'fix the lights please', messages: [{ id: 'u1', role: 'user', text: 'Fix the lights' }], nextCursor: '10', more: true };
    if (cursor === '10') return { messages: [{ id: 'a1', role: 'assistant', text: 'Done.' }], nextCursor: '20', more: false };
    return { messages: [{ id: 'a1', role: 'assistant', text: 'Done.' }, { id: 'u2', role: 'user', text: 'Thanks' }], nextCursor: '30', more: false };
  };
  const bringing = bringPast('s1');
  check('while it arrives the tile says so', useRemotePastStore.getState().byId.s1?.state === 'loading');
  check('asked for twice it is one visit', bringPast('s1') === bringing);
  await bringing;
  check('a long one is waited for, then read to its end', said('s1') === 'Fix the lights | Done.' && useRemotePastStore.getState().byId.s1?.state === 'ready', said('s1'));
  await wait();
  check('the tile has a title, written from its first exchange', conversationTitle('claude', A) === 'Fix the harbour lights' && named[0]?.reply === 'Done.', [conversationTitle('claude', A), named]);
  const before = reads.length;
  await bringPast('s1', false);
  check('read a moment ago, it is not read again', reads.length === before);
  await bringPast('s1');
  check('only what was said since is brought, and once', reads.at(-1) === '1:+20' && said('s1') === 'Fix the lights | Done. | Thanks', [reads.at(-1), said('s1')]);
  answer = () => new Error('That computer did not answer.');
  await bringPast('s1');
  check('one that cannot be reached loses nothing', said('s1') === 'Fix the lights | Done. | Thanks' && useRemotePastStore.getState().byId.s1?.state === 'ready');
  await bringPast('s2');
  check('a tile that knows no conversation asks for none', !useRemotePastStore.getState().byId.s2);

  // One that was started by hand, and moves.
  Object.assign(FIND_MS, { started: [10], moved: [10], known: 10 });
  startSshConversations();
  answer = (conversation) => ({ title: '', messages: [{ id: `${conversation}-u`, role: 'user', text: conversation === B ? 'Started by hand' : 'A new one' }], nextCursor: '1', more: false });
  runs = [run(A, '/srv/site', Date.now()), run(B, '/srv/site', Date.now())];
  useSshLaunchStore.setState({ cliBySession: { s2: 'claude' } } as never);
  await wait(80);
  check('its conversation is found on that computer and brought', tileConversationThere('s2') === B && said('s2') === 'Started by hand', [tileConversationThere('s2'), said('s2')]);
  runs = [run(A, '/srv/site', Date.now()), run(C, '/srv/site', Date.now())];
  for (const key of '/clear') emitTerminalInput('s2', key);
  emitTerminalInput('s2', '\r');
  check('after /clear the old one is let go at once', tileConversationThere('s2') === undefined, tileConversationThere('s2'));
  await wait(80);
  check('and the new one is found', tileConversationThere('s2') === C && said('s2') === 'A new one', [tileConversationThere('s2'), said('s2')]);
  useSshLaunchStore.setState({ cliBySession: {} } as never);
  check('when the agent ends nothing of it is held any more', !useRemotePastStore.getState().byId.s2);

  console.log(`\n${passed} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
void main();
