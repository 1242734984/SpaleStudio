import resourceAdapters from "./provider-resource-adapters.json";

export interface AgentCli {
  resourceConfigFiles?: string[];
  resourceConfigJsonPointers?: Record<string, string[]>;
  id: string;
  name: string;
  bin: string;
  tag: string;
  blurb?: string;
  extra?: boolean;
  installHint: string;
  installCmd?: string;
  updateCmd?: string;
  installDocs?: string;
  permissionRe?: RegExp;
  idleRe?: RegExp;
  busyRe?: RegExp;
  autoMode?: {
    cycleKeys: string;
    onRe: RegExp;
    offRe: RegExp;
    maxCycles: number;
    label: string;
  };


  promptStrategy?: 'inline-arg' | 'type-after-launch';
  inlineTemplate?: string;
  defaultArgs?: string;
  autoApproveFlag?: string;
  autoApproveEnv?: Record<string, string>;
  manualApproveFlag?: string;
  manualApproveEnv?: Record<string, string>;
  acceptEditsFlag?: string;
  acceptEditsEnv?: Record<string, string>;
  autoModeFlag?: string;
  planModeFlag?: string;
  planModeEnv?: Record<string, string>;
  spawnGraceMs?: number;
  readyMarkers?: string[];
  inactivityIdleMs?: number;
  resumeStrategy?: 'native-id' | 'continue' | 'none';
  resumeTemplate?: string;
  continueTemplate?: string;
}

export interface MenuWording {
  re: RegExp;
  words: string;
}

export const CLAUDE_MENU_QUESTIONS: readonly MenuWording[] = [
  { re: /Do\s*you\s*want\s*to\s*proceed/, words: 'Do you want to proceed?' },
  { re: /Do\s*you\s*want\s*to\s*allow/, words: 'Do you want to allow this?' },
  { re: /Do\s*you\s*want\s*to\s*make\s*this\s*edit/, words: 'Do you want to make this edit?' },
  { re: /Do\s*you\s*want\s*to\s*use\s*this\s*API\s*key/, words: 'Do you want to use this API key?' },
];

export const CLAUDE_MENU_OPTIONS: readonly MenuWording[] = [
  { re: /Yes,\s*and\s*don't\s*ask\s*again/, words: "Yes, and don't ask again" },
  { re: /No,\s*and\s*tell\s*Claude\s*what\s*to\s*do/, words: 'No, and tell Claude what to do differently' },
];

export const CONSENT_ACCEPT: MenuWording = { re: /Yes,\s*I\s*accept/, words: 'Yes, I accept' };
export const CONSENT_TRUST: MenuWording = { re: /Yes,\s*I\s*trust\s*this\s*folder/, words: 'Yes, I trust this folder' };
export const CONSENT_EXIT: MenuWording = { re: /No,\s*exit/, words: 'No, exit' };
export const CONFIRM_FOOTER_RE = /Enter\s*to\s*confirm\s*·\s*Esc\s*to\s*cancel/;

const srcOf = (ws: readonly MenuWording[]): string => ws.map((w) => w.re.source).join('|');
const CONSENT_GATE_SRC = `${srcOf([CONSENT_ACCEPT, CONSENT_TRUST])}|${CONFIRM_FOOTER_RE.source}`;

const GENERIC_PERMISSION_BASE_RE =
  /(?:Do you want to (?:proceed|allow|continue|make this edit|run|apply)|Allow this (?:command|edit|tool|action)|Approve (?:this|the) (?:command|edit|change|tool)|Proceed\?|\[y\/N\]|\(y\/n\)|Yes, and don't ask again|Always allow|Grant permission)/;
export const GENERIC_PERMISSION_RE =
  new RegExp(`(?:${GENERIC_PERMISSION_BASE_RE.source}|${CONSENT_GATE_SRC})`, 'i');

export const GENERIC_IDLE_RE = /(?:│\s*>\s*│|╰[─]+╯|^\s*[>❯›]\s*$|\n\s*[>❯›]\s+$)/m;

export const AGENT_CLIS: AgentCli[] = ([
  {
    id: 'claude', name: 'Claude', bin: 'claude', tag: 'Claude Code CLI',
    blurb: "Long runs, edits spread over many files",
    installHint: 'npm i -g @anthropic-ai/claude-code',
    installCmd: 'npm i -g @anthropic-ai/claude-code',
    updateCmd: 'update',
    permissionRe: new RegExp(`(?:${srcOf(CLAUDE_MENU_OPTIONS)}|${srcOf(CLAUDE_MENU_QUESTIONS)}|${CONSENT_GATE_SRC})`),
    idleRe: /│\s*>\s*│|╰[─]+╯/,
    autoMode: {
      cycleKeys: '\x1b[Z',
      onRe: /(?:auto\s*mode\s*on|accept\s*edits?\s*on|bypass(?:ing)?\s*permissions)/i,
      offRe: /(?:manual|normal)\s*mode\s*on/i,
      maxCycles: 4,
      label: 'auto mode',
    },
    promptStrategy: 'inline-arg', inlineTemplate: '{command} {prompt}',
    autoApproveFlag: '--dangerously-skip-permissions', manualApproveFlag: '--permission-mode manual', planModeFlag: '--permission-mode plan',
    acceptEditsFlag: '--permission-mode acceptEdits', autoModeFlag: '--permission-mode auto',
    spawnGraceMs: 20_000,
    resumeStrategy: 'native-id', resumeTemplate: '{command} --resume {id}', continueTemplate: '{command} --continue',
  },
  {
    id: 'codex', name: 'Codex', bin: 'codex', tag: 'OpenAI Codex CLI',
    blurb: "Tight, sandboxed changes and quick reviews",
    installHint: 'npm i -g @openai/codex',
    installCmd: 'npm i -g @openai/codex',
    updateCmd: 'update',
    permissionRe: /(?:Allow command\?|(?:Would you like|Do you want) to run (?:this|the following) command\?|Approve (?:this|the) (?:command|edit|change|tool)\?|Run this command\?|\[y\/N\]|Do you trust the contents)/i,
    promptStrategy: 'inline-arg', inlineTemplate: '{command} {prompt}',
    autoApproveFlag: '--dangerously-bypass-approvals-and-sandbox --dangerously-bypass-hook-trust', manualApproveFlag: '--ask-for-approval on-request --sandbox workspace-write', planModeFlag: '--sandbox read-only --ask-for-approval on-request',
    autoModeFlag: '--approve-for-me',
    spawnGraceMs: 15_000,
    resumeStrategy: 'native-id', resumeTemplate: '{command} resume {id}', continueTemplate: '{command} resume --last',
  },
  {
    id: 'opencode', name: 'OpenCode', bin: 'opencode', tag: 'OpenCode CLI',
    blurb: "Open models, whichever provider you point it at",
    installHint: 'npm i -g opencode-ai@latest',
    installCmd: 'npm i -g opencode-ai@latest',
    updateCmd: 'upgrade',
    permissionRe: /(?:Allow|Approve|Permission|Do you want to)\b.*(?:\?|\[y\/N\]|\(y\/n\))/i,
    promptStrategy: 'inline-arg', inlineTemplate: '{command} --prompt {prompt}',
    autoApproveEnv: { OPENCODE_PERMISSION: '{"*":"allow"}' }, manualApproveEnv: { OPENCODE_PERMISSION: '{"*":"ask"}' },
    acceptEditsEnv: { OPENCODE_PERMISSION: '{"*":"ask","edit":"allow"}' },
    planModeFlag: '--agent plan', planModeEnv: { OPENCODE_EXPERIMENTAL_PLAN_MODE: '1' },
    spawnGraceMs: 10_000,
    resumeStrategy: 'native-id', resumeTemplate: '{command} --session {id}', continueTemplate: '{command} --continue',
  },
  {
    id: 'kimi', name: 'Kimi', bin: 'kimi', tag: 'Moonshot Kimi CLI',
    blurb: "Very long context — whole-repo questions",
    installHint: 'iwr https://code.kimi.com/kimi-code/install.ps1 | iex',
    installCmd: 'iwr https://code.kimi.com/kimi-code/install.ps1 | iex',
    permissionRe: /(?:Allow|Approve|Confirm|Do you want to)\b.*(?:\?|\[y\/N\]|\(y\/n\))/i,
    promptStrategy: 'type-after-launch',
    autoApproveFlag: '--auto', autoModeFlag: '--yolo', planModeFlag: '--plan',
    spawnGraceMs: 15_000, inactivityIdleMs: 8_000,
    resumeStrategy: 'native-id', resumeTemplate: '{command} --session {id}', continueTemplate: '{command} --continue',
  },
  {
    id: 'grok-build', name: 'Grok Build', bin: 'grok', tag: 'xAI Grok CLI',
    blurb: "Quick answers and light edits, on xAI models",
    installHint: 'npm i -g @vibe-kit/grok-cli',
    installCmd: 'npm i -g @vibe-kit/grok-cli',
    promptStrategy: 'type-after-launch',
    spawnGraceMs: 20_000, inactivityIdleMs: 8_000,
    resumeStrategy: 'none',
  },
  {
    id: 'antigravity', name: 'Antigravity', bin: 'agy', tag: 'Antigravity CLI',
    blurb: "Plans first, then edits — good for a rewrite",
    installHint: 'Installs the latest official Antigravity CLI and configures PATH',
    installCmd: 'powershell.exe -NoProfile -Command "irm https://antigravity.google/cli/install.ps1 | iex"',
    installDocs: 'https://antigravity.google/docs/cli/install/',
    promptStrategy: 'inline-arg', inlineTemplate: '{command} -i {prompt}',
    autoApproveFlag: '--dangerously-skip-permissions', acceptEditsFlag: '--mode accept-edits', planModeFlag: '--mode plan',
    spawnGraceMs: 15_000,
    resumeStrategy: 'none',
  },
  {
    id: 'gemini', name: 'Gemini', bin: 'gemini', tag: 'Google Gemini CLI',
    blurb: "Large context and web lookups, on Google models", extra: true,
    installHint: 'npm i -g @google/gemini-cli',
    installCmd: 'npm i -g @google/gemini-cli',
    permissionRe: /(?:Allow execution|Do you want to proceed|Apply this change\?|\[y\/N\])/i,
    promptStrategy: 'inline-arg', inlineTemplate: '{command} -i {prompt}',
    autoApproveFlag: '--yolo', manualApproveFlag: '--approval-mode=default', planModeFlag: '--approval-mode=plan',
    acceptEditsFlag: '--approval-mode=auto_edit',
    spawnGraceMs: 15_000,
    resumeStrategy: 'none',
  },
  {
    id: 'aider', name: 'Aider', bin: 'aider', tag: 'Aider CLI',
    blurb: "Edits straight into git, a commit per change", extra: true,
    installHint: 'pip install aider-install && aider-install',
    installCmd: 'pip install aider-install && aider-install',
    permissionRe: /\?\s*\(Y\)es\/\(N\)o|\[Y\/n\]|Add .+ to the chat\?/i,
    promptStrategy: 'inline-arg', inlineTemplate: '{command} --message {prompt}',
    autoApproveFlag: '--yes-always',
    spawnGraceMs: 15_000,
    resumeStrategy: 'none',
  },
  {
    id: 'cline', name: 'Cline', bin: 'cline', tag: 'Cline CLI',
    blurb: "The Cline agent, driven from a terminal", extra: true,
    installHint: 'npm i -g cline',
    installCmd: 'npm i -g cline',
    autoApproveFlag: '--auto-approve true', manualApproveFlag: '--auto-approve false', planModeFlag: '--plan',
    promptStrategy: 'inline-arg', inlineTemplate: '{command} -i {prompt}',
    readyMarkers: ['What can I do for you?', 'Auto-approve'],
    spawnGraceMs: 15_000,
    resumeStrategy: 'none',
  },
  {
    id: 'qwen-coder', name: 'Qwen Coder', bin: 'qwen', tag: 'Qwen Coder CLI',
    blurb: "Qwen models, run locally or through a provider", extra: true,
    installHint: 'npm i -g @qwen-code/qwen-code',
    installCmd: 'npm i -g @qwen-code/qwen-code',
    promptStrategy: 'inline-arg', inlineTemplate: '{command} -i {prompt}',
    autoApproveFlag: '--yolo', manualApproveFlag: '--approval-mode=default', planModeFlag: '--approval-mode=plan',
    acceptEditsFlag: '--approval-mode=auto-edit',
    spawnGraceMs: 15_000,
    resumeStrategy: 'none',
  },
  {
    id: 'cursor', name: 'Cursor', bin: 'cursor-agent', tag: 'Cursor Agent CLI',
    blurb: "Cursor's agent, without the editor around it", extra: true,
    installHint: 'Install Cursor and enable the CLI agent',
    installDocs: 'https://cursor.com/docs/cli',
    promptStrategy: 'inline-arg', inlineTemplate: '{command} chat {prompt}',
    autoApproveFlag: '--yolo',
    spawnGraceMs: 15_000,
    resumeStrategy: 'native-id', resumeTemplate: '{command} --resume {id}',
  },
  {
    id: 'droid', name: 'Droid', bin: 'droid', tag: 'Factory Droid CLI',
    blurb: "Takes one task end to end, then reports back", extra: true,
    installHint: 'curl -fsSL https://app.factory.ai/cli | sh',
    installDocs: 'https://docs.factory.ai/cli',
    promptStrategy: 'inline-arg', inlineTemplate: '{command} exec {prompt}',
    autoApproveFlag: '--skip-permissions-unsafe',
    spawnGraceMs: 15_000,
    resumeStrategy: 'none',
  },
  {
    id: 'copilot', name: 'Copilot', bin: 'copilot', tag: 'GitHub Copilot CLI',
    blurb: "Reads the repo, its issues and its pull requests", extra: true,
    installHint: 'npm i -g @github/copilot',
    installCmd: 'npm i -g @github/copilot',
    promptStrategy: 'inline-arg', inlineTemplate: '{command} -p {prompt}',
    autoApproveFlag: '--allow-all',
    spawnGraceMs: 15_000,
    resumeStrategy: 'native-id', resumeTemplate: '{command} --resume {id}', continueTemplate: '{command} --continue',
  },
] satisfies AgentCli[]).map((agent): AgentCli => ({ ...agent, ...(resourceAdapters as Record<string, Pick<AgentCli, "resourceConfigFiles" | "resourceConfigJsonPointers">>)[agent.id] }));

export function permissionPatternFor(id: string | undefined | null): RegExp {
  return getAgentCli(id ?? undefined)?.permissionRe ?? GENERIC_PERMISSION_RE;
}

export function idlePatternFor(id: string | undefined | null): RegExp {
  return getAgentCli(id ?? undefined)?.idleRe ?? GENERIC_IDLE_RE;
}

export function looksBusy(id: string | undefined | null, recent: string): boolean {
  const re = getAgentCli(id ?? undefined)?.busyRe;
  return !!re && re.test(recent);
}

export function screenSaysWorking(screen: string): boolean {
  const recent = screen.replace(/\s+$/, '').split(/\r?\n/).slice(-14).join('\n').slice(-1800);
  return /esc\s*(?:to\s*)?interrupt/i.test(recent) || /(?:^|\s)\p{L}{3,}(?:…|\.\.\.)\s*\(/mu.test(recent);
}

export function stripAnsi(text: string): string {
  return text
    .replace(/\u001b\][\s\S]*?(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]/g, '')
    .replace(/\u001b[@-Z\\-_]/g, '')
    .replace(/\r(?!\n)/g, '\n');
}

export const AGENT_CLI_BY_ID: Record<string, AgentCli> = Object.fromEntries(
  AGENT_CLIS.map((a) => [a.id, a])
);

export const AGENT_BIN: Record<string, string> = {
  ...Object.fromEntries(AGENT_CLIS.map((a) => [a.id, a.bin])),
  grok: 'grok',
};

export const AGENT_CMD: Record<string, string> = Object.fromEntries(
  AGENT_CLIS.map((a) => [a.id, a.bin]),
);

export function getAgentCli(id: string | undefined | null): AgentCli | undefined {
  return id ? AGENT_CLI_BY_ID[id] : undefined;
}

let nameOverrides: Record<string, string> = {};

export function setAgentCliNameOverrides(overrides: Record<string, string>): void {
  nameOverrides = { ...overrides };
}

export function agentCliName(id: string | undefined | null): string | undefined {
  if (!id) return undefined;
  const custom = nameOverrides[id];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  return AGENT_CLI_BY_ID[id]?.name;
}

export function agentDisplayName(id: string | undefined | null): string {
  return agentCliName(id) ?? 'Agent';
}

export function agentSessionTitle(id: string | undefined | null): string {
  const name = agentCliName(id);
  return name ? `${name} Agent` : 'AI Agent';
}
