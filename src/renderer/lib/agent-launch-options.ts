import { getAgentCli } from '../../shared/agent-clis';
import type { AgentCliCapabilities, CliOptionCapability } from '../../shared/types';

export interface AgentLaunchChoices {
  autoApprove: boolean;
  plan: boolean;
  model?: string;
  effort?: string;
}

export interface AgentLaunchOptions {
  args: string[];
  env: Record<string, string>;
}

function words(flag: string | undefined): string[] {
  return (flag ?? '').split(/\s+/).filter(Boolean);
}

const CHOICE_VALUE = /^[A-Za-z0-9._:/+-]{1,96}$/;

function choiceArgs(value: string | undefined, cap: CliOptionCapability | null | undefined): string[] {
  const v = (value ?? '').trim();
  if (!v || !cap?.flag || cap.via === 'env-config' || !CHOICE_VALUE.test(v)) return [];
  const payload = cap.configKey ? `${cap.configKey}=${v}` : v;
  return cap.separator === '=' ? [`${cap.flag}=${payload}`] : [cap.flag, payload];
}

/** The arguments that start `cliId` on `model`, or none when its CLI takes no model this way. */
export function modelLaunchArgs(model: string, caps?: AgentCliCapabilities | null): string[] {
  return choiceArgs(model, caps?.model);
}

export function agentLaunchOptions(cliId: string, choices: AgentLaunchChoices, caps?: AgentCliCapabilities | null): AgentLaunchOptions {
  const cli = getAgentCli(cliId);
  const args: string[] = [];
  const env: Record<string, string> = {};
  if (choices.plan) {
    args.push(...words(cli?.planModeFlag));
    Object.assign(env, cli?.planModeEnv ?? {});
  } else if (choices.autoApprove) {
    args.push(...words(cli?.autoApproveFlag));
    Object.assign(env, cli?.autoApproveEnv ?? {});
  } else if (cli?.id === 'claude') {
    const modes = caps?.permissionModes ?? [];
    args.push('--permission-mode', modes.includes('manual') ? 'manual' : modes.includes('default') ? 'default' : 'manual');
  } else {
    args.push(...words(cli?.manualApproveFlag));
    Object.assign(env, cli?.manualApproveEnv ?? {});
  }
  args.push(...choiceArgs(choices.model, caps?.model));
  args.push(...choiceArgs(choices.effort, caps?.effort));
  if (cli?.id === 'opencode' && choices.model && choices.effort && CHOICE_VALUE.test(choices.model) && CHOICE_VALUE.test(choices.effort)) {
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ agent: { build: { model: choices.model, variant: choices.effort }, plan: { model: choices.model, variant: choices.effort } } });
  }
  return { args, env };
}

export function skipPermissionsLaunch(cliId: string): AgentLaunchOptions | null {
  const cli = getAgentCli(cliId);
  if (!cli?.autoApproveFlag && !cli?.autoApproveEnv) return null;
  const args = words(cli.autoApproveFlag).filter((flag) => !(cli.id === 'codex' && flag === '--dangerously-bypass-hook-trust'));
  return { args, env: { ...(cli.autoApproveEnv ?? {}) } };
}

/** `ask` starts a CLI without a word about permissions, `manual` tells it to ask: Claude Code's default can be auto. */
export type SpacePermission = 'ask' | 'manual' | 'edits' | 'auto' | 'skip';
/** The mode a terminal was left in, as it is started again (`lib/agent-mode-memory.ts` keeps these fields). */
export function keptPermission(kept: { autoAccept?: boolean; permission?: 'edits' | 'auto'; modeRead?: boolean }): SpacePermission {
  return kept.autoAccept ? 'skip' : kept.permission ?? (kept.modeRead ? 'manual' : 'ask');
}
/** The fields a terminal started with `level` keeps. */
export function permissionFields(level: SpacePermission): { autoAccept: boolean; permission?: 'edits' | 'auto'; modeRead?: boolean } {
  return { autoAccept: level === 'skip', permission: level === 'edits' || level === 'auto' ? level : undefined, modeRead: level === 'manual' || undefined };
}
export function spacePermissionFor(cliId: string, wanted: SpacePermission, permissionModes?: string[]): SpacePermission {
  if (wanted === 'skip') return skipPermissionsLaunch(cliId) ? 'skip' : 'ask';
  if (wanted === 'manual') return cliId === 'claude' ? 'manual' : 'ask';
  const cli = getAgentCli(cliId);
  const listed = (flag?: string) => cliId !== 'claude' || !flag || !permissionModes?.length || permissionModes.includes(flag.split(/s+/).pop() ?? '');
  if (wanted === 'auto' && supportsAutoMode(cliId) && listed(cli?.autoModeFlag)) return 'auto';
  if ((wanted === 'auto' || wanted === 'edits') && supportsAcceptEdits(cliId) && listed(cli?.acceptEditsFlag)) return 'edits';
  return 'ask';
}
export function spacePermissionLaunch(cliId: string, mode: SpacePermission): AgentLaunchOptions | null {
  const cli = getAgentCli(cliId);
  if (!cli || mode === 'ask') return null;
  if (mode === 'skip') return skipPermissionsLaunch(cliId);
  // `default` is what every version takes: the newer name for it, `manual`, is unknown to an older one over ssh.
  if (mode === 'manual') return cliId === 'claude' ? { args: ['--permission-mode', 'default'], env: {} } : null;
  if (mode === 'auto') return cli.autoModeFlag ? { args: words(cli.autoModeFlag), env: {} } : null;
  return cli.acceptEditsFlag || cli.acceptEditsEnv ? { args: words(cli.acceptEditsFlag), env: { ...(cli.acceptEditsEnv ?? {}) } } : null;
}

export function permissionChoices(cliId: string): Array<{ id: 'ask' | 'auto'; title: string; detail: string }> {
  const cli = getAgentCli(cliId);
  const rows: Array<{ id: 'ask' | 'auto'; title: string; detail: string }> = [
    { id: 'ask', title: 'Ask before acting', detail: cli?.manualApproveFlag || cli?.manualApproveEnv || cli?.id === 'claude' ? 'The CLI stops for every edit and command' : 'The CLI decides when to ask' },
  ];
  if (cli?.autoApproveFlag || cli?.autoApproveEnv) rows.push({ id: 'auto', title: 'Auto-approve', detail: 'Runs edits and commands without asking' });
  return rows;
}

export function supportsAcceptEdits(cliId: string): boolean {
  const cli = getAgentCli(cliId);
  return !!(cli?.acceptEditsFlag || cli?.acceptEditsEnv);
}

export function supportsAutoMode(cliId: string): boolean {
  return !!getAgentCli(cliId)?.autoModeFlag;
}

export function supportsPlanMode(cliId: string): boolean {
  const cli = getAgentCli(cliId);
  return !!(cli?.planModeFlag || cli?.planModeEnv);
}
