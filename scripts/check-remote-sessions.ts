import assert from 'node:assert/strict';
import type { TerminalSession } from '../src/shared/types';
import type { OpenEntry } from '../src/renderer/stores/open-workspaces-store';
import { promptForTail, type AgentPrompt, type AgentPromptOption } from '../src/shared/agent-prompt';
import type { HistoryMessage } from '../src/renderer/components/terminal/tile-chat-items';
import { forgetOffscreenScreen, keepOffscreenScreen, offscreenSerializer, offscreenTerminal } from '../src/renderer/lib/offscreen-screens';
import {
  OTHER_WORKSPACE_ID, SCREEN_ITEM_ID, TRANSCRIPT_LIMIT, TRANSCRIPT_MOST,
  decodeTranscriptCursor, editCounts, encodeTranscriptCursor, historyTranscript, listedSession, pickAnswer, ptyStarted, screenSaysWorking,
  remoteSessionState, remoteWorkspaces, shownRemoteWorkspaces, spacesMark, reportedTranscript, screenTranscript, toolActivity, transcriptMark, transcriptPage,
  OUTPUT_MOST_LINES, promptFamily, terminalCommands, terminalTranscript,
  type RemoteItem,
} from '../src/renderer/lib/remote-sessions-model';

const groups: string[] = [];
const say = (id: string, role: HistoryMessage['role'], text: string, extra: Partial<HistoryMessage> = {}): HistoryMessage => ({ id, role, text, ...extra });
const noTime = () => null;
const option = (picked: AgentPromptOption | string): AgentPromptOption => {
  assert.equal(typeof picked, 'object', String(picked));
  return picked as AgentPromptOption;
};
const refusal = (picked: AgentPromptOption | string): string => {
  assert.equal(typeof picked, 'string', JSON.stringify(picked));
  return picked as string;
};
const prompt = (tail: string, cli: string): AgentPrompt => {
  const read = promptForTail(tail, cli);
  assert.ok(read, `no prompt read for ${cli}`);
  return read;
};

{
  assert.equal(remoteSessionState({ ended: true, asking: true, turnRunning: true, busyScreen: true }), 'ended');
  assert.equal(remoteSessionState({ ended: false, asking: true, turnRunning: true, busyScreen: false }), 'asking');
  assert.equal(remoteSessionState({ ended: false, asking: false, turnRunning: true, busyScreen: false }), 'working');
  assert.equal(remoteSessionState({ ended: false, asking: false, turnRunning: false, busyScreen: true }), 'working');
  assert.equal(remoteSessionState({ ended: false, asking: false, turnRunning: false, busyScreen: false }), 'idle');
  groups.push('State: ended wins, then a standing question, then a running turn or a busy screen, otherwise idle');
}

{
  assert.equal(ptyStarted({ outputSeen: false, attached: false, nativeListed: true, native: { pid: null, isActive: true } }), false, 'created, queued for a panel that never mounted');
  assert.equal(ptyStarted({ outputSeen: false, attached: true, nativeListed: true, native: { pid: null, isActive: true } }), false, 'a mounted panel has not started it yet');
  assert.equal(ptyStarted({ outputSeen: false, attached: false, nativeListed: true, native: { pid: 4242, isActive: true } }), true);
  assert.equal(ptyStarted({ outputSeen: false, attached: false, nativeListed: true, native: { pid: null, isActive: false } }), true, 'an ended terminal is reported as ended, not as never started');
  assert.equal(ptyStarted({ outputSeen: true, attached: false, nativeListed: true }), true, 'output proves it runs');
  assert.equal(ptyStarted({ outputSeen: false, attached: false, nativeListed: true }), false, 'not in the native list');
  assert.equal(ptyStarted({ outputSeen: false, attached: true, nativeListed: false }), true, 'without the native list a mounted panel is the best witness');
  assert.equal(ptyStarted({ outputSeen: false, attached: false, nativeListed: false }), false);
  groups.push('Started: the native PTY has a process (or ended) or printed something; a tab created with no panel to start it is not started');
}

const claudeTurn = [
  say('1:0', 'user', 'Fix ChatViewModel'),
  say('2:0', 'assistant', 'Looking at it.'),
  say('3:1', 'tool', 'Tool: Bash\n{"command":"git status --short","description":"Show status"}', { callId: 'toolu_01' }),
  say('4:0', 'tool', ' M app/ChatViewModel.kt', { callId: 'toolu_01' }),
  say('5:1', 'tool', 'Tool: Read\n{"file_path":"D:\\\\fixture\\\\app\\\\ChatViewModel.kt"}', { callId: 'toolu_02' }),
  say('6:0', 'tool', 'file body', { callId: 'toolu_02' }),
  say('7:1', 'tool', 'Tool: Edit\n{"file_path":"D:\\\\fixture\\\\app\\\\ChatViewModel.kt","old_string":"val a = 1\\nval b = 2\\nval c = 3","new_string":"val a = 1\\nval b = 20\\nval b2 = 21\\nval c = 3"}', { callId: 'toolu_03' }),
];

{
  const live = historyTranscript(claudeTurn, { cwd: 'D:\\fixture', live: true, at: (id) => (id === '1:0' ? '2026-11-22T10:00:00.000Z' : null) });
  assert.deepEqual(live.items.map((item) => [item.role, item.text ?? item.tool?.title, item.tool?.status ?? null]), [
    ['user', 'Fix ChatViewModel', null],
    ['assistant', 'Looking at it.', null],
    ['tool', 'git status --short', 'ok'],
    ['tool', 'Read app\\ChatViewModel.kt', 'ok'],
    ['tool', 'Edit app\\ChatViewModel.kt', 'running'],
  ]);
  assert.equal(live.items[0].at, '2026-11-22T10:00:00.000Z');
  assert.equal(live.items[1].at, null);
  assert.deepEqual(live.items[2].tool, { name: 'Bash', title: 'git status --short', detail: ' M app/ChatViewModel.kt', status: 'ok' });
  assert.deepEqual([live.items[4].tool?.name, live.items[4].tool?.added, live.items[4].tool?.removed], ['Edit', 2, 1]);
  assert.equal(live.activity, 'Editing ChatViewModel.kt');
  const settled = historyTranscript(claudeTurn, { cwd: 'D:\\fixture', live: false, at: noTime });
  assert.equal(settled.items[4].tool?.status, 'ok', 'a call with no result in a finished turn is not shown as running');
  assert.equal(settled.activity, null);
  const failed = historyTranscript([...claudeTurn, say('8:0', 'tool', 'String not found', { callId: 'toolu_03', failed: true })], { live: true, at: noTime });
  assert.equal(failed.items[4].tool?.status, 'error');
  groups.push('Claude transcript: SpaleStudio\'s own tile chat rows become user/assistant/tool items, a result-less call in a live turn is running and names the activity');
}

{
  const codex = historyTranscript([
    say('1:0', 'user', 'Rename the field'),
    say('2:0', 'tool', 'Tool: exec_command\n{"cmd":"rg -n oldName","workdir":"D:\\\\fixture"}', { callId: 'call_1' }),
    say('3:0', 'tool', 'Exit code: 1\nOutput:\n', { callId: 'call_1', failed: true }),
    say('4:0', 'tool', 'Tool: apply_patch\n*** Begin Patch\n*** Update File: D:\\fixture\\src\\a.rs\n@@\n-let oldName = 1;\n+let newName = 1;\n+let other = 2;\n*** End Patch', { callId: 'call_2' }),
    say('5:0', 'tool', 'Success. Updated the following files:\nM src/a.rs', { callId: 'call_2' }),
    say('6:0', 'assistant', 'Done.'),
    say('7:0', 'system', 'Context compacted.'),
  ], { cwd: 'D:\\fixture', live: false, at: noTime });
  assert.deepEqual(codex.items.map((item) => [item.role, item.tool?.name ?? null, item.tool?.title ?? item.text, item.tool?.status ?? null]), [
    ['user', null, 'Rename the field', null],
    ['tool', 'exec_command', 'rg -n oldName', 'error'],
    ['tool', 'apply_patch', 'Edit src\\a.rs', 'ok'],
    ['assistant', null, 'Done.', null],
    ['system', null, 'Context compacted.', null],
  ]);
  assert.deepEqual([codex.items[2].tool?.added, codex.items[2].tool?.removed], [2, 1]);
  groups.push('Codex transcript: commands, failed commands and apply_patch edits with line counts; notes are system items');
}

{
  assert.deepEqual(editCounts('Write', '{"file_path":"a.txt","content":"one\\ntwo\\nthree\\n"}'), { added: 3, removed: 0 });
  assert.deepEqual(editCounts('MultiEdit', '{"file_path":"a","edits":[{"old_string":"a","new_string":"b"},{"old_string":"x\\ny","new_string":"x"}]}'), { added: 1, removed: 2 });
  assert.equal(editCounts('Edit', '{"file_path":"a","old_string":"same","new_string":"same"}')?.added, 0);
  assert.equal(editCounts('Edit', '{"file_path":"a","old_str'), null, 'a shortened preview has no counts');
  assert.equal(editCounts('Bash', '{"command":"ls"}'), null);
  assert.equal(toolActivity('command', 'Bash', 'npm test', ''), 'Running npm test');
  assert.equal(toolActivity('tool', 'Read', 'Read', 'src\\main.rs'), 'Reading main.rs');
  assert.equal(toolActivity('tool', 'Grep', 'Grep', 'TODO'), 'Searching TODO');
  assert.equal(toolActivity('tool', 'WebFetch', 'WebFetch', 'https://example.com'), 'Looking up https://example.com');
  assert.equal(toolActivity('tool', 'Task', 'Task', 'Explore'), 'Starting helpers');
  assert.equal(toolActivity('tool', 'mcp__x__y', 'mcp__x__y', ''), 'mcp__x__y');
  assert.ok(toolActivity('command', 'Bash', 'x'.repeat(400), '').length <= 120);
  groups.push('Edit counts for Write, MultiEdit and previews; activity lines name the command, the file or the search');
}

{
  const items: RemoteItem[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, at: null, role: 'assistant', text: id }));
  const first = transcriptPage('claude:s1', items, { limit: 2 });
  assert.deepEqual(first.items.map((i) => i.id), ['d', 'e']);
  assert.deepEqual([first.more, first.reset, first.truncated], [false, false, true]);
  assert.deepEqual(decodeTranscriptCursor(first.cursor), { conversation: 'claude:s1', itemId: 'e' });
  const nothingNew = transcriptPage('claude:s1', items, { after: first.cursor });
  assert.deepEqual([nothingNew.items.length, nothingNew.cursor, nothingNew.more], [0, first.cursor, false]);
  const fromStart = transcriptPage('claude:s1', items, { after: encodeTranscriptCursor('claude:s1', ''), limit: 2 });
  assert.deepEqual([fromStart.items.map((i) => i.id), fromStart.more, fromStart.truncated], [['a', 'b'], true, false]);
  const next = transcriptPage('claude:s1', items, { after: fromStart.cursor, limit: 2 });
  assert.deepEqual([next.items.map((i) => i.id), next.more], [['c', 'd'], true]);
  const running: RemoteItem[] = [...items, { id: 'f', at: null, role: 'tool', tool: { name: 'Bash', title: 'npm test', status: 'running' } }, { id: 'g', at: null, role: 'assistant', text: 'g' }];
  const open = transcriptPage('claude:s1', running, { after: first.cursor });
  assert.deepEqual(open.items.map((i) => i.id), ['f', 'g']);
  assert.equal(decodeTranscriptCursor(open.cursor)?.itemId, 'e', 'the cursor stops before a running tool, so it is sent again once it settles');
  const moved = transcriptPage('claude:s2', items, { after: first.cursor, limit: 3 });
  assert.deepEqual([moved.reset, moved.items.map((i) => i.id)], [true, ['c', 'd', 'e']]);
  const lost = transcriptPage('claude:s1', items, { after: encodeTranscriptCursor('claude:s1', 'gone') });
  assert.equal(lost.reset, true);
  assert.equal(transcriptPage('x', items, { after: 'not a cursor' }).reset, true);
  assert.equal(transcriptPage('x', Array.from({ length: 500 }, (_, i) => ({ id: String(i), at: null, role: 'user' as const, text: '' })), { limit: 9999 }).items.length, TRANSCRIPT_MOST);
  assert.equal(transcriptPage('x', Array.from({ length: 500 }, (_, i) => ({ id: String(i), at: null, role: 'user' as const, text: '' })), { limit: 'many' }).items.length, TRANSCRIPT_LIMIT);
  assert.deepEqual(decodeTranscriptCursor(encodeTranscriptCursor('reports:a|b', 'x|y')), { conversation: 'reports:a|b', itemId: 'x|y' });
  assert.notEqual(transcriptMark('c', running), transcriptMark('c', [...running.slice(0, 5), { ...running[5], tool: { ...running[5].tool!, status: 'ok' } }, running[6]]));
  groups.push('Transcript paging: newest page first, then only newer items after a cursor; running tools are re-sent; another conversation resets');
}

{
  const screen = screenTranscript('\n\n$ npm run dev   \nready on 5173\n\n\n', 1_700_000_000_000);
  assert.deepEqual(screen, [{ id: SCREEN_ITEM_ID, at: new Date(1_700_000_000_000).toISOString(), role: 'system', text: '$ npm run dev\nready on 5173' }]);
  assert.deepEqual(screenTranscript('   \n  ', undefined), []);
  const again = transcriptPage('screen', screen, {});
  assert.equal(decodeTranscriptCursor(again.cursor)?.itemId, '', 'the screen is always sent again');
  assert.deepEqual(reportedTranscript([{ id: 'r1', role: 'user', text: 'hi', at: 1_700_000_000_000 }]), [{ id: 'r1', at: new Date(1_700_000_000_000).toISOString(), role: 'user', text: 'hi' }]);
  groups.push('CLIs without a readable transcript: their reports, or the screen as one system item that never settles');
}

const CLAUDE_BASH = `
╭──────────────────────────────────────────────────────╮
│ Bash command                                         │
│                                                      │
│ npm install express                                  │
│ Install the express package                          │
│                                                      │
│ Do you want to proceed?                              │
│ ❯ 1. Yes                                             │
│   2. Yes, and don't ask again for npm install commands│
│   3. No, and tell Claude what to do differently (esc) │
│                                                      │
╰──────────────────────────────────────────────────────╯
`;
const CLAUDE_EDIT = `
Do you want to make this edit to main.ts?
❯ 1. Yes
  2. Yes, allow all edits during this session (shift+tab)
  3. No, and tell Claude what to do differently (esc)
`;
const CLAUDE_TWO = `
Do you want to make this edit to main.ts?
❯ 1. Yes
  2. No, and tell Claude what to do differently (esc)
`;
const CODEX_WRAPPED = `Would you like to run the following command?

  $ npm run check:types

› 1. Yes, proceed (y)
  2. Yes, and don't ask again for commands
     that start with npm run check:types (p)
  3. No, and tell Codex what to do
     differently (esc)

Press enter to confirm or esc to cancel`;
const CODEX_SESSION = 'Would you like to run this command?\n› 1. Yes, proceed (y)\n  2. Yes, and approve this session\n  3. No, and tell Codex what to do differently (esc)';
const TRUST = `
Do you trust the files in this folder?
❯ 1. Yes, I trust this folder
  2. No, exit
`;

{
  const bash = prompt(CLAUDE_BASH, 'claude');
  assert.equal(option(pickAnswer(bash, 'yes')).keys, '1\r');
  assert.equal(option(pickAnswer(bash, 'Always')).keys, '2\r');
  assert.equal(option(pickAnswer(bash, 'no')).keys, '3\r');
  assert.equal(option(pickAnswer(bash, '2')).keys, '2\r');
  assert.equal(option(pickAnswer(bash, 'yes, and don')).keys, '2\r', 'a unique start of a choice names it');
  assert.match(refusal(pickAnswer(bash, 'maybe')), /No choice matches "maybe"\. Choices: 1\. Yes; 2\./);
  const edit = prompt(CLAUDE_EDIT, 'claude');
  assert.deepEqual([option(pickAnswer(edit, 'yes')).keys, option(pickAnswer(edit, 'always')).keys, option(pickAnswer(edit, 'no')).keys], ['1\r', '2\r', '3\r']);
  assert.match(refusal(pickAnswer(prompt(CLAUDE_TWO, 'claude'), 'always')), /^This question has no "don't ask again" choice\. Send one of its choices: 1\. Yes; 2\. No/);
  groups.push('Claude Code: yes is the one-time Yes, always the "don\'t ask again"/session choice, no the refusal, as N+Enter');
}

{
  const wrapped = prompt(CODEX_WRAPPED, 'codex');
  assert.deepEqual([option(pickAnswer(wrapped, 'yes')).keys, option(pickAnswer(wrapped, 'always')).keys, option(pickAnswer(wrapped, 'no')).keys],
    ['\x1b[B\x1b[A\r', '\x1b[B\r', '\x1b[B\x1b[B\r']);
  const session = prompt(CODEX_SESSION, 'codex');
  assert.deepEqual([option(pickAnswer(session, 'yes')).label, option(pickAnswer(session, 'always')).label], ['Yes, proceed (y)', 'Yes, and approve this session']);
  assert.equal(option(pickAnswer(session, 'no')).keys, '\x1b[B\x1b[B\r');
  groups.push('Codex: answers are the arrow-key selections its menu needs, from wherever its caret is');
}

{
  const trust = prompt(TRUST, 'claude');
  assert.match(refusal(pickAnswer(trust, 'yes')), /Send one of its choices: 1\. Yes, I trust this folder; 2\. No, exit/);
  assert.equal(option(pickAnswer(trust, 'yes, i trust this folder')).keys, '1\r', 'consent is given only by naming it');
  assert.equal(option(pickAnswer(trust, 'no')).label, 'No, exit');
  const gemini = prompt('Allow execution of: npm test?\n● 1. Allow once\n  2. Allow always\n  3. Deny', 'gemini');
  assert.deepEqual([option(pickAnswer(gemini, 'yes')).keys, option(pickAnswer(gemini, 'always')).keys, option(pickAnswer(gemini, 'no')).keys], ['1', '2', '3']);
  const unreadable = promptForTail('Do you want to proceed', 'claude');
  assert.ok(unreadable);
  assert.match(refusal(pickAnswer(unreadable, 'yes')), /could not read the choices/);
  const menu = prompt('Select model\n❯ 1. Default (recommended)\n  2. Opus\n  3. Sonnet\nEnter to confirm · Esc to cancel', 'claude');
  assert.equal(option(pickAnswer(menu, 'opus')).keys, '2\r');
  assert.match(refusal(pickAnswer(menu, 'yes')), /^This question has no plain yes\./);
  groups.push('Folder trust and bypass consent need their exact choice; Gemini shortcuts; an unreadable menu and an ordinary menu are refused for yes');
}

const session = (id: string, extra: Partial<TerminalSession> = {}): TerminalSession => ({ id, type: 'agent', name: id, cwd: 'D:\\fixture', shell: '', createdAt: 1, isActive: true, ...extra });
const entry = (key: string, extra: Partial<OpenEntry>): OpenEntry => ({ key, kind: 'terminals', name: key, contents: ['terminals'], renamed: false, ...extra });

{
  const sessions = [
    session('t1', { workspaceId: 'w1' }),
    session('t2', { type: 'terminal', cwd: 'D:\\fixture\\' }),
    session('t3', { workspaceId: 'sw1', background: true, cwd: 'D:\\swarm' }),
    session('t4', { type: 'terminal', background: true }),
    session('t5', { workspaceId: 'w2', background: true, workspaceParked: true, cwd: 'E:\\other' }),
    session('t6', { chatOwned: true }),
    session('t7', { background: true, cliId: 'claude', cwd: 'E:\\routine' }),
  ];
  const listed = sessions.filter(listedSession).map((s) => s.id);
  assert.deepEqual(listed, ['t1', 't2', 't3', 't5', 't7']);
  const workspaces = remoteWorkspaces({
    entries: [
      entry('row-space', { workspaceId: 'w1', name: 'App' }),
      entry('row-swarm', { kind: 'swarm', contents: ['swarm'], swarmWorkspaceId: 'sw1', name: 'SpaleSwarm' }),
      entry('row-board', { kind: 'board', contents: ['board'], name: 'SpaleBoard' }),
      entry('row-chat', { kind: 'chat', contents: ['chat'], name: 'SpaleChat' }),
    ],
    sessions,
    listed: new Set(listed),
    currentWorkspaceId: 'w1',
    swarmRoots: { sw1: 'D:\\swarm-root' },
  });
  assert.deepEqual(workspaces, [
    { id: 'row-space', name: 'App', path: 'D:\\fixture', sessionIds: ['t1', 't2'] },
    { id: 'row-swarm', name: 'SpaleSwarm', path: 'D:\\swarm', sessionIds: ['t3'] },
    { id: 'row-board', name: 'SpaleBoard', path: null, sessionIds: [] },
    { id: OTHER_WORKSPACE_ID, name: 'Other sessions', path: null, sessionIds: ['t5', 't7'] },
  ]);
  assert.deepEqual(remoteWorkspaces({ entries: [], sessions: [], listed: new Set(), currentWorkspaceId: null, swarmRoots: {} }), [], 'no synthetic row without sessions');
  groups.push('Workspaces are the sidebar rows with their tiles and swarm agents; sessions in no row go to one "default" row only when there are some');

  const rows = [
    entry('row-space', { workspaceId: 'w1', name: 'App' }),
    entry('row-swarm', { kind: 'swarm', contents: ['swarm'], swarmWorkspaceId: 'sw1', name: 'SpaleSwarm' }),
  ];
  const input = { entries: rows, sessions, listed: new Set(listed), currentWorkspaceId: 'w1', swarmRoots: { sw1: 'D:\\swarm-root' } };
  const closing = { 'row-space': 'App' };
  assert.deepEqual(shownRemoteWorkspaces(input, closing).map((one) => [one.id, one.sessionIds]),
    [['row-swarm', ['t3']], [OTHER_WORKSPACE_ID, ['t5', 't7']]],
    'a SpaleSpace being closed is gone for other computers at once, and its terminals do not move to "Other sessions"');
  assert.deepEqual(shownRemoteWorkspaces(input, {}), remoteWorkspaces(input));
  const mark = spacesMark(rows, {}, sessions);
  assert.equal(spacesMark(rows, {}, sessions.map((one) => ({ ...one }))), mark, 'the same rows give the same mark');
  for (const [changed, why] of [
    [spacesMark(rows, closing, sessions), 'a SpaleSpace began closing'],
    [spacesMark(rows.slice(1), {}, sessions), 'a SpaleSpace closed'],
    [spacesMark([{ ...rows[0], name: 'Renamed' }, rows[1]], {}, sessions), 'a SpaleSpace renamed'],
    [spacesMark(rows, {}, sessions.slice(1)), 'a terminal closed'],
    [spacesMark(rows, {}, sessions.map((one) => (one.id === 't1' ? { ...one, runtimeState: 'ended' as const } : one))), 'a terminal ended'],
    [spacesMark(rows, {}, sessions.map((one) => (one.id === 't2' ? { ...one, name: 'Other name' } : one))), 'a terminal renamed'],
    [spacesMark(rows, {}, [...sessions, session('t8', { workspaceId: 'w1' })]), 'a terminal opened'],
  ] as const) assert.notEqual(changed, mark, why);
  assert.equal(spacesMark(rows, {}, sessions.map((one) => ({ ...one, cwd: 'Z:\\elsewhere' }))), mark, 'what no sidebar shows is no news');
  groups.push('Other computers are told when a SpaleSpace or a terminal opens, closes, ends or is renamed here, and a closing SpaleSpace is gone for them at once');
}

{
  assert.equal(screenSaysWorking('✻ Simmering… (4s · ↓ 2 tokens · esc to interrupt)'), true);
  assert.equal(screenSaysWorking('•Working(12s•esctointerrupt)'), true, 'glued by cursor moves');
  assert.equal(screenSaysWorking('› Ask Codex to do anything'), false);
  assert.equal(screenSaysWorking(`esc to interrupt${' '.repeat(2000)}› ready`), false, 'only the newest part of the tail counts');
  assert.equal(screenSaysWorking(`● hello\n\n✶ Puzzling… (running Stop hook · 4s)\n${'─'.repeat(120)}\n❯ \n${'─'.repeat(120)}\n  ⏵⏵ bypass permissions on · ← 1 agent`), true, 'Claude Code\'s spinner line');
  assert.equal(screenSaysWorking(`● hello\n\n✻ Cogitated for 3s · done 2:04\n${'─'.repeat(120)}\n❯ Try "refactor <filepath>"\n${'─'.repeat(120)}\n  ⏵⏵ bypass permissions on · ← 1 agent`), false, 'its line once the turn is done');
  assert.equal(screenSaysWorking(['✶ Puzzling… (1s)', ...Array.from({ length: 20 }, (_, i) => `line ${i}`)].join('\n')), false, 'a spinner line scrolled far up is not the status line');
  groups.push('Working without hook reports: the CLI\'s own "esc to interrupt" in the newest part of its output');
}

async function offscreen(): Promise<void> {
  const stream = '\x1b[2J\x1b[1;1H Bash command\x1b[3;1H mkdir probe-dir\x1b[5;1H Do you want to pro\x1b[5;20Hceed?\x1b[6;2H❯ 1. Yes'
    + '\x1b[7;4H2. Yes, and always allow access to C:\\fixture from this project\x1b[8;4H3. No\x1b[10;2HEsc to cancel · Tab to amend'
    + '\x1b[11;1H\x1b[38;2;153;153;153m\r●\x1b[m';
  keepOffscreenScreen('t9', 120, 40);
  const term = offscreenTerminal('t9');
  assert.ok(term);
  await new Promise<void>((resolve) => term.write(stream, resolve));
  const rows: string[] = [];
  for (let row = 0; row < term.rows; row++) rows.push(term.buffer.active.getLine(row)?.translateToString(true) ?? '');
  const read = prompt(rows.join('\n'), 'claude');
  assert.equal(read.question, 'Do you want to proceed?');
  assert.deepEqual(read.options.map((o) => o.keys), ['1\r', '2\r', '3\r']);
  assert.equal(option(pickAnswer(read, 'no')).keys, '3\r');
  assert.equal(option(pickAnswer(read, 'always')).keys, '2\r');
  assert.match(offscreenSerializer('t9')?.serialize() ?? '', /Do you want to proceed\?/);
  forgetOffscreenScreen('t9');
  assert.equal(offscreenTerminal('t9'), undefined);
  groups.push('A tab with no panel keeps an offscreen terminal: a menu drawn with cursor moves reads as its real lines and choices, and serializes for terminal.watch');
}

{
  assert.deepEqual(['powershell.exe', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'cmd.exe', 'C:\\Program Files\\Git\\bin\\bash.exe', 'wsl.exe'].map(promptFamily), ['powershell', 'powershell', 'cmd', 'posix', 'posix']);
  const screen = [
    'Windows PowerShell',
    'Copyright (C) Microsoft Corporation. All rights reserved.',
    '',
    'PS C:\\Users\\me\\Desktop> echo hi',
    'hi',
    'PS C:\\Users\\me\\Desktop> dir',
    '',
    '',
    '    Directory: C:\\Users\\me\\Desktop',
    '',
    '',
    'Mode                 LastWriteTime         Length Name',
    '----                 -------------         ------ ----',
    'd-----        2026/11/20     10:00                folder',
    '',
    '',
    'PS C:\\Users\\me\\Desktop> ',
  ];
  const settled = terminalCommands(screen, screen.length - 1, 'powershell');
  assert.ok(settled);
  assert.deepEqual(settled.map((c) => [c.command, c.output.length, c.open]), [['echo hi', 1, false], ['dir', 6, false]]);
  assert.equal(settled[1].output[0], '    Directory: C:\\Users\\me\\Desktop', 'blank lines around an output are dropped');
  const items = terminalTranscript(settled, { at: noTime });
  assert.deepEqual(items.map((i) => [i.role, i.kind, i.text?.split('\n')[0]]), [
    ['user', 'command', 'echo hi'], ['assistant', 'output', 'hi'], ['user', 'command', 'dir'], ['assistant', 'output', '    Directory: C:\\Users\\me\\Desktop'],
  ]);
  const typing = terminalCommands([...screen.slice(0, -1), 'PS C:\\Users\\me\\Desktop> di'], screen.length - 1, 'powershell');
  assert.deepEqual(typing?.map((c) => c.command), ['echo hi', 'dir'], 'a line still being typed at the prompt is not a command');
  const runningScreen = [...screen.slice(0, -1), 'PS C:\\Users\\me\\Desktop> ping -n 3 127.0.0.1', '', 'Pinging 127.0.0.1 with 32 bytes of data:', 'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128', ''];
  const running = terminalCommands(runningScreen, runningScreen.length - 1, 'powershell');
  assert.deepEqual(running?.at(-1), { line: 16, prompt: 'PS C:\\Users\\me\\Desktop>', command: 'ping -n 3 127.0.0.1', output: ['Pinging 127.0.0.1 with 32 bytes of data:', 'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128'], open: true });
  const live = terminalTranscript(running!, { at: noTime, screen: 'Reply from 127.0.0.1', screenAt: 1_700_000_000_000 });
  assert.deepEqual(live.slice(-2).map((i) => [i.id.endsWith(':out') ? 'out' : i.id, i.running ?? false]), [['out', true], [SCREEN_ITEM_ID, false]]);
  assert.deepEqual(items.slice(0, 4).map((i) => i.id), live.slice(0, 4).map((i) => i.id), 'ids stay the same as later commands arrive');
  const page = transcriptPage('terminal:a1', live, {});
  assert.equal(decodeTranscriptCursor(page.cursor)?.itemId, live[4].id, 'the cursor stops before the running output, so it is sent again');
  const trimmed = terminalTranscript(terminalCommands(screen.slice(5), null, 'powershell')!, { at: noTime });
  assert.notEqual(trimmed[0].id, items[2].id, 'a command scrolled off the top renumbers the rest, so an old cursor resets');
  assert.equal(transcriptPage('terminal:a1', trimmed, { after: page.cursor }).reset, true);

  const cmd = terminalCommands(['Microsoft Windows [Version 10.0.26300]', '', 'C:\\Users\\me>echo hi', 'hi', '', 'C:\\Users\\me>cd ..', '', 'C:\\Users>'], 7, 'cmd');
  assert.deepEqual(cmd?.map((c) => [c.command, c.output]), [['echo hi', ['hi']], ['cd ..', []]]);
  assert.deepEqual(terminalTranscript(cmd!, { at: noTime }).map((i) => i.kind), ['command', 'output', 'command'], 'a command with no output has no output item');

  const bash = terminalCommands(['me@HOST MINGW64 ~/Desktop', '$ ls', 'a.txt', '', 'me@HOST MINGW64 ~/Desktop', '$ echo "# not a prompt"', '# not a prompt', '', 'me@HOST MINGW64 ~/Desktop', '$ '], 9, 'posix');
  assert.deepEqual(bash?.map((c) => [c.command, c.output]), [['ls', ['a.txt']], ['echo "# not a prompt"', ['# not a prompt']]]);
  const wsl = terminalCommands(['me@host:/mnt/c$ uname', 'Linux', 'me@host:/mnt/c$ '], 2, 'posix');
  assert.deepEqual(wsl?.map((c) => [c.command, c.output]), [['uname', ['Linux']]]);
  const conda = terminalCommands(['(base) PS C:\\Users\\me> echo hi', 'hi', '(base) PS C:\\Users\\me> '], 2, 'powershell');
  assert.deepEqual(conda?.map((c) => [c.prompt, c.command, c.output]), [['(base) PS C:\\Users\\me>', 'echo hi', ['hi']]], 'a conda environment in front of the prompt');
  assert.deepEqual(terminalCommands(['(venv) me@host:~$ ls', 'a', '(venv) me@host:~$ '], 2, 'posix')?.map((c) => c.command), ['ls']);

  const long = terminalCommands(['PS C:\\> 1..250', ...Array.from({ length: 250 }, (_, i) => String(i + 1)), 'PS C:\\> '], 251, 'powershell');
  const longItems = terminalTranscript(long!, { at: noTime });
  assert.equal(longItems[1].truncated, true);
  assert.equal(longItems[1].text?.split('\n').length, OUTPUT_MOST_LINES);
  assert.equal(longItems[1].text?.split('\n')[0], '51', 'the newest lines are kept');
  assert.equal(terminalCommands(['Starting…', 'no prompt here'], 1, 'powershell'), null, 'no prompt found: the screen item stays');
  groups.push('Plain terminals as a chat: each prompt line with a command is a user item and what follows it an output item (newest 200 lines); the line being typed is not a command; a running command\'s output and the screen are re-sent until the next prompt');
}

offscreen().then(() => {
  console.log(`PASS ${groups.length} remote session groups:\n- ${groups.join('\n- ')}`);
}, (error) => { console.error(error); process.exit(1); });
