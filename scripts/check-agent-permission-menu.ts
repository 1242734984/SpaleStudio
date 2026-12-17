import assert from 'node:assert/strict';
import { AGENT_CLIS, getAgentCli } from '../src/shared/agent-clis';
import { agentLaunchOptions, keptPermission, permissionFields, skipPermissionsLaunch, spacePermissionFor, spacePermissionLaunch, supportsPlanMode } from '../src/renderer/lib/agent-launch-options';
import { agentEnv, buildAgentCommand, buildResumeCommand } from '../src/renderer/lib/swarm/command';
import { agentHistoryResumeCommand } from '../src/renderer/lib/resume-agent-history';
import { agentPermissionMode, agentPermissionPatch, waitsForRestart } from '../src/renderer/lib/swarm/permission-policy';
import { effortAfterBulk, effortWordsFor, rosterEffortWords } from '../src/renderer/lib/swarm/bulk-effort';
import { rememberedSkipPermissions, rememberSkipPermissions } from '../src/renderer/lib/skip-permissions-memory';
import type { AgentCliCapabilities } from '../src/shared/types';

const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
};

const NO_BYPASS = new Set(['grok-build']);
for (const cli of AGENT_CLIS) {
  const skip = skipPermissionsLaunch(cli.id);
  if (NO_BYPASS.has(cli.id)) { assert.equal(skip, null, `${cli.id} is listed as having no bypass`); continue; }
  assert.ok(skip && (skip.args.length || Object.keys(skip.env).length), `${cli.id} has a bypass`);
  assert.deepEqual(agentLaunchOptions(cli.id, { autoApprove: true, plan: false }).env, skip!.env, `${cli.id} env agrees`);
}

const base = (agentType: string, autoApprove: boolean) => ({ agentType, autoApprove, launchMode: 'normal' as const, shell: 'powershell' as const, prompt: 'go', label: 'A', role: 'builder' as const });

const codexSkip = buildAgentCommand(base('codex', true) as never).command;
assert.match(codexSkip, /--dangerously-bypass-approvals-and-sandbox/);
assert.doesNotMatch(codexSkip, /--ask-for-approval/);
const codexManual = buildAgentCommand(base('codex', false) as never).command;
assert.match(codexManual, /--ask-for-approval on-request --sandbox workspace-write/);
assert.doesNotMatch(codexManual, /--dangerously-bypass-approvals/);
const codexResume = buildResumeCommand({ agentType: 'codex', nativeId: 'abc', autoApprove: true, launchMode: 'normal', shell: 'powershell' });
assert.match(codexResume, /resume abc/);
assert.match(codexResume, /--dangerously-bypass-approvals-and-sandbox/);
assert.ok(!skipPermissionsLaunch('codex')!.args.includes('--dangerously-bypass-hook-trust'), 'Space keeps Codex hook trust');

const config = (autoApprove: boolean) => ({ agentType: 'opencode', autoApprove, launchMode: 'normal' as const, label: 'A', role: 'builder' as const });
assert.equal(agentEnv(config(true) as never, '', 'scope').OPENCODE_PERMISSION, '{"*":"allow"}');
assert.equal(agentEnv(config(false) as never, '', 'scope').OPENCODE_PERMISSION, '{"*":"ask"}');
const resolved = { file: 'opencode', args: [], resolvedFrom: 'opencode' } as never;
const opencodeResume = agentHistoryResumeCommand({ provider: 'opencode', nativeSessionId: 'ses_abc', resumeStatus: 'verified', cwd: 'F:/demo' } as never, 'pwsh.exe', resolved, null, { autoApprove: true, launchMode: 'normal' });
assert.match(opencodeResume, /OPENCODE_PERMISSION/);
assert.match(opencodeResume, /allow/);

const cmd = (agentType: string, approvalMode: 'edits' | 'auto' | undefined, caps?: unknown) =>
  buildAgentCommand({ ...base(agentType, false), approvalMode, choices: caps ? { caps } : undefined } as never).command;
assert.match(cmd('claude', 'edits'), /--permission-mode acceptEdits/);
assert.match(cmd('claude', 'auto'), /--permission-mode auto/);
assert.match(cmd('claude', 'auto', { permissionModes: ['default', 'acceptEdits', 'plan'] }), /--permission-mode (manual|default)/, 'an older Claude without auto asks');
assert.doesNotMatch(cmd('claude', 'auto', { permissionModes: ['default', 'acceptEdits', 'plan'] }), /--permission-mode auto/);
assert.match(cmd('codex', 'auto'), /--approve-for-me/);
assert.doesNotMatch(cmd('codex', 'auto'), /--dangerously-bypass/);
assert.match(cmd('codex', 'edits'), /--ask-for-approval on-request --sandbox workspace-write/, 'Codex has no separate accept-edits step');
assert.match(buildResumeCommand({ agentType: 'codex', nativeId: 'abc', autoApprove: false, launchMode: 'normal', approvalMode: 'auto', shell: 'powershell' })!, /resume abc.*--approve-for-me/);
assert.match(cmd('antigravity', 'edits'), /--mode accept-edits/);
// A Claude tile is brought back with the mode it kept (lib/agent-mode-memory.ts, App.tsx's restore).
const claudeResume = (autoApprove: boolean, approvalMode?: 'edits' | 'auto') => buildResumeCommand({ agentType: 'claude', nativeId: 'abc', autoApprove, launchMode: 'normal', approvalMode, shell: 'powershell' })!;
assert.match(claudeResume(true), /--resume abc.*--dangerously-skip-permissions/);
assert.match(claudeResume(false, 'auto'), /--resume abc.*--permission-mode auto/);
assert.match(claudeResume(false, 'edits'), /--resume abc.*--permission-mode acceptEdits/);
assert.match(claudeResume(false), /--resume abc.*--permission-mode (manual|default)/);
// Without a conversation yet it is started anew: manual has to be said, for Claude Code's own default can be auto.
const anew = (kept: Parameters<typeof keptPermission>[0], cli = 'claude') => spacePermissionLaunch(cli, spacePermissionFor(cli, keptPermission(kept)))?.args.join(' ') ?? null;
assert.equal(anew({ modeRead: true }), '--permission-mode default', 'left in manual: told to ask');
assert.equal(anew({}), null, 'never read: the CLI starts as it likes');
assert.match(anew({ permission: 'auto', modeRead: true })!, /--permission-mode auto/);
assert.match(anew({ autoAccept: true, modeRead: true })!, /--dangerously-skip-permissions/);
assert.equal(anew({ modeRead: true }, 'codex'), null, 'only Claude Code is read and told');
for (const level of ['manual', 'edits', 'auto', 'skip'] as const) assert.equal(keptPermission(permissionFields(level)), level);
assert.match(buildAgentCommand({ ...base('antigravity', false), launchMode: 'plan' } as never).command, /--mode plan/);
assert.match(cmd('gemini', 'edits'), /--approval-mode=auto_edit/);
assert.match(cmd('qwen-coder', 'edits'), /--approval-mode=auto-edit/);
assert.equal(agentEnv({ ...config(false), approvalMode: 'edits' } as never, '', 'scope').OPENCODE_PERMISSION, '{"*":"ask","edit":"allow"}');
assert.equal(agentEnv({ ...config(false), approvalMode: 'auto' } as never, '', 'scope').OPENCODE_PERMISSION, '{"*":"ask"}', 'OpenCode has no auto step');
assert.match(cmd('cursor', 'edits'), /^(?!.*accept)/, 'a CLI without the step is not given a made-up flag');

assert.equal(agentPermissionMode({ autoApprove: true, launchMode: 'normal' }), 'skip');
assert.equal(agentPermissionMode({ autoApprove: false }), 'manual');
assert.equal(agentPermissionMode({ autoApprove: true, launchMode: 'plan' }), 'plan');
assert.deepEqual(agentPermissionPatch('plan'), { autoApprove: false, launchMode: 'plan', approvalMode: undefined });
assert.deepEqual(agentPermissionPatch('skip'), { autoApprove: true, launchMode: 'normal', approvalMode: undefined });
assert.deepEqual(agentPermissionPatch('manual'), { autoApprove: false, launchMode: 'normal', approvalMode: undefined });
assert.deepEqual(agentPermissionPatch('edits'), { autoApprove: false, launchMode: 'normal', approvalMode: 'edits' });
assert.deepEqual(agentPermissionPatch('auto'), { autoApprove: false, launchMode: 'normal', approvalMode: 'auto' });
assert.equal(agentPermissionMode({ autoApprove: false, approvalMode: 'auto' }), 'auto');
assert.equal(agentPermissionMode({ autoApprove: true, approvalMode: 'auto' }), 'skip', 'Skip wins over a leftover step');
assert.equal(agentPermissionMode({ autoApprove: false, launchMode: 'plan', approvalMode: 'edits' }), 'plan');

const live = { sessionId: 's', status: 'running', startedMode: 'manual' as const };
assert.equal(waitsForRestart({ ...live, autoApprove: false, launchMode: 'normal' }), false);
assert.equal(waitsForRestart({ ...live, autoApprove: true, launchMode: 'normal' }), true);
assert.equal(waitsForRestart({ ...live, autoApprove: false, launchMode: 'normal', approvalMode: 'auto' }), true);
assert.equal(waitsForRestart({ ...live, sessionId: undefined, autoApprove: true }), false);
assert.equal(waitsForRestart({ ...live, status: 'done', autoApprove: true }), false);
assert.equal(waitsForRestart({ ...live, startedMode: undefined, autoApprove: true }), false);

for (const cli of AGENT_CLIS) assert.equal(supportsPlanMode(cli.id), !!(cli.planModeFlag || cli.planModeEnv));
assert.ok(getAgentCli('codex') && getAgentCli('opencode'));

const cap = (choices: string[], extra: object = {}) => ({ effort: { flag: '--effort', separator: ' ', choices, suggestions: [], help: '', source: 'help', ...extra } }) as unknown as AgentCliCapabilities;
const caps: Record<string, AgentCliCapabilities> = {
  claude: cap(['low', 'high', 'max']),
  codex: cap(['low', 'high', 'xhigh']),
  opencode: cap(['fast'], { via: 'env-config', perModel: { 'x/y': ['high'] } }),
};
const capsOf = (id: string) => caps[id];
const roster = [{ agentType: 'claude', effort: 'low' }, { agentType: 'codex' }, { agentType: 'opencode' }, { agentType: 'opencode', model: 'x/y' }, { agentType: 'aider', effort: 'keep' }];
assert.deepEqual(rosterEffortWords(roster, capsOf), ['low', 'high', 'max', 'xhigh']);
assert.deepEqual(effortWordsFor(caps.opencode), [], 'OpenCode takes no effort before a model');
assert.deepEqual(roster.map((a) => effortAfterBulk(a, 'high', capsOf)), ['high', 'high', undefined, 'high', 'keep']);
assert.deepEqual(roster.map((a) => effortAfterBulk(a, 'max', capsOf)), ['max', undefined, undefined, undefined, 'keep']);
assert.deepEqual(roster.map((a) => effortAfterBulk(a, undefined, capsOf)), roster.map(() => undefined));

assert.equal(rememberedSkipPermissions('swarm'), false);
rememberSkipPermissions('swarm', true);
assert.equal(rememberedSkipPermissions('swarm'), true);
assert.equal(rememberedSkipPermissions('space'), false);
rememberSkipPermissions('swarm', false);
assert.equal(rememberedSkipPermissions('swarm'), false);

console.log('agent permission menu checks passed');
