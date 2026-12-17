import assert from 'node:assert/strict';
import { describeTool, EARLIER_ID, injectedOnly, modelInUse, modelLabel, modelNamed, tileChatItems, type HistoryMessage } from '../src/renderer/components/terminal/tile-chat-items';
import { followsSettingKeys, modelKeysAt, settingKeys, SETTING_KEYS_WINDOW_MS } from '../src/renderer/lib/setting-keys';
import { handoffBlock, MESSAGE_BYTES, parseHandoff, withHandoff, withoutHandoff, type HandoffRecord } from '../src/renderer/components/terminal/tile-handoff-format';
import { handoffTranscript, markTileHandoffSent, startTileHandoff, tileHandoff, tileHandoffBlock, tileHandoffWire, tileTranscript } from '../src/renderer/components/terminal/tile-handoff';
import { observeTileConversationHook, observeTileTurnHook, settingPrompt, tileTurnRunning, TURN_QUIET_MS } from '../src/renderer/lib/tile-conversation';

import { languageOfPath, looksLikeDiff, readOutputCode } from '../src/renderer/components/chat/tool-code';
import { toolBody } from '../src/renderer/components/chat/ToolCode';
import type { ChatItem } from '../src/shared/chat-types';

const say = (id: string, role: HistoryMessage['role'], text: string, extra: Partial<HistoryMessage> = {}): HistoryMessage => ({ id, role, text, ...extra });
const groups: string[] = [];

{
  const items = tileChatItems([
    say('1:0', 'user', 'Fix the failing check'),
    say('2:0', 'assistant', 'Looking at it.'),
    say('3:0', 'tool', 'Tool: exec_command\n{"cmd":"git status --short","workdir":"D:\\\\fixture"}', { callId: 'call_1' }),
    say('4:0', 'tool', 'Tool: exec\ntext(await tools.exec_command({cmd:"npm test",tty:true}));\n', { callId: 'call_2' }),
    say('5:0', 'tool', 'Exit code: 0\nOutput:\n M src/a.rs\n', { callId: 'call_1' }),
    say('6:0', 'tool', 'Script failed\nWall time 0.2 seconds\nOutput:\n\n1 failing', { callId: 'call_2', failed: true }),
    say('7:0', 'tool', 'Tool: apply_patch\n*** Begin Patch\n*** Update File: D:\\fixture\\src\\a.rs\n@@\n-old\n+new\n*** End Patch', { callId: 'call_3' }),
    say('8:0', 'tool', 'Success. Updated the following files:\nM src/a.rs', { callId: 'call_3' }),
    say('9:1', 'tool', 'Tool: shell\n{"command":"git log -1"}', { callId: 'user-shell-9-1-0' }),
    say('9:1.out', 'tool', 'Exit code: 128\nOutput:\nfatal: bad revision', { callId: 'user-shell-9-1-0', failed: true }),
  ], 'D:\\fixture');
  assert.deepEqual(items.map(item => [item.kind, item.title ?? null, item.detail ?? null, item.status ?? null]), [
    ['user', null, null, null],
    ['assistant', null, null, null],
    ['command', 'git status --short', '', 'completed'],
    ['command', 'npm test', '', 'failed'],
    ['tool', 'Edit', 'src\\a.rs', 'completed'],
    ['command', 'git log -1', '', 'failed'],
  ]);
  assert.equal(items[2].text, 'Exit code: 0\nOutput:\n M src/a.rs\n');
  assert.equal(items[3].text, 'Script failed\nWall time 0.2 seconds\nOutput:\n\n1 failing');
  groups.push('Codex commands, scripts, edits and ! commands are one compact row each, outputs paired by call id');
}

{
  const items = tileChatItems([
    say('1:0', 'user', '/model'),
    say('2:0', 'user', 'Build the GUI'),
    say('3:1', 'tool', 'Tool: Bash\n{"command":"git status --short","description":"Show status"}', { callId: 'toolu_01' }),
    say('3:2', 'tool', 'Tool: Read\n{"file_path":"D:\\\\fixture\\\\src\\\\main.rs"}', { callId: 'toolu_02' }),
    say('4:0', 'tool', 'file body', { callId: 'toolu_02' }),
    say('4:1', 'tool', 'fatal: not a git repository', { callId: 'toolu_01', failed: true }),
    say('5:0', 'system', 'Context compacted.'),
    say('6:0', 'tool', 'Tool: Bash\n{"command":"ls"}', { callId: 'user-shell-6-0-0' }),
    say('7:0', 'tool', 'a.txt'),
    say('8:0', 'user', '[Request interrupted by user]'),
  ], 'D:\\fixture');
  assert.deepEqual(items.map(item => [item.kind, item.kind === 'user' || item.kind === 'note' ? item.text : item.title, item.detail ?? null, item.status ?? null]), [
    ['user', '/model', null, null],
    ['user', 'Build the GUI', null, null],
    ['command', 'git status --short', 'Show status', 'failed'],
    ['tool', 'Read', 'src\\main.rs', 'completed'],
    ['note', 'Context compacted.', null, null],
    ['command', 'ls', '', 'completed'],
    ['note', 'Stopped.', null, null],
  ]);
  groups.push('Claude Bash is a command row, file tools name their file, results pair by tool_use id, ! output folds into its command');
}

{
  assert.deepEqual(describeTool('shell', '{"command":["bash","-lc","git status --short"]}', undefined), { kind: 'command', title: 'git status --short', detail: '' });
  assert.deepEqual(describeTool('shell', '{"command":["powershell.exe","-NoProfile","-Command","Get-ChildItem -Force"]}', undefined), { kind: 'command', title: 'Get-ChildItem -Force', detail: '' });
  assert.deepEqual(describeTool('shell', '{"command":["git","status","--short"]}', undefined), { kind: 'command', title: 'git status --short', detail: '' });
  assert.deepEqual(describeTool('exec', 'const rows = await tools.list();\nreturn rows.length;', undefined), { kind: 'tool', title: 'exec', detail: 'const rows = await tools.list();' });
  assert.deepEqual(describeTool('exec_command', '{"cmd":"npm run build","workdir":"D:\\\\f", "x":"' + 'y'.repeat(50) + '\n[Preview shortened; full content remains in the CLI history.]', undefined), { kind: 'command', title: 'npm run build', detail: '' });
  groups.push('Shell wrappers unwrap to the command, shortened previews still name it, scripts show one line');
}

{
  const environment = '<environment_context>\n  <current_date>2026-11-01</current_date>\n  <timezone>Europe/Belgrade</timezone>\n  <filesystem><workspace_roots><root>F:\\w</root></workspace_roots><permission_profile type="managed" /></filesystem>\n</environment_context>';
  const agents = '# AGENTS.md instructions for F:\\w\n\n<INSTRUCTIONS>\n## Windows\n</INSTRUCTIONS>';
  const permissions = '<permissions instructions>\nApproved command prefixes\n- ["node", "scripts/x.ts"]\n- ["git", "status", "--short"]\n</permissions instructions>';
  const items = tileChatItems([
    say('1:0', 'system', permissions),
    say('2:0', 'user', `${agents}\n${environment}`),
    say('3:0', 'user', '<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args></command-args>'),
    say('4:0', 'user', '<local-command-stdout>Set model to Opus</local-command-stdout>'),
    say('5:0', 'user', 'Caveat: The messages below were generated by the user while running local commands. DO NOT respond.'),
    say('6:0', 'user', '<system-reminder>\nThe todo list is empty.\n</system-reminder>'),
    say('7:0', 'user', '<turn_aborted>\nThe user interrupted the previous turn on purpose.\n</turn_aborted>'),
    say('8:0', 'user', 'Why does <environment_context> show up in the GUI?'),
    say('9:0', 'user', '<b>bold</b> is not rendered'),
    say('10:0', 'user', '<my-widget>x</my-widget> renders twice'),
  ]);
  assert.deepEqual(items.map(item => item.text), ['Why does <environment_context> show up in the GUI?', '<b>bold</b> is not rendered', '<my-widget>x</my-widget> renders twice']);
  assert.equal(injectedOnly(environment), true);
  assert.equal(injectedOnly('<environment_context> shows as my message, hide it'), false);
  assert.equal(injectedOnly('<b>bold</b>'), false);
  groups.push('Unfiltered injected context, permission rules and Claude bookkeeping are hidden; a person mentioning a tag is kept');
}

{
  const run = (event: Record<string, unknown>, at?: number) => observeTileTurnHook('tt.g1', { cli: 'codex', agent: 'codex', spale_archive_id: 'arch-tt', ...event }, at);
  observeTileConversationHook('tt.g1', { hook_event_name: 'SessionStart', session_id: 'conv-tt', cli: 'codex', agent: 'codex', spale_archive_id: 'arch-tt' });
  assert.equal(tileTurnRunning('tt', 'arch-tt', 'codex'), false);
  assert.equal(run({ hook_event_name: 'UserPromptSubmit', session_id: 'conv-tt' }, 1000), true);
  assert.equal(tileTurnRunning('tt', 'arch-tt', 'codex', 2000), true);
  assert.equal(tileTurnRunning('tt', 'arch-other', 'codex', 2000), false, 'another run of the tile');
  assert.equal(tileTurnRunning('tt', 'arch-tt', 'claude', 2000), false, 'another CLI in the tile');
  run({ hook_event_name: 'Stop', session_id: 'conv-sub', parent_session_id: 'conv-tt' }, 3000);
  run({ hook_event_name: 'Stop', session_id: 'conv-nested' }, 3000);
  assert.equal(tileTurnRunning('tt', 'arch-tt', 'codex', 3000), true);
  run({ hook_event_name: 'PostToolUse', session_id: 'conv-tt' }, 1000 + TURN_QUIET_MS - 10);
  assert.equal(tileTurnRunning('tt', 'arch-tt', 'codex', 1000 + TURN_QUIET_MS + 10), true);
  assert.equal(tileTurnRunning('tt', 'arch-tt', 'codex', 1000 + 2 * TURN_QUIET_MS), false);
  run({ hook_event_name: 'UserPromptSubmit', session_id: 'conv-tt' }, 5000);
  assert.equal(run({ hook_event_name: 'Stop', session_id: 'conv-tt' }, 6000), true);
  assert.equal(tileTurnRunning('tt', 'arch-tt', 'codex', 6001), false);
  groups.push('A run\'s turn is running from its prompt to its own turn end; subagents, nested runs and silence do not count');
}

{
  const claude = [
    say('1:0', 'user', 'Plan the release'),
    say('2:0', 'assistant', 'Planned.', { model: 'claude-opus-5-5' }),
    say('3:0', 'user', '/model sonnet'),
    say('4:0', 'user', 'Now write it'),
    say('5:0', 'assistant', 'Writing.', { model: 'claude-sonnet-5-5' }),
    say('5:1', 'tool', 'Tool: Bash\n{"command":"ls"}', { callId: 'toolu_9', model: 'claude-sonnet-5-5' }),
    say('6:0', 'user', 'And test it'),
    say('7:0', 'assistant', 'Tested.', { model: 'claude-sonnet-5-5' }),
  ];
  const items = tileChatItems(claude);
  assert.deepEqual(items.map(item => [item.kind, item.detail ?? null, item.text]), [
    ['user', null, 'Plan the release'],
    ['assistant', null, 'Planned.'],
    ['note', 'switch', 'Opus 5.5 → Sonnet 5.5'],
    ['user', null, 'Now write it'],
    ['assistant', null, 'Writing.'],
    ['command', '', ''],
    ['user', null, 'And test it'],
    ['assistant', null, 'Tested.'],
  ]);
  // `at` names the answer the model was read from, so a change made in the tile can tell when a newer answer has come.
  assert.deepEqual(modelInUse(claude), { model: 'claude-sonnet-5-5', at: '7:0' });
  const codex = tileChatItems([
    say('1:0', 'system', '', { model: 'gpt-6.2-astra', effort: 'xhigh' }),
    say('2:0', 'user', 'First'),
    say('3:0', 'assistant', 'One.'),
    say('4:0', 'system', '', { model: 'gpt-6.2-astra', effort: 'xhigh' }),
    say('5:0', 'user', 'Second'),
    say('6:0', 'assistant', 'Two.'),
    say('7:0', 'system', '', { model: 'gpt-6.2-astra', effort: 'medium' }),
    say('8:0', 'user', 'Third'),
    say('9:0', 'system', '', { model: 'gpt-6.1-sol', effort: 'medium' }),
    say('10:0', 'user', 'Fourth'),
  ]);
  assert.deepEqual(codex.filter(item => item.detail === 'switch').map(item => item.text), ['xhigh → medium', 'GPT-6.2 Astra → GPT-6.1 Sol']);
  assert.equal(codex.findIndex(item => item.text === 'xhigh → medium') + 1, codex.findIndex(item => item.text === 'Third'), 'the divider stands before the turn that used the new setting');
  assert.equal(modelLabel('claude-haiku-5-5-20261101'), 'Haiku 5.5');
  assert.equal(modelLabel('claude-opus-5'), 'Opus 5');
  assert.equal(modelLabel('opus'), 'Opus');
  assert.equal(modelLabel('qwen3-coder'), 'qwen3-coder');
  assert.equal(modelInUse([say('1:0', 'user', 'hi')]), null);
  assert.equal(tileChatItems([say('1:0', 'user', '/model')])[0].text, '/model', 'a bare /model typed in the terminal stays as said');
  assert.equal(settingPrompt({ prompt: '/model gpt-6.1-sol' }), true);
  assert.equal(settingPrompt({ prompt: '/effort high' }), true);
  assert.equal(settingPrompt({ prompt: '/models are great' }), false);
  assert.equal(settingPrompt({ prompt: 'use /model later' }), false);
  groups.push('A model or effort change shows once, as a divider before the turn that used it; /model and /effort sent from the chat are not turns');
}

{
  // Claude Code answers a /model or /effort typed in its terminal at once, with no turn: its reply is a row with no text.
  const set = (id: string, what: NonNullable<HistoryMessage['set']>): HistoryMessage => ({ id, role: 'system', text: '', set: what });
  const answered = [say('1:0', 'user', 'Plan'), say('2:0', 'assistant', 'Planned.', { model: 'claude-opus-5-5', effort: 'high' })];
  assert.deepEqual(modelInUse([...answered, set('3:0', { effort: 'max' })]), { model: 'claude-opus-5-5', effort: 'high', at: '3:0', setEffort: 'max' },
    'the level typed in the terminal is told at once, and `at` moves so a change waiting here is known to be answered');
  assert.deepEqual(modelInUse([...answered, set('3:0', { effort: 'max' }), set('4:0', { model: 'Fable 5.2', saved: true })]),
    { model: 'claude-opus-5-5', effort: 'high', at: '4:0', setModel: 'Fable 5.2' }, 'an effort set before the model was changed was the earlier model\'s');
  assert.deepEqual(modelInUse([...answered, set('3:0', { model: 'Fable 5.2' }), set('4:0', { effort: 'low' }), set('5:0', { effort: 'xhigh' })]),
    { model: 'claude-opus-5-5', effort: 'high', at: '5:0', setModel: 'Fable 5.2', setEffort: 'xhigh' }, 'the newest of each counts');
  assert.deepEqual(modelInUse([...answered, set('3:0', { effort: 'max' }), say('4:0', 'user', 'Go'), say('5:0', 'assistant', 'Done.', { model: 'claude-opus-5-5', effort: 'max' })]),
    { model: 'claude-opus-5-5', effort: 'max', at: '5:0' }, 'a newer answer says it all again');
  assert.deepEqual(modelInUse([say('1:0', 'user', '/effort low'), set('2:0', { effort: 'low' })]), { model: '', at: '2:0', setEffort: 'low' }, 'before any answer the typed level is still known');
  assert.equal(modelInUse([say('1:0', 'user', 'hi'), set('2:0', {})]), null);
  assert.deepEqual(tileChatItems([...answered, set('3:0', { effort: 'max' })]).map(item => item.kind), ['user', 'assistant'], 'the reply itself is not a row of the chat');

  const models = [{ id: 'default', label: 'Default' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'sonnet', label: 'Claude Sonnet' }, { id: 'claude-fable-5-2', label: 'Fable (newest)' }];
  assert.equal(modelNamed(models, 'Opus 5.5'), 'claude-opus-5-5');
  assert.equal(modelNamed(models, ' sonnet '), 'sonnet', 'an alias is its own id');
  assert.equal(modelNamed(models, 'Fable 5.2'), 'claude-fable-5-2', 'the name of a family and version is the id it is made from');
  assert.equal(modelNamed(models, 'Haiku 5.5'), 'Haiku 5.5', 'a model the list does not hold keeps the name the CLI gave it');

  // Keys in an agent's terminal: only a command, a chord of the CLI or the answering of its list may change a setting.
  const t = 1_000_000;
  assert.equal(settingKeys('k1', 'fix the bug', t), false);
  assert.equal(settingKeys('k1', '\r', t + 10), false, 'a message sent to the agent changes no setting');
  assert.equal(followsSettingKeys('k1', t + 500), false, 'so what another agent\'s CLI saves meanwhile is not this one\'s');
  for (const key of '/model') assert.equal(settingKeys('k1', key, t + 20), false);
  assert.equal(modelKeysAt('k1'), 0, 'no keys that open a model list went there yet');
  assert.equal(settingKeys('k1', '\r', t + 30), true, 'a / command is one');
  assert.equal(modelKeysAt('k1'), t + 30, '/model opens the model list: when it went there is kept');
  for (const key of '/effort high') settingKeys('k9', key, t + 40);
  settingKeys('k9', '\r', t + 41);
  assert.equal(modelKeysAt('k9'), 0, 'a command that changes something else is not one of those');
  for (const key of '/models') settingKeys('k9', key, t + 50);
  settingKeys('k9', '\r', t + 51);
  assert.equal(modelKeysAt('k9'), t + 51, 'OpenCode spells it /models');
  assert.equal(settingKeys('k8', '\u001bp', t + 60, 'claude'), true);
  assert.equal(modelKeysAt('k8'), t + 60, 'and Claude Code opens its list with Alt+P');
  settingKeys('k7', '\u001bp', t + 60, 'codex');
  assert.equal(modelKeysAt('k7'), 0, 'which is its key alone');
  assert.equal(settingKeys('k1', '\u001b[B', t + 2_000), true, 'and so are the keys that answer the list it opened');
  assert.equal(settingKeys('k1', '\r', t + 3_000), true);
  assert.equal(followsSettingKeys('k1', t + 4_000), true);
  assert.equal(followsSettingKeys('k1', t + 2_999), false, 'a change seen before the keys is not theirs');
  assert.equal(followsSettingKeys('k1', t + 3_000 + SETTING_KEYS_WINDOW_MS + 1), false, 'nor one long after them');
  assert.equal(settingKeys('k1', 'x', t + 3_000 + SETTING_KEYS_WINDOW_MS + 5), false, 'the window closes when the keys stop');
  assert.equal(settingKeys('k2', '/effort high\r', t), true, 'a command sent whole from the chat counts the same');
  assert.equal(settingKeys('k3', 'x/\u007f\u007f/mod\r', t), true, 'what was rubbed out is not on the line');
  assert.equal(settingKeys('k4', 'see /model\r', t), false, 'a / inside a sentence is not a command');
  assert.equal(settingKeys('k5', '\u0014', t), true, 'a chord of the CLI itself may switch its variant');
  assert.equal(settingKeys('k6', '\t', t), false);
  // A setting bound to a key that a terminal sends after Escape: a function key, Shift+Tab, Alt with a letter.
  const chords = ['\u001bOQ', '\u001b[1;2Q', '\u001b[12~', '\u001b[24;5~', '\u001b[Z', '\u001bp', '\u001bM'];
  chords.forEach((chord, at) => assert.equal(settingKeys(`chord${at}`, chord, t), true, `${JSON.stringify(chord)} is a chord`));
  // What a terminal sends by itself is not one: arrows, Home, Delete, the mouse, focus, a paste, and its answers.
  const own = ['\u001b[A', '\u001b[1;5C', '\u001b[H', '\u001b[3~', '\u001b[5~', '\u001b[<0;12;4M', '\u001b[I', '\u001b[O',
    '\u001b[200~pasted\u001b[201~', '\u001b[24;80R', '\u001b[1;2R', '\u001b[?1;2c', '\u001b]10;rgb:ffff/ffff/ffff\u001b\\', '\u001b'];
  own.forEach((keys, at) => assert.equal(settingKeys(`own${at}`, keys, t), false, `${JSON.stringify(keys)} is not a chord`));
  assert.equal(settingKeys('tab-opencode', '\t', t, 'opencode'), true, 'in OpenCode a Tab steps to the next agent');
  assert.equal(settingKeys('tab-codex', '\t', t, 'codex'), false);
  assert.equal(followsSettingKeys('never', t), false);
  groups.push('A model or effort typed in the agent\'s own terminal is told without waiting for its next answer, and only that agent\'s keys count');
}

{
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  const earlier: HandoffRecord[] = [
    { role: 'user', text: 'Keep the public API stable' },
    { role: 'assistant', text: 'Understood.' },
    { role: 'user', text: 'Now fix the failing test' },
    { role: 'assistant', text: 'Fixed: the mock returned \u0085 a stale value.' },
  ];
  const wire = withHandoff('Run the whole suite', 'Claude · Opus 5.5', earlier);
  assert.ok(wire.startsWith('Run the whole suite\n\n[You take over this conversation from Claude · Opus 5.5. '), 'the user\'s words come first, so every title taken from a first message stays theirs');
  assert.ok(!/[\u007f-\u009f]/.test(wire), 'nothing the GUI send path refuses as a terminal control');
  const parsed = parseHandoff(wire)!;
  assert.equal(parsed.message, 'Run the whole suite');
  assert.equal(parsed.from, 'Claude · Opus 5.5');
  assert.deepEqual(parsed.earlier.map(record => record.text), ['Keep the public API stable', 'Understood.', 'Now fix the failing test', 'Fixed: the mock returned  a stale value.']);
  assert.equal(withoutHandoff(wire.replace(/\n/g, '\r\n') + '\n'), 'Run the whole suite', 'a CLI that saves CRLF or a trailing newline still gives back the user\'s words');
  assert.equal(parseHandoff('Run [End of the earlier conversation]'), null, 'any other message is left as it is');
  assert.equal(withHandoff('hi', 'Claude', []), 'hi', 'nothing earlier, nothing added');

  const long = Array.from({ length: 200 }, (_, at): HandoffRecord => ({ role: at % 2 ? 'assistant' : 'user', text: `message ${at} ` + '世界"\\'.repeat(900) }));
  for (const text of ['go on', 'x'.repeat(9000)]) {
    const sent = withHandoff(text, 'Codex', long);
    assert.ok(bytes(sent) <= MESSAGE_BYTES, 'one GUI message holds it all');
    const kept = parseHandoff(sent)!.earlier;
    assert.ok(kept.length >= 2 && kept[0].text.startsWith('message 0 ') && kept.at(-1)!.text.startsWith('message 199 '), 'the first message and the latest ones');
    assert.ok(kept.every(record => record.excerpt), 'cut messages say so');
  }
  assert.equal(withHandoff('y'.repeat(15_500), 'Codex', long), 'y'.repeat(15_500), 'a message that leaves no room goes alone');
  assert.equal(parseHandoff(withHandoff('q', 'A] [B\nC', earlier))!.from, 'A B C', 'a label cannot end the header early');

  const items = tileChatItems([say('1:0', 'user', wire), say('2:0', 'assistant', 'All 40 pass.')], undefined, { agent: 'Codex' });
  assert.deepEqual(items.map(item => [item.kind, item.text]), [
    ['user', 'Keep the public API stable'], ['assistant', 'Understood.'], ['user', 'Now fix the failing test'], ['assistant', 'Fixed: the mock returned  a stale value.'],
    ['note', 'Claude · Opus 5.5 → Codex'], ['user', 'Run the whole suite'], ['assistant', 'All 40 pass.'],
  ], 'a conversation a CLI took over shows what it carried, a divider, then the rest');
  assert.equal(items[4].detail, 'agent-switch');
  assert.ok(items.slice(0, 5).every(item => item.id.startsWith(EARLIER_ID)) && new Set(items.map(item => item.id)).size === items.length, 'its rows have their own ids');
  assert.deepEqual(items.map(item => item.seq), items.map((_, at) => at));

  const kept = tileChatItems([say('1:0', 'user', wire), say('2:0', 'assistant', 'All 40 pass.')], undefined, {
    agent: 'Codex', earlier: { from: 'Claude', to: 'Codex · GPT-5.5', messages: [say('1:0', 'user', 'Keep the public API stable'), say('2:0', 'tool', 'Tool: Bash\n{"command":"npm test"}', { callId: 'c1' }), say('3:0', 'assistant', 'Understood.')] },
  });
  assert.deepEqual(kept.map(item => [item.kind, item.title ?? item.text]), [
    ['user', 'Keep the public API stable'], ['command', 'npm test'], ['assistant', 'Understood.'], ['note', 'Claude → Codex · GPT-5.5'], ['user', 'Run the whole suite'], ['assistant', 'All 40 pass.'],
  ], 'while the tile still has the earlier conversation it shows it whole, and the first message only as written');
  assert.equal(tileChatItems([say('1:0', 'user', 'plain')], undefined, { agent: 'Codex' })[0].seq, 0);

  startTileHandoff('tile-b', { from: 'Claude', to: 'Codex', earlier: [say('a', 'user', 'Keep the public API stable'), say('b', 'user', '/model opus'), say('c', 'assistant', 'Understood.')] }, 'tile-a');
  assert.equal(tileHandoffWire('tile-b', '/model gpt-5.5'), '/model gpt-5.5', 'a command goes alone');
  assert.equal(tileHandoffWire('tile-b', '!git status'), '!git status');
  const first = tileHandoffWire('tile-b', 'Continue');
  assert.deepEqual(parseHandoff(first)!.earlier.map(record => record.text), ['Keep the public API stable', 'Understood.'], 'the first message carries what was said, not the setting commands');
  assert.equal(tileHandoffWire('tile-b', 'Continue'), first, 'a retry sends the same words');
  const chained = tileTranscript('tile-b', [say('1:0', 'user', first), say('2:0', 'assistant', 'On it.')]);
  assert.deepEqual(chained.map(message => message.text), ['Keep the public API stable', '/model opus', 'Understood.', 'Continue', 'On it.'], 'a second switch hands on the whole conversation, once');
  markTileHandoffSent('tile-b');
  assert.equal(tileHandoffWire('tile-b', 'Next'), 'Next', 'only the first message carries it');
  assert.equal(tileHandoff('tile-a'), undefined, 'the tile it replaced has none');
  const restarted = tileTranscript('tile-c', [say('1:0', 'user', first), say('2:0', 'assistant', 'On it.')]);
  assert.deepEqual(restarted.map(message => message.text), ['Keep the public API stable', 'Understood.', 'Continue', 'On it.'], 'after a restart the first message gives back what it carried');
  assert.equal(new Set(restarted.map(message => message.id)).size, restarted.length);
  startTileHandoff('ssh-tile', { from: 'Claude', to: 'Codex', earlier: [say('r1', 'user', 'old')], splitAfter: 'r2' });
  assert.deepEqual(tileTranscript('ssh-tile', [say('r1', 'user', 'old'), say('r2', 'assistant', 'old answer'), say('r3', 'user', 'new')]).map(message => message.text), ['old', 'new'],
    'a tile that kept its terminal hands on only what came after the last switch');
  groups.push('A switch to another CLI carries the conversation in the first message, within one GUI message, and the tile shows it once, with a divider');

  const file = 'C:\\Users\\me\\.spale\\handoffs\\t1-x.md';
  const cutWire = withHandoff('go on', 'Claude', long, MESSAGE_BYTES, file);
  assert.ok(cutWire.includes(`[The whole earlier conversation is in this file: ${file} . Read it only when you need more of it.]`), 'what the records leave out is in a file the message names, as T3 Code lets an agent read what a handoff omitted');
  assert.ok(bytes(cutWire) <= MESSAGE_BYTES, 'and the pointer fits too');
  const readBack = parseHandoff(cutWire)!;
  assert.ok(readBack.message === 'go on' && readBack.earlier.length >= 2 && readBack.earlier.every(record => record.text.startsWith('message ')), 'a reader skips the pointer line');
  assert.ok(!withHandoff('go on', 'Claude', earlier, MESSAGE_BYTES, file).includes(file), 'a conversation that went whole needs no pointer');
  assert.equal(handoffBlock(bytes('typed in the terminal'), 'Claude', earlier), withHandoff('typed in the terminal', 'Claude', earlier).slice('typed in the terminal'.length),
    'the block pasted after what was typed in a terminal is the same as the end of a chat message');
  assert.equal(handoffBlock(5, 'Claude', []), '');
  const pasted = 'typed in the terminal' + handoffBlock(21, 'Claude', earlier).replace(/^\n\n/, '');
  assert.equal(parseHandoff(pasted)?.message, 'typed in the terminal', 'a CLI that drops the blank line a paste began with is still read');
  startTileHandoff('tile-t', { from: 'Claude', to: 'Codex', earlier: [say('a', 'user', 'Keep the public API stable')] });
  assert.equal(tileHandoffBlock('tile-t', '   '), '', 'an empty terminal input gets nothing');
  assert.equal(tileHandoffBlock('tile-t', '/compact'), '', 'nor a command typed there');
  assert.ok(tileHandoffBlock('tile-t', 'continue').startsWith('\n\n[You take over this conversation from Claude.'));
  const transcript = handoffTranscript({ from: 'Claude', to: 'Codex', earlier: [say('a', 'user', 'Keep the public API stable'), say('b', 'tool', 'Tool: Bash'), say('c', 'assistant', 'Understood.')] });
  assert.ok(transcript.includes('## User\n\nKeep the public API stable\n') && transcript.includes('## Claude\n\nUnderstood.') && !transcript.includes('Tool: Bash'), 'the file holds what was said, whole');
  groups.push('A message typed into the terminal carries the same block; what does not fit is in a file the message names');
}

{
  const shortened = '\n[Preview shortened; full content remains in the CLI history.]';
  const items = tileChatItems([
    say('1:0', 'tool', `Tool: Bash\n${JSON.stringify({ command: 'python -I - <<\'EOF\'\nprint("hi")\nEOF', description: 'Say hi' })}`, { callId: 't1' }),
    say('2:0', 'tool', 'hi', { callId: 't1' }),
    say('3:0', 'tool', `Tool: Write\n${JSON.stringify({ file_path: 'D:\\fixture\\src\\acme.ts', content: 'export const a = 1;\nexport const b = "x";\n' })}`, { callId: 't2' }),
    say('4:0', 'tool', 'File created successfully at: D:\\fixture\\src\\acme.ts', { callId: 't2' }),
    say('5:0', 'tool', `Tool: Edit\n${JSON.stringify({ file_path: 'D:\\fixture\\src\\acme.ts', old_string: 'keep\nold line\nend', new_string: 'keep\nnew line\nend' })}`, { callId: 't3' }),
    say('6:0', 'tool', 'The file D:\\fixture\\src\\acme.ts has been updated successfully.', { callId: 't3' }),
    say('7:0', 'tool', `Tool: Write\n${JSON.stringify({ file_path: 'D:\\fixture\\big.py', content: 'x = 1\n'.repeat(3000) }).slice(0, 8192)}${shortened}`, { callId: 't4' }),
    say('8:0', 'tool', `Tool: Read\n${JSON.stringify({ file_path: 'D:\\fixture\\shot.png' })}`, { callId: 't5' }),
    say('9:0', 'tool', '[Image: image/png]', { callId: 't5' }),
  ], 'D:\\fixture');
  const [run, write, edit, big, image] = items;
  assert.deepEqual(run.code, { language: 'bash', text: 'python -I - <<\'EOF\'\nprint("hi")\nEOF' }, 'a command opens on the whole command, not only its first line');
  assert.equal(run.text, 'hi');
  assert.deepEqual(write.code, { language: 'typescript', text: 'export const a = 1;\nexport const b = "x";\n', name: 'acme.ts' }, 'a written file opens on what was written, coloured by its name');
  assert.deepEqual(edit.code, { language: 'diff', text: ' keep\n-old line\n+new line\n end', name: 'acme.ts' }, 'an edit opens as a diff with the lines around it');
  assert.equal(big.code?.language, 'python');
  assert.equal(big.code?.cut, true, 'input the history shortened is still shown, and said to be shortened');
  assert.ok(big.code!.text.startsWith('x = 1\nx = 1\n') && !big.code!.text.includes('Preview shortened'));
  assert.equal(image.status, 'completed', 'a picture a tool read answers its call');
  assert.equal(image.code, undefined);

  const read = readOutputCode('Read', 'src\\acme.ts', '12\texport const a = 1;\n13\t\n14\texport const b = 2;');
  assert.deepEqual(read, { language: 'typescript', text: 'export const a = 1;\n\nexport const b = 2;', start: 12, name: 'acme.ts' }, 'a file read is shown without the CLI\'s line numbers');
  assert.equal(readOutputCode('Read', 'notes.txt', 'Error: file not found')?.text, undefined, 'output that is not a numbered file stays text');
  assert.equal(readOutputCode('Grep', 'a.ts', '1\tx'), undefined);
  assert.equal(languageOfPath('C:\\a\\Dockerfile'), 'bash');
  assert.equal(languageOfPath('main.rs'), 'rust');
  assert.equal(languageOfPath('README'), '');
  assert.ok(looksLikeDiff('update src/a.rs\n\n--- src/a.rs\n@@ -1 +1 @@\n-old\n+new'));
  assert.ok(!looksLikeDiff('- a list\n- of things'));

  const body = (item: ChatItem) => toolBody(item);
  const base = { id: 'x', createdAt: 0, seq: 0, streaming: false };
  assert.deepEqual(body({ ...base, kind: 'tool', title: 'Edit', text: 'The file a.ts has been updated successfully.', status: 'completed', code: { language: 'diff', text: '-a\n+b' } }),
    { code: { language: 'diff', text: '-a\n+b' }, output: '' }, 'an edit\'s own words give way to its diff');
  assert.equal(body({ ...base, kind: 'tool', title: 'Edit', text: 'String not found', status: 'failed', code: { language: 'diff', text: '-a\n+b' } })?.output, 'String not found', 'a failed edit says why');
  assert.equal(body({ ...base, kind: 'tool', title: 'Edit', detail: 'a.rs', text: 'update a.rs\n\n--- a.rs\n@@ -1 +1 @@\n-old\n+new', status: 'completed' })?.code?.language, 'diff', 'a diff given as output (SpaleChat, Codex) is drawn as one');
  assert.equal(body({ ...base, kind: 'tool', title: 'Read', detail: 'a.py', text: '1\timport os', status: 'completed' })?.code?.language, 'python');
  assert.equal(body({ ...base, kind: 'tool', title: 'Grep', text: '', status: 'completed' }), null, 'a row with nothing to show does not open');
  assert.deepEqual(body({ ...base, kind: 'tool', title: 'Write', detail: 'D:\\fixture\\a.ts', text: JSON.stringify({ file_path: 'D:\\fixture\\a.ts', content: 'let a = 1;' }, null, 2), status: 'completed' }),
    { code: { language: 'typescript', text: 'let a = 1;', name: 'a.ts' }, output: '' }, 'SpaleChat\'s file tool, whose text is its input, opens on the code');
  groups.push('An opened tool row shows the command, the file written, the edit as a diff or the file read as code');
}

console.log(`PASS ${groups.length} tile chat groups:\n- ${groups.join('\n- ')}`);
