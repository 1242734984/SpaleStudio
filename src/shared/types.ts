import type { ExternalAgentTarget, ExternalAgentMessage } from './external-agent-types';
import type { SwarmPermissionSnapshot, SwarmPermissionResult } from './swarm-permission-types';
import type { AgentSecretAnswer, AgentSecretResult, AgentSecretSnapshot } from './agent-secret-types';
import type { AgentHistoryResult, ProviderHistoryResult } from './agent-history-types';
import type { ResourceProviderContextInput } from './resource-types';
import type { ResourceSettings, ResourceSnapshot, ResourceRequest, ResourceAdmission, ResourceDescriptor, TerminalArchivePosition, TerminalArchiveStatus, TerminalArchiveCheckpoint, TerminalArchivePage } from './resource-types';
import type { ReadDirectoryOptions } from './explorer-ignore';
import type { ChatOp, ChatEvent, ChatModelChoice, ChatProviderCapabilities } from './chat-types';

export type NotificationRoute = { kind: string; id: string };

export type WorkflowRole = 'coordinator' | 'builder' | 'scout' | 'reviewer' | 'verifier' | 'custom';
export type WorkflowTaskStatus = 'open' | 'assigned' | 'planning' | 'building' | 'review' | 'done' | 'blocked' | 'cancelled';
export interface WorkflowChangePlanV1 {
  readonly schema: 1;
  readonly workspaceId: string;
  readonly scopeId: string;
  readonly rosterRevision: string;
  readonly taskRevision: string;
  readonly roles: readonly Readonly<{ agentId: string; expectedRole: WorkflowRole; newRole: WorkflowRole }>[];
  readonly taskOwners: readonly Readonly<{ taskId: string; expectedOwnerAgentId: string | null; newOwnerAgentId: string | null }>[];
  readonly coordinator: Readonly<{ expectedAgentId: string | null; newAgentId: string | null }>;
}
export interface TrustedWorkflowContext {
  schema: 1;
  workspaceId: string;
  scopeId: string;
  swarmCreatedAt: number;
  rosterRevision: string;
  taskRevision: string;
  coordinatorAgentId: string | null;
  agents: Array<{ id: string; workspaceId: string; createdAt: number; label: string; role: WorkflowRole; sessionId: string | null }>;
  tasks: Array<{ id: string; workspaceId: string; createdAt: number; ownerAgentId: string | null;
    reviewerAgentId: string | null; reviewState: string | null; status: WorkflowTaskStatus; goalId: string;
    dependsOn: string[]; updatedAt: number; authorAgentIds: string[]; authorHistoryComplete: boolean }>;
  removedTaskIds: string[];
}
export type WorkflowActor = { kind: 'operator' } | {
  kind: 'agent'; agentId: string; sessionId: string; archiveId: string;
  generation: string;
};
export type WorkflowRequestState = 'pending' | 'authorized' | 'denied' | 'revoked' | 'expired' | 'applying';
export type WorkflowCommitResult =
  | { ok: true; state: 'applied' | 'applied_sync_pending'; requestId: string; commitId: string;
      rosterRevision: string; taskRevision: string; code?: string }
  | { ok: false; state: 'unavailable' | 'stale' | 'failed'; requestId: string; code: string };
export type WorkflowResult = WorkflowCommitResult | {
  ok: false; state: WorkflowRequestState; requestId: string; code: string;
};
export interface WorkflowRequest {
  schema: 1;
  requestId: string;
  plan: WorkflowChangePlanV1;
  actor: WorkflowActor;
  state: WorkflowRequestState | 'applied' | 'applied_sync_pending' | 'failed';
  createdAt: number;
  expiresAt: number;
  code?: string;
}
export interface NativeWorkflowClaim {
  schema: 1;
  claimId: string;
  requestId: string;
  plan: WorkflowChangePlanV1;
  actor: WorkflowActor;
}
export interface WorkflowCapabilities { schema: 1; roles: boolean; taskOwnerBundles: boolean }
export interface WorkflowPublication {
  schema: 1;
  publicationId: string;
  workspaceId: string;
  scopeId: string;
  swarmCreatedAt: number;
  rosterRevision: string;
  taskRevision: string;
}
export interface WorkflowBinding {
  workspaceId: string; scopeId: string; swarmCreatedAt: number; rootPath: string; projectId: string | null;
}
export interface WorkflowReceipt {
  schema: 1; requestId: string; commitId: string; binding: WorkflowBinding;
  request: WorkflowRequest; before: TrustedWorkflowContext; after: TrustedWorkflowContext; committedAt: number;
  record: {
    workspaceId: string; createdAt: number; rootPath: string; projectId: string | null; workflowRevision: string;
    agents: Array<{ id: string; createdAt: number; role: WorkflowRole }>;
    tasks: Array<{ id: string; createdAt: number; ownerAgentLabel: string; status: 'assigned'; updatedAt: number;
      updatedBy: string; authorAgentIds: string[]; authorHistoryComplete: boolean;
      fieldVersions: Record<string, { timestamp: number; eventId: string }> }>;
  };
}
export interface WorkflowAuthorityBridge {
  swarmWorkflowCommit?: (claim: NativeWorkflowClaim) => Promise<WorkflowReceipt>;
  swarmWorkflowReceipt?: (requestId: string) => Promise<WorkflowReceipt | null>;
  swarmWorkflowReceipts?: (binding: WorkflowBinding) => Promise<WorkflowReceipt[]>;
  swarmWorkflowProject?: (requestId: string) => Promise<WorkflowCommitResult>;
  onSwarmWorkflowChanged?: (callback: (event: { schema: 1 }) => void) => () => void;
  swarmWorkflowCapabilities?: () => Promise<WorkflowCapabilities>;
  swarmWorkflowPublish?: (input: { context: TrustedWorkflowContext; rootPath: string; projectId: string | null }) => Promise<WorkflowPublication>;
  swarmWorkflowWithdraw?: (publication: WorkflowPublication) => Promise<{ schema: 1; ok: boolean }>;
  swarmWorkflowList?: (workspaceId: string, scopeId: string) => Promise<{ schema: 1; requests: WorkflowRequest[] }>;
  swarmWorkflowRead?: (requestId: string) => Promise<WorkflowRequest>;
  swarmWorkflowApprove?: (plan: WorkflowChangePlanV1, requestId?: string) => Promise<WorkflowRequest>;
  swarmWorkflowDecide?: (requestId: string, decision: 'deny' | 'revoke') => Promise<WorkflowRequest>;
  swarmWorkflowClaim?: (requestId: string, plan: WorkflowChangePlanV1) => Promise<NativeWorkflowClaim>;
}

import type {
  ProviderSettings,
  TraySettings,
  ShortcutMap,
  SpaleNotificationPrefs,
  OverlaySettings,
} from './spale-settings-types';
import type { SecureKeyName, SecureKeyStatus } from './secure-keys';
import type { SetupEnvironment, SetupProgress, SetupOutcome } from './setup-plan';
import type {
  ExtensionsSettings,
  ExtensionsSnapshot,
  ExtensionMutationResult,
  InstalledExtensionRecord,
} from './extension-types';



export type SessionType = 'terminal' | 'agent';

export interface SshHostDevice { name: string; dns: string; ips: string[]; os: string; online: boolean }
export interface SshCardNetwork {
  installed: boolean; running?: boolean; alias?: string; address?: string; network?: string;
  name?: string; peers?: SshHostDevice[];
}
/** Whether Claude Code here takes what the person writes from spx on their phone as their own request. */
export interface PhoneTrustStatus { claude: boolean; on: boolean; keptOff: boolean }
/** SpaleStudio in a browser: `link` holds the key in its fragment and is set only while the listener runs. */
export interface WebLinkStatus { on: boolean; running: boolean; port: number | null; link: string | null; pages: number; error: string | null }
export interface SshHostStatus {
  server: { installed: boolean; running: boolean; automatic: boolean };
  rules: Array<{ name: string; remote: string; wide?: boolean }>;
  config: { readable: boolean; passwords: boolean; match: string[]; allow?: string[] };
  tailscale: { installed: boolean; running?: boolean; self?: SshHostDevice; peers?: SshHostDevice[] };
  oray?: SshCardNetwork;
  starvpn?: SshCardNetwork;
  account: { name: string; profile: string; admin: boolean };
  signIns?: { readable: boolean; since?: string; from?: SshSignIn[] };
  sunshine?: SunshineStatus;
}
export interface SshSignIn {
  address: string; user: string; accepted: number; refused: number;
  lastAccepted?: string; lastRefused?: string; unlisted?: boolean;
}
export interface SshHostResult { ok: boolean; message: string; log: string[] }
export interface SunshineStatus {
  installed: boolean; state?: 'new' | 'ready' | 'own' | 'stopped'; port?: number; pageHereOnly?: boolean; waiting?: Array<string | number>;
  rules?: Array<{ name: string; remote: string; wide?: boolean }>; othersBlocked?: boolean;
}
export interface MoonlightPaired { paired: boolean; apps: string[]; desktop?: string | null }

export interface SshReach { id: string; host: string; user: string; port: number; keyFile: string }

export interface SshKeyMade {
  created: boolean;
  folder: string;
  privateKeyFile: string;
  publicKeyFile: string;
  publicKey: string;
  fingerprint: string;
  picture: string;
  report: string;
  name?: string;
  found: boolean;
}

/** A terminal of a SpaleSpace on another computer: the agent in it, when there is one, and what it is doing. */
export interface OtherShell { id: string; name: string; cli: string | null; state: string | null }
/** A SpaleSpace open on another computer of this person; `terminals` are the ids of its terminals there, `shells` what is known of each. */
export interface OtherSpace { id: string; name: string; terminals: string[]; shells?: OtherShell[]; /** The Swarm it is, when it is one. */ swarm?: string | null }
/** A chat on another computer of this person. */
export interface OtherChat { id: string; title: string; provider: string | null; status: string | null; updatedAt: number | null }
/**
 * Another computer of this person. `on`: it answered, and `spaces` and `chats` are what is there. Else why nothing is
 * known: `off` or out of reach, `quiet` (its SpaleStudio is closed), `old` (too old to say), `none` (no SpaleStudio
 * there), `refused` (the sign-in). `known`: it is not saved here, only reached by an ssh before, this way.
 */
export interface OtherComputer {
  id: string; name: string; state: 'on' | 'off' | 'quiet' | 'old' | 'none' | 'refused'; spaces: OtherSpace[];
  chats?: OtherChat[]; version?: string; known?: { host: string; port: number; user: string };
}

export interface TerminalRemote {
  kind: 'ssh';
  processId: string;
  host?: string | null;
  user?: string | null;
  port?: number | null;
  address?: string | null;
  /** The agent the command given to this ssh starts on the other computer (`ssh lab-pc -t codex -p work`), and what that command named for it. */
  agent?: string | null;
  launch?: AgentLaunch;
}

export interface TerminalRuntimeSnapshot {
  id: string;
  archiveId?: string;
  state: 'agent' | 'shell' | 'unknown' | 'ended';
  cliId?: string;
  processId?: string;
  remote?: TerminalRemote | null;
  /** What the agent running in it was started with on its command line; only while one runs there. */
  launch?: AgentLaunch;
  turn?: { state: AgentTurnState; at: number; conversation: string };
}

export type AgentTurnState = 'working' | 'waiting' | 'idle';

/**
 * What an agent's command line named for its run, of the things a chat face shows: the Codex profile it was
 * started on (`codex -p work`), and a model or effort given to it there. `elsewhere`: it was started where its
 * saved settings are not (through `sudo`, or with `HOME` or `CODEX_HOME` set for it). `started`: when the process
 * of an agent on this computer started, in milliseconds since 1970 by this computer's clock.
 */
export interface AgentLaunch { profile?: string; model?: string; effort?: string; elsewhere?: boolean; started?: number }

/**
 * An ssh a person typed by hand in a terminal, to a computer that is not saved in the app: the address, user and
 * port it was started for, its key, jump host and config file when it named them, the folder its prompt showed and
 * the agent running there. A terminal keeps it so it can come back into that ssh after a restart.
 */
export interface SshTypedReach {
  host: string;
  user?: string;
  port?: number;
  keyFile?: string;
  jump?: string;
  configFile?: string;
  folder?: string;
  cli?: string;
  /** The conversation that agent holds there, by the CLI's own id, when it could be told. */
  conversation?: string;
}

/** What a tile on a saved computer holds there: its agent, the folder it works in, and its conversation's id. */
export interface SshTilePlace {
  computer: string;
  cli?: string;
  folder?: string;
  conversation?: string;
}

/** A Claude Code session a computer has running, as it keeps it itself. */
/** One browser the Claude extension can show: what it is, where it is, and the page in front in it. */
export interface BrowserPlace {
  device: string;
  browser: string;
  /** Only where the same browser is there more than once. */
  profile: string | null;
  computer: string;
  here: boolean;
  tab: string | null;
}
export interface BrowserPlaces {
  browsers: BrowserPlace[];
  /** Computers that are on but did not say which browsers they have: an older SpaleStudio there, or no answer. */
  silent: Array<{ computer: string; why: 'old' | 'quiet' }>;
}

export interface SshConversationRun {
  pid: number;
  conversation: string;
  cwd: string;
  started: number;
}

export interface TerminalSession {
  launchState?: 'starting' | 'queued' | 'failed';
  runtimeState?: TerminalRuntimeSnapshot['state'];
  runtimeProcessId?: string;
  runtimeNamedProcessId?: string;
  historyBindingValid?: boolean;
  runtimePreviousName?: string;
  workspaceId?: string;
  chatOwned?: boolean;
  guiMode?: boolean;
  chatDeck?: number;
  ssh?: SshTilePlace;
  /** The ssh the person typed by hand in this terminal, to a computer that is not saved: how it got there. */
  sshTyped?: SshTypedReach;
  resourceProvider?: string;
  resumeCliId?: string;
  restoringConversation?: boolean;
  historyKey?: string;
  historyArchiveIds?: string[];
  archiveId?: string;
  id: string;
  type: SessionType;
  name: string;
  cwd: string;
  shell: string;
  pid?: number;
  createdAt: number;
  isActive: boolean;
  agentId?: number;
  agentAvatar?: string;
  cliId?: string;
  conversationId?: number;
  autoAccept?: boolean;
  permission?: 'edits' | 'auto';
  /** The mode was read from the agent's screen: neither `autoAccept` nor `permission` is then manual, not unknown. */
  modeRead?: boolean;
  background?: boolean;
  workspaceParked?: boolean;
}

export interface AgentSpeed {
  tokensPerSec: number;
  last: number;
  samples: number;
  exact: boolean;
  models: Array<{ model: string; tokensPerSec: number; samples: number }>;
}

export interface CliAccount { id: string; cli: 'claude' | 'codex'; name: string; kind: 'login' | 'apiKey' }
export interface UsageWindow { id: string; kind: 'session' | 'weekly' | 'monthly'; label: string; usedPercent: number; windowMinutes?: number; resetsAt?: number }
export interface UsageLimits { status: 'ok' | 'none' | 'apiKey' | 'signedOut' | 'failed'; plan?: string | null; windows: UsageWindow[]; message?: string; checkedAt: number }
export interface CliAccountsAnswer { ok: boolean; error?: string; accounts: CliAccount[]; active?: { claude?: string; codex?: string }; scopes?: Record<string, string>; ownNames?: { claude?: string; codex?: string } | null }

export interface BusAgent {
  id: string;
  name: string;
  cliId?: string;
  cwd: string;
}

export interface BusMessage {
  id: number;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  text: string;
  at: number;
}

export interface PendingCrash {
  diagnosticId?: string;
  details?: import('./diagnostic-details').DiagnosticDetails;
  crashed: boolean;
  startedAt: string | null;
  lines?: string[];
  dumps: number;
}

export interface GameModeState {
  active: boolean;
  title: string | null;
  held: number;
  enabled: boolean;
  watchlist: string[];
  exes: string[];
}

export interface OpenWindow {
  title: string;
  name: string;
  exe?: string;
  icon?: string;
}

export interface TerminalContinuation {
  historyBindingValid?: boolean;
  resumeStatus?: 'verified' | 'unpersisted' | 'missing' | 'ambiguous' | 'unsupported';
  conversationEvidence?: 'recorded' | 'none' | 'unknown';
  historyKey: string;
  archiveIds: string[];
  latestArchiveId: string | null;
  provider?: string;
  nativeSessionId?: string;
  cwd?: string;
  title?: string;
}

export interface TerminalCreateOptions {
  reviewedSwarm?: {root:string;workspaceId:string;scopeId:string;helpersRevision:string};
  wslLaunch?: Record<string, unknown>;
  teleportLaunch?: {id:string};
  resumeNativeSessionId?: string;
  resumeContentRevision?: string;
  historyKey?: string;
  historyArchiveId?: string;
  requireExistingCwd?: boolean;
  resourceTicket?: string;
  resourceProvider?: string;
  resourceProfile?: ResourceProviderContextInput;
  resourceOwner?: string;
  name?: string;
  cwd: string;
  shell?: string;
  shellArgs?: string[];
  launch?: { file: string; args: string[] };
  env?: Record<string, string>;
  extraPath?: string[];
  internalLaunchWitness?: { grant: unknown; args: string[] };
  logInput?: boolean;
  agentLabel?: string;
  cliId?: string;
  autoConfirmTrust?: boolean;
  background?: boolean;
  oneShot?: boolean;
}

export type CliResolution = { file: string; args: string[]; resolvedFrom: string; managedUpdates?: boolean; version?: string; warning?: string; updated?: boolean; source?: string };
export type CliResolutionError = { error: string; agent?: string; errorCode?: string; installed?: boolean };
export type CliResolveResult = CliResolution | CliResolutionError;
/** What is known of a newer SpaleStudio (`src-tauri/src/app_update.rs`). What follows `error` is there only with a release. */
export interface AppUpdateState {
  installed: string;
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready';
  /** False in a copy the installer did not put in place. */
  canInstall: boolean;
  page: string;
  checkedAt: number | null;
  error: string | null;
  version?: string;
  published?: string;
  notes?: string[];
  size?: number;
  received?: number;
}

export interface CliPreparationProgress {
  agent: string;
  state: 'idle' | 'checking' | 'updating' | 'ready' | 'failed';
  phase: 'checking' | 'waiting' | 'downloading' | 'installing' | 'verifying' | 'ready' | 'failed';
  progress: number | null;
  progressKind: 'bytes' | 'steps' | null;
  /** Of the download: what has arrived, and its whole size when the server told it. */
  downloadedBytes?: number;
  totalBytes?: number | null;
  version?: string;
  message?: string;
  errorCode?: string;
  installed: boolean;
  updatedAt: number;
}

export interface CliOptionCapability {
  flag: string;
  separator: string;
  choices: string[];
  suggestions: string[];
  help: string;
  source: 'help' | 'enumerated' | 'config' | 'binary';
  configKey?: string | null;
  via?: 'flag' | 'env-config';
  perModel?: Record<string, string[]> | null;
}

/** A slash command found on this computer: reported by the CLI itself, or read from its command and skill folders. */
export interface FoundSlashCommand { name: string; detail: string; hint: string; source: 'cli' | 'project' | 'user' | 'skill' }
export interface CliSlashCommandsAnswer { cli: string; cwd: string; commands: FoundSlashCommand[]; pending: boolean }
/** What a CLI uses when nothing was chosen for it: the model and the effort saved in its own settings. `efforts` is the effort saved for one model, by that model's id. */
/**
 * `model` is what a new conversation of the CLI starts on. `picked` is the model last picked in the CLI's own
 * list, where the CLI keeps that apart (OpenCode): a conversation just switched there is on that one.
 */
export interface CliDefaults { cli: string; cwd: string; model: string | null; picked?: string | null; effort: string | null; efforts: Record<string, string> }

export interface AgentCliCapabilities {
  serviceTiers?: Record<string, Array<{ id: string; name: string }>>;
  permissionModes?: string[];
  cli: string;
  installed: boolean;
  pending?: boolean;
  partial?: boolean;
  path?: string;
  version?: string | null;
  checkedAt?: number;
  readMs?: number;
  model?: CliOptionCapability | null;
  effort?: CliOptionCapability | null;
  chat?: { modelsSource: ChatProviderCapabilities['modelsSource']; models: ChatModelChoice[] } | null;
}


export type DetectedShellKind = 'powershell' | 'pwsh' | 'cmd' | 'wsl' | 'bash' | 'git-bash';
export interface DetectedShell {
  id: string;
  name: string;
  path: string;
  kind: DetectedShellKind;
  isDefault: boolean;
  distro?: string | null;
}

export interface TerminalThemeColors {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  selectionForeground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}


export type SplitDirection = 'horizontal' | 'vertical';

export interface PanelNode {
  id: string;
  type: 'terminal' | 'split';
  terminalId?: string;
  direction?: SplitDirection;
  children?: PanelNode[];
  ratio?: number;
}



export type ThemeMode =
  | 'graphite' | 'dark' | 'pink' | 'light'
  | 'void' | 'neon-rain' | 'nocturne' | 'driftwood' | 'kiln' | 'glacier' | 'acid' | 'velvet' | 'rosewood'
  | 'chalk';

export const DEFAULT_THEME: ThemeMode = 'dark';

export interface ThemeInfo {
  id: ThemeMode;
  label: string;
  tagline: string;
  was?: string;
  kind: 'dark' | 'light';
  preview: [string, string, string];
}

export const THEMES: ThemeInfo[] = [
  { id: 'dark', label: 'Founder Mode', tagline: 'Warm ink and brass — the house look.', was: 'Foundry', kind: 'dark', preview: ['#130e08', '#28231c', '#d4af56'] },
  { id: 'pink', label: 'Soft Launch', tagline: 'The house look, tinted rose.', was: 'Rosé', kind: 'dark', preview: ['#150c10', '#2a2025', '#ef7a9b'] },
  { id: 'graphite', label: 'Locked In', tagline: 'Blue-black with one steel accent.', was: 'Follow system', kind: 'dark', preview: ['#0b0f16', '#1f242c', '#8ba7d0'] },
  { id: 'light', label: 'Morning Build', tagline: 'Warm paper, brass accent.', was: 'Daybreak', kind: 'light', preview: ['#fbf9f5', '#ebe7de', '#8a6d1c'] },
  { id: 'void', label: 'Monk Mode', tagline: 'Plain black, gentle text, zero distraction.', was: 'Void', kind: 'dark', preview: ['#0c0c0c', '#202020', '#c8c8c8'] },
  { id: 'neon-rain', label: 'Neon Grind', tagline: 'Late-night city glass.', was: 'Neon Rain', kind: 'dark', preview: ['#0b0f19', '#1f232f', '#6fd2e2'] },
  { id: 'nocturne', label: 'Vampire Hours', tagline: 'Purple dusk, high contrast.', was: 'Nocturne', kind: 'dark', preview: ['#110d17', '#26212d', '#df86c4'] },
  { id: 'driftwood', label: '3AM Deploy', tagline: 'Sea-worn teal, easy on tired eyes.', was: 'Driftwood', kind: 'dark', preview: ['#061113', '#192628', '#df9062'] },
  { id: 'kiln', label: 'Hotfix', tagline: 'Fired clay and ember orange.', was: 'Kiln', kind: 'dark', preview: ['#150d09', '#2b211d', '#e67947'] },
  { id: 'glacier', label: 'Cold Brew', tagline: 'Cold blue, very quiet.', was: 'Glacier', kind: 'dark', preview: ['#091015', '#1c252a', '#8eb9cc'] },
  { id: 'acid', label: 'All Green', tagline: 'Green on deep moss. Loud on purpose.', was: 'Acid', kind: 'dark', preview: ['#0d1009', '#21251d', '#a1cd56'] },
  { id: 'velvet', label: 'Lofi', tagline: 'Soft mauve, low glare.', was: 'Velvet', kind: 'dark', preview: ['#0f0e17', '#23222d', '#bd9fdf'] },
  { id: 'rosewood', label: 'Afterglow', tagline: 'The rose accent on warm ink.', was: 'Rosewood', kind: 'dark', preview: ['#150c0d', '#2b2022', '#d68592'] },
  { id: 'chalk', label: 'Whiteboard', tagline: 'Clean white, sharp contrast.', was: 'Chalk', kind: 'light', preview: ['#f5f5f5', '#d6d6d6', '#155b59'] },
];

export type CursorStyle = 'block' | 'underline' | 'bar';

export interface TerminalSettings {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  scrollback: number;
  defaultShell: string;
  defaultCwd: string;
  terminalTheme: string;
}

export interface ShortcutBinding {
  id: string;
  label: string;
  keys: string;
  category: string;
}


export type RenderWhitespace = 'none' | 'boundary' | 'all';

export interface EditorSettings {
  fontFamily: string;
  fontSize: number;
  tabSize: number;
  theme: 'auto' | 'oneDark' | 'zenithLight';
  wordWrap: boolean;
  lineNumbers: boolean;
  bracketMatching: boolean;
  autoCloseBrackets: boolean;
  folding: boolean;
  highlightActiveLine: boolean;
  indentGuides: boolean;
  renderWhitespace: RenderWhitespace;
  smoothScrolling: boolean;
  rainbowBrackets: boolean;
  alreadyOpenAction?: 'ask' | 'switch' | 'window';
}



export interface CodeAssistSettings {
  aiSuggestions: boolean;
  inlineSuggestions: boolean;
  autocomplete: boolean;
  automatic: boolean;
  mode: 'conservative' | 'balanced' | 'aggressive';
  assistFontSize?: number;
}

export interface AgentLogSettings {
  includeAssist?: boolean;
  enabled: boolean;
}

export interface PerformanceSettings extends Partial<ResourceSettings> {
  lowCpu: boolean;
}

export interface GameModeSettings {
  enabled: boolean;
  watchlist?: string[];
  exes?: string[];
}

export interface TerminalStopReport { ok: true; recorded: number; survivors: number; escaped: number; remaining: number; waitedMs: number }
export type DiagnosticCode = 'history-restore-failed' | 'session-unavailable' | 'cli-unavailable' | 'history-replay-failed' | 'app-crash' | 'app-error';

export interface ChatSettings {
  folder: string;
}

export interface CustomApiModel {
  id: string;
  label?: string;
  context?: number;
  maxOutput?: number;
}

export interface CustomApi {
  id: string;
  name: string;
  protocol: 'openai-chat';
  baseUrl: string;
  models: CustomApiModel[];
}

export type CustomApiOp = 'models' | 'test' | 'keyStatus' | 'setKey' | 'deleteKey';

export interface AppSettings {
  theme: ThemeMode;
  customApis?: CustomApi[];
  language?: string;
  browserTarget?: 'app' | 'system';
  /** Claude Code's browser extension goes to the browser on this computer, not to one on another of the person's. On unless turned off. */
  agentsOwnBrowser?: boolean;
  /** SpaleStudio looks for a newer version of itself after the start and every few hours. On unless turned off. */
  checkForUpdates?: boolean;
  sidebarRevealMode?: 'hover' | 'manual';
  /** Sidebar notices the person closed: kept here as well as in the webview's storage, so a closed notice stays
   *  closed after an update or a run that was ended before the webview wrote its storage to disk. */
  dismissedNotices?: string[];
  terminal: TerminalSettings;
  notifications: NotificationSettings;
  shortcuts: ShortcutBinding[];
  startupBehavior: StartupBehavior;
  autosaveEnabled: boolean;
  autosaveIntervalMs: number;
  recentPaths: string[];
  savedPaths: string[];
  networkMode: NetworkMode;
  editor: EditorSettings;
  codeAssist?: CodeAssistSettings;
  runTargets?: LaunchConfig[];
  agentLog?: AgentLogSettings;
  gameMode?: GameModeSettings;
  performance?: PerformanceSettings;
  chat?: ChatSettings;

  providers?: ProviderSettings;
  tray?: TraySettings;
  shortcutMap?: ShortcutMap;
  notifPrefs?: SpaleNotificationPrefs;
  overlay?: OverlaySettings;

  extensions?: ExtensionsSettings;
}


export type HistorySource = 'terminal' | 'agent';

export interface HistoryEntry {
  id: number;
  command: string;
  cwd: string;
  timestamp: number;
  terminalId: string;
  pinned: boolean;
  source: HistorySource;
}



export interface SkillFileRecord {
  slug: string;
  path: string;
  content: string;
  modifiedAt: number;
}

export interface SkillFileWriteResult {
  success: boolean;
  path?: string;
  error?: string;
}

export interface Snippet {
  id: number;
  name: string;
  command: string;
  tags: string[];
  folder: string;
  createdAt: number;
}


export interface CommandCheckResult {
  safe: boolean;
  reason?: string;
  severity: 'safe' | 'warning' | 'danger';
}


export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface Toast {
  id: string;
  type: ToastType;
  message: string;
  duration?: number;
  agent?: { from: string; to: string; text: string };
}


export const SPV_FORMAT_VERSION = 1;
export const SPV_MAGIC = 'SPALESTUDIO_SPV';

export type StartupBehavior = 'restore-session' | 'empty';

export interface SpvTerminalConfig {
  name: string;
  cwd: string;
  shell?: string;
  type?: SessionType;
  agentId?: number;
  agentAvatar?: string;
  cliId?: string;
  conversationId?: number;
  autoAccept?: boolean;
  permission?: 'edits' | 'auto';
  /** The mode was read from the agent's screen: neither `autoAccept` nor `permission` is then manual, not unknown. */
  modeRead?: boolean;
  guiMode?: boolean;
  chatDeck?: number;
  ssh?: SshTilePlace;
  sshTyped?: SshTypedReach;
  historyKey?: string;
  archiveId?: string;
  scrollback?: string;
}

export interface SpvLayoutNode {
  type: 'terminal' | 'split';
  terminalIndex?: number;
  direction?: SplitDirection;
  children?: SpvLayoutNode[];
  ratio?: number;
}

export interface SpvProjectData {
  magic: string;
  formatVersion: number;
  appVersion: string;

  metadata: {
    id: string;
    name: string;
    description: string;
    createdAt: string;
    updatedAt: string;
  };

  workspaceName?: string;

  layout: SpvLayoutNode | null;
  terminals: SpvTerminalConfig[];
  activeTerminalIndex: number;

  sidebarCollapsed: boolean;
  activeView: string;
  theme?: ThemeMode;

  drafts: Record<string, string>;
  snippets: Array<{ name: string; command: string; tags: string[]; folder: string }>;

  settingsOverrides?: Partial<TerminalSettings>;

  dockLayout?: unknown;
  terminalSessionIds?: string[];
  openFilePaths?: string[];
  activeFilePath?: string | null;
  explorerRootPath?: string | null;
  explorerExpandedPaths?: string[];
  explorerShowHidden?: boolean;
  openRows?: { entries: unknown[]; activeKey: string | null };
  currentWorkspaceId?: string | null;
  workspaceStates?: Record<string, WorkspaceData>;
  mediaState?: unknown;
  floatingPanels?: Array<{ panelId: string; component: string; config?: any; alwaysOnTop: boolean }>;
  workspaceCapturedAt?: string;
}

export interface RecentProject {
  name: string;
  filePath: string;
  lastOpened: string;
  pinned: boolean;
  exists?: boolean;
}

export interface ProjectState {
  currentProject: SpvProjectData | null;
  currentFilePath: string | null;
  isDirty: boolean;
  lastSaved: string | null;
  recentProjects: RecentProject[];
}


export interface Agent {
  id: number;
  userId: number;
  projectId: string | null;
  name: string;
  description: string;
  systemPrompt: string;
  avatar: string;
  pinned: boolean;
  lastCwd: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentConversation {
  id: number;
  agentId: number;
  projectId: string | null;
  userId: number;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMessage {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
}

export interface AgentMemory {
  id: number;
  agentId: number;
  projectId: string | null;
  userId: number;
  memoryType: 'fact' | 'preference' | 'context' | 'note';
  key: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAgentInput {
  name: string;
  description?: string;
  systemPrompt?: string;
  avatar?: string;
  projectId?: string | null;
}

export interface CreateConversationInput {
  agentId: number;
  title?: string;
  projectId?: string | null;
}

export interface CreateMemoryInput {
  agentId: number;
  memoryType: 'fact' | 'preference' | 'context' | 'note';
  key: string;
  content: string;
  projectId?: string | null;
}


export interface ToolchainInfo {
  id: string;
  name: string;
  command: string;
  installed: boolean;
  version: string | null;
  path: string | null;
}

export interface LaunchConfig {
  id: string;
  name: string;
  type: 'run' | 'build' | 'debug' | 'custom';
  language?: string;
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  preBuildCommand?: string;
  filePath?: string;
}

export interface QuickPlace {
  id: string;
  label: string;
  path: string;
  kind: 'home' | 'desktop' | 'documents' | 'downloads' | 'drive';
}

export interface ResolvedCommand {
  command: string;
  language: string;
  cwd: string;
}

export type TaskStatus = 'running' | 'success' | 'failed' | 'stopped';

export interface RunTask {
  id: string;
  configId?: string;
  name: string;
  command: string;
  cwd: string;
  status: TaskStatus;
  terminalId?: string;
  startedAt: number;
  endedAt?: number;
  exitCode?: number | null;
}

export type ProblemSeverity = 'error' | 'warning' | 'info';

export interface Problem {
  id: string;
  taskId: string;
  severity: ProblemSeverity;
  message: string;
  file?: string;
  line?: number;
  column?: number;
  source?: string;
}


export interface NotificationSettings {
  enabled: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  position: 'top-right' | 'bottom-right';
}



export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  isFile: boolean;
  size: number;
  modifiedAt: number;
  createdAt: number;
  extension: string;
  isHidden: boolean;
  isSymlink: boolean;
  isIgnored?: boolean;
}

export interface PickerFolder {
  name: string;
  path: string;
  isHidden: boolean;
  isSystem: boolean;
}

export interface PickerListing {
  ok: boolean;
  path?: string;
  folders?: PickerFolder[];
  error?: string;
}

export interface FileReadResult {
  content: string;
  encoding: string;
  size: number;
  modifiedAt: number;
  path: string;
  isBinary: boolean;
}

export interface FileWriteResult {
  success: boolean;
  error?: string;
  path: string;
}

export interface FileStatResult {
  exists: boolean;
  isDirectory: boolean;
  isFile: boolean;
  size: number;
  modifiedAt: number;
  createdAt: number;
  isReadOnly: boolean;
}


export type MediaType = 'audio' | 'video' | 'html' | 'image' | 'pdf' | 'code';
export type RepeatMode = 'off' | 'one' | 'all';

export interface MediaFile {
  path: string;
  name: string;
  mediaType: MediaType;
  format: string;
  duration?: number;
  size?: number;
}

export interface Playlist {
  id: string;
  name: string;
  items: MediaFile[];
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
}


export interface ClaudeSessionSummary {
  id: string;
  projectPath: string;
  title: string;
  modifiedMs: number;
  sizeBytes: number;
  active?: boolean;
}


export type GitFileStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted' | 'copied';
export type GitFileArea = 'staged' | 'unstaged' | 'untracked' | 'conflicted';

export interface GitChangedFile {
  path: string;
  name: string;
  status: GitFileStatus;
  area: GitFileArea;
  oldPath?: string;
  isSensitive?: boolean;
  risk?: GitRiskLevel;
}

export interface GitBranch {
  name: string;
  isRemote: boolean;
  isCurrent: boolean;
  tracking?: string;
  ahead?: number;
  behind?: number;
}

export interface GitCommitInfo {
  hash: string;
  shortHash: string;
  author: string;
  email: string;
  date: string;
  message: string;
  refs: string;
}

export interface GitRemote {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface GitRepoStatus {
  root: string;
  name: string;
  currentBranch: string;
  files: GitChangedFile[];
  remotes: GitRemote[];
  ahead: number;
  behind: number;
  isClean: boolean;
  hasConflicts: boolean;
  warnings?: string[];
}

export interface GitDiffLine {
  type: 'add' | 'remove' | 'context';
  content: string;
  oldLineNumber?: number;
  newLineNumber?: number;
}

export interface GitDiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: GitDiffLine[];
}

export interface GitFileDiff {
  path: string;
  hunks: GitDiffHunk[];
  additions: number;
  deletions: number;
  blocked?: boolean;
  redacted?: boolean;
  warnings?: string[];
}

export interface GitStashEntry {
  index: number;
  message: string;
}

export interface GitActionResult {
  success: boolean;
  error?: string;
  hash?: string;
  output?: string;
  warnings?: string[];
}


export type GitRiskLevel = 'none' | 'medium' | 'high';

export type GitChangeType =
  | 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'
  | 'typechange' | 'conflicted' | 'untracked';

export interface GitDiscoverResult {
  path: string;
  isRepository: boolean;
  repoRoot: string | null;
  branch: string | null;
  head: string | null;
  warnings: string[];
}

export interface GitFileEntry {
  path: string;
  name: string;
  oldPath: string | null;
  status: string;
  area: 'staged' | 'unstaged' | 'untracked' | 'conflict';
  staged: boolean;
  unstaged: boolean;
  changeType: GitChangeType;
  isSensitive: boolean;
  risk: GitRiskLevel;
}

export interface GitDiffTextOptions {
  paths?: string[];
  staged?: boolean;
  maxBytes?: number;
}

export interface GitDiffTextResult {
  repoRoot: string;
  staged: boolean;
  paths: string[];
  diff: string;
  truncated: boolean;
  redacted: boolean;
  blockedPaths: string[];
  warnings: string[];
  oid?: string;
  error?: string;
}

export interface GitReviewSection {
  scope: 'staged' | 'working tree' | 'untracked';
  paths: string[];
  diff: string;
  truncated: boolean;
  warnings: string[];
  blockedPaths: string[];
}

export interface GitReviewResult {
  repoRoot: string;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  head: string | null;
  files: GitFileEntry[];
  sections: GitReviewSection[];
  blockedPaths: string[];
  warnings: string[];
  truncated: boolean;
  redacted: boolean;
  error?: string;
}

export interface GitLogEntry {
  oid: string;
  shortOid: string;
  authorName: string;
  authorEmail: string;
  timestamp: string;
  summary: string;
  body: string;
}

export interface GitHistoryComparison {
  repoRoot: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  localOnly: GitLogEntry[];
  remoteOnly: GitLogEntry[];
  warnings: string[];
  error?: string;
}

export interface GitCommitFile {
  path: string;
  oldPath: string | null;
  changeType: GitChangeType;
  isSensitive: boolean;
  risk: GitRiskLevel;
}

export interface GitCommitDetail extends GitLogEntry {
  parents: string[];
  files: GitCommitFile[];
  warnings: string[];
}

export interface GitWorktreeOptions {
  targetPath: string;
  branchName: string;
  baseRef?: string;
  createBranch?: boolean;
}

export interface GitWorktreeResult {
  ok: boolean;
  error?: string;
  repoRoot: string;
  worktreePath: string;
  branch: string;
  head: string | null;
  stdout: string;
  stderr: string;
  warnings: string[];
}

export interface SystemInfo {
  cwd: string;
  gitBranch: string | null;
  gitDirty: boolean;
  detached: boolean;
}

export function resolveMediaType(filePath: string): MediaType {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'wma'].includes(ext)) return 'audio';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  return 'code';
}


export interface Notebook {
  id: number;
  userId: number;
  name: string;
  icon: string;
  color: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Note {
  id: number;
  userId: number;
  notebookId: number | null;
  title: string;
  content: string;
  tags: string;
  category: string;
  isPinned: number;
  isJournal: number;
  journalDate: string | null;
  template: string | null;
  projectPath: string | null;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface NoteCreateInput {
  title: string;
  content?: string;
  notebookId?: number | null;
  tags?: string[];
  category?: string;
  isPinned?: boolean;
  isJournal?: boolean;
  journalDate?: string;
  template?: string;
  projectPath?: string | null;
}

export interface NoteUpdateInput {
  title?: string;
  content?: string;
  notebookId?: number | null;
  tags?: string[];
  category?: string;
  isPinned?: boolean;
  template?: string;
  projectPath?: string | null;
}

export interface StudySession {
  id: number;
  userId: number;
  type: 'focus' | 'short-break' | 'long-break';
  durationMs: number;
  actualMs: number;
  noteId: number | null;
  category: string;
  completedAt: string;
  date: string;
}

export interface StudySessionInput {
  type: 'focus' | 'short-break' | 'long-break';
  durationMs: number;
  actualMs: number;
  noteId?: number | null;
  category?: string;
}

export interface StudyStats {
  todaySessions: number;
  todayMinutes: number;
  weekSessions: number;
  weekMinutes: number;
  totalSessions: number;
  totalMinutes: number;
}


export interface WorkspaceData {
  id: string;
  userId: number;
  projectId?: string | null;
  projectName?: string | null;
  ownerKey?: string;
  name: string;
  description: string;
  dockLayout: unknown;
  terminalConfigs: SpvTerminalConfig[];
  terminalSessionIds: string[];
  openFilePaths: string[];
  activeFilePath: string | null;
  explorerRootPath: string | null;
  explorerExpandedPaths: string[];
  explorerShowHidden: boolean;
  sidebarCollapsed: boolean;
  activeView: string;
  gitRepoPath: string | null;
  mediaState: unknown;
  floatingPanels?: Array<{ panelId: string; component: string; config?: any; alwaysOnTop: boolean }>;
  notesOpen: boolean;
  journalOpen: boolean;
  studyTimerOpen: boolean;
  scrollPositions: Record<string, number>;
  cursorPositions: Record<string, { line: number; col: number }>;
  panelSizes: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceCreateInput {
  name: string;
  description?: string;
}

export interface BrowserBridgeState {
  workspaceId: string;
  agents: string[];
  preparing: string[];
  asking: { id: string; name: string; cli: string }[];
  ids: Record<string, string>;
  crew: { key: number; name: string; doing: string; colour: string; cli: string; job: string; id: string }[];
}

export type BrowserBridgePoint =
  | { workspaceId: string; closed: true }
  | { workspaceId: string; closed?: undefined; id: string; name: string; job: string; cli: string; about: string };

export interface SwarmBranchPrepared { ok: boolean; error?: string; branch?: string; path?: string; cwd?: string; base?: string }
export interface SwarmBranchStatus {
  ok: boolean; repo?: boolean; reason?: string; error?: string; userBranch?: string | null; integration?: boolean;
  waiting?: number; behind?: number; files?: Array<{ status: string; path: string }>; integrationPath?: string | null;
}
export interface SwarmBranchRow { branch: string; exists: boolean; ahead?: number; files?: number; uncommitted?: number }
export interface SwarmBranchOutcome {
  ok: boolean; error?: string; state?: 'merged' | 'nothing' | 'missing' | 'conflict' | 'checks_failed' | 'error' | 'taken' | 'refused' | 'undone';
  message?: string; commit?: string; files?: string[]; uncommitted?: string[]; output?: string; timedOut?: boolean; checked?: boolean; branch?: string; commits?: number;
}
export interface SwarmBranchChanges {
  ok: boolean; error?: string; files?: Array<{ path: string; added: number | null; removed: number | null }>; diff?: string; truncated?: boolean; uncommitted?: string[];
}

export type AgentWorkspaceRequest =
  | { action: 'browser'; url: string; from: string; fromArchiveId: string }
  | { action: 'browser-bind'; nonce: string; from: string; fromArchiveId: string; remote?: boolean }
  | { action: 'browser-page'; workspaceId: string; from: string; live: boolean }
  | { action: 'spawn'; cli: string; count: number; from: string }
  | { action: 'close'; terminalId: string; from: string }
  | { action: 'layout'; count: number; from: string }
  | { action: 'open'; path: string; from: string }
  | { action: 'merge-branch'; agent: string; from: string; fromArchiveId: string };

export interface RecentWorkspace {
  id: string;
  name: string;
  lastOpened: string;
  pinned: boolean;
  projectId: string | null;
  projectName: string | null;
}


export type NetworkMode = 'offline' | 'lan' | 'online';


export interface AgentLogSessionMeta {
  file: string;
  id: string;
  agentLabel: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  entryCount: number;
  sizeBytes: number;
}

export interface AgentLogEntry {
  ts: number;
  kind: 'input' | 'paste';
  text: string;
}


export interface AdbFileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  isSymlink: boolean;
  size: number;
  modifiedAt: string;
  permissions: string;
}

export interface AdbStorageInfo {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  mountPoint: string;
}

export type AdbFileError = 'permission_denied' | 'not_found' | 'offline' | 'invalid_path' | 'forbidden' | 'unknown';

export interface AdbListResult {
  ok: boolean;
  entries: AdbFileEntry[];
  error?: AdbFileError;
  errorMessage?: string;
}

export interface AdbWriteResult {
  ok: boolean;
  error?: AdbFileError;
  errorMessage?: string;
}

export type TerminalSummaryResult =
  | { ok: true; text: string }
  | { ok: false; reason: string };

export interface ClipboardSnapshot {
  text: string;
  hasImage: boolean;
  imagePath: string;
  files?: string[];
}


export interface SshFound {
  name: string;
  address: string;
  dns?: string;
  os?: string;
  source: 'tailscale' | 'oray' | 'starvpn' | 'lan';
  network: string;
  ssh: boolean;
  user?: string | null;
  studio?: string | null;
}

/** How to sign in to a computer, as far as this one can tell: `user` is empty when nobody knows the account. */
export interface SshAccountTold {
  host: string;
  user: string;
  state: 'in' | 'refused' | 'unknown';
  /** The account that was tried there, with this computer's key. */
  tried: string;
}

export interface SshDiscovery {
  tailscale: { installed: boolean; running?: boolean };
  oray?: { installed: boolean; running?: boolean };
  starvpn?: { installed: boolean; running?: boolean };
  networks: Array<{ name: string; address: string }>;
  found: SshFound[];
}

export interface IpcApi extends WorkflowAuthorityBridge {
  windowMinimize: () => void;
  windowToggleMaximize: () => void;
  windowClose: () => void;
  windowIsMaximized: () => Promise<boolean>;
  onWindowMaximizedChange: (callback: (maximized: boolean) => void) => () => void;

  terminalCreate: (options: TerminalCreateOptions) => Promise<TerminalSession>;
  automationInternalLaunchArgs?: (historyKey:string,cli:string) => Promise<string[]>;
  automationInternalLaunchWitness?: (historyKey:string,cli:string,cwd:string) => Promise<{grant:unknown;args:string[]}>;
  terminalQueuedLaunch: (sessionId:string) => Promise<boolean>;
  terminalList?: () => Promise<TerminalSession[]>;
  terminalWrite: (id: string, data: string) => void | Promise<void>;
  terminalPaste: (id: string, data: string, operatorPrefix?: string) => Promise<boolean>;
  terminalSubmit: (id: string) => Promise<boolean>;
  terminalStart: (id: string, cols: number, rows: number, admission?: { resourceTicket: string }) => Promise<boolean>;
  terminalResize: (id: string, cols: number, rows: number, opts?: { force?: boolean }) => void;
  terminalClose: { (id: string): void; (id: string, options: { report: true }): Promise<TerminalStopReport | true> };
  onTerminalData: (callback: (id: string, data: string, position?: TerminalArchivePosition) => void) => () => void;
  onTerminalExit: (callback: (id: string, code: number) => void) => () => void;

  swarmMkdirAll?: (path: string) => Promise<{ success: boolean; error?: string }>;
  swarmWriteFile?: (path: string, content: string, exclusive?: boolean) => Promise<{ success: boolean; error?: string }>;
  swarmListDir?: (path: string) => Promise<Array<{ name: string; isDirectory: boolean; size: number; modifiedAt: number }>>;
  swarmReadFiles?: (paths: string[]) => Promise<Array<string | null>>;
  swarmRemove?: (path: string) => Promise<{ success: boolean; error?: string }>;
  swarmSetExecutable?: (path: string) => Promise<{ success: boolean }>;
  swarmProcessHasChildren?: (pid: number) => Promise<boolean>;
  cliTrustFolder?: (cli: string, folder: string) => Promise<{ ok: boolean; changed?: boolean; error?: string }>;
  swarmBranchPrepare?: (root: string, label: string) => Promise<SwarmBranchPrepared>;
  swarmBranchStatus?: (root: string) => Promise<SwarmBranchStatus>;
  swarmBranchList?: (root: string, branches: Array<{ branch: string }>) => Promise<{ ok: boolean; error?: string; branches?: SwarmBranchRow[] }>;
  swarmBranchMerge?: (root: string, branch: string, label: string, check: string) => Promise<SwarmBranchOutcome>;
  swarmBranchChanges?: (root: string, branch: string, commit: string) => Promise<SwarmBranchChanges>;
  swarmBranchTakeOver?: (root: string) => Promise<SwarmBranchOutcome>;
  swarmBranchUndo?: (root: string, commit: string, check: string) => Promise<SwarmBranchOutcome>;
  swarmBranchRemove?: (root: string, path: string, branch: string, base: string) => Promise<{ ok: boolean; removed?: boolean; reason?: string; error?: string }>;
  cliAccounts?: (op: string, input: Record<string, unknown>) => Promise<CliAccountsAnswer>;
  usageLimits?: (input: { cli: string; account: string; force?: boolean }) => Promise<UsageLimits>;
  agentUsageBatch?: (rootPath: string, agents: Array<{ agentId: string; cli: string; nativeId?: string; startedAt: number; since?: number }>) => Promise<{
    ok: boolean;
    agents: Array<{ agentId: string; nativeId?: string; usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; fresh?: number; total: number; turns?: number; model?: string; source: string; speed?: AgentSpeed } }>;
  }>;
  terminalGetCwd: (id: string, force: boolean) => Promise<string | null>;
  terminalSetCwdHint: (id: string, cwd: string) => Promise<boolean>;
  terminalSshPassword?: (id: string, computerId: string) => Promise<boolean>;
  /**
   * The terminal's own ssh (`processId`) is showing `line`, a question for a password or a passphrase. What is
   * typed to it is kept on the native side for that ssh alone, so the app's own visit there gets in the same way.
   */
  terminalSshAsked?: (id: string, processId: string, line: string) => Promise<boolean>;
  /**
   * The terminal's own ssh, opened again by the app after a restart, asks for the password of its computer: the
   * native side types back what the person typed there before, when they chose to keep it. False when it has
   * nothing for that question.
   */
  /**
   * An `ssh` to `host` was typed at the prompt of the computer the terminal's own ssh (`process`) went to; an
   * empty `host` says the person is back from it.
   */
  terminalSshInner?: (id: string, process: string, host: string) => Promise<boolean>;
  terminalSshTyped?: (id: string) => Promise<boolean>;
  /** How the terminal's own ssh got to its computer, to open the same ssh again after a restart. Nothing secret. */
  terminalSshReach?: (id: string) => Promise<SshTypedReach | null>;
  /** The Claude Code sessions running on the computer a terminal's ssh is on; `computer` is null when it is not saved here. */
  terminalSshConversations?: (id: string, computer: SshReach | null, keyFile: string) => Promise<SshConversationRun[]>;
  /** Which browser is which, on every computer of this person: with `others` those are asked, which takes seconds. */
  browserPlaces?: (others: boolean) => Promise<BrowserPlaces>;
  /** This person's other computers, what each is doing now and the SpaleSpaces and chats there. `again` also asks the ones left alone after they said no. */
  otherSpaces?: (again: boolean) => Promise<{ computers: OtherComputer[] }>;
  /** One computer's answer while `otherSpaces` still waits for the rest. */
  onOtherSpaces?: (cb: (computer: OtherComputer) => void) => () => void;
  /** The browsers of this computer alone, as another SpaleStudio of this person is told them. */
  ownBrowsers?: () => Promise<{ computer: string; browsers: Array<Pick<BrowserPlace, 'device' | 'browser' | 'profile' | 'tab'>> }>;
  /** One of those conversations, a page at a time: an empty cursor, or one that starts with `+`, first brings what was said since. */
  terminalSshConversationRead?: (id: string, computer: SshReach | null, keyFile: string, conversation: string, cursor: string) => Promise<ProviderHistoryResult>;
  /** Who a typed ssh password is kept for after a restart (`me@lab-pc`); the passwords never leave the native side. */
  sshTypedKept?: () => Promise<string[]>;
  sshTypedForget?: () => Promise<boolean>;
  terminalSshDisconnect?: (id: string) => Promise<boolean>;
  onRemoteRequest?: (cb: (message: { conn: number; request: { id: unknown; method: string; params?: Record<string, unknown> } }) => void) => () => void;
  remoteControlReply?: (conn: number, message: Record<string, unknown>) => Promise<boolean>;
  remoteControlNotify?: (event: Record<string, unknown>) => Promise<boolean>;
  remoteControlInfo?: () => Promise<{ computer: string | null; user: string | null }>;
  remotePathsReal?: (paths: string[]) => Promise<Array<{ path: string; real: string | null; exists: boolean; directory: boolean; file: boolean; link: boolean; wide: boolean }>>;
  deskPrograms?: () => Promise<{ programs: Array<{ pid: number; name: string; title: string; windows: string[]; path: string | null; self: boolean }> }>;
  deskInstalled?: (query: string) => Promise<{ programs: Array<{ name: string; path: string }>; total: number }>;
  deskLaunch?: (target: string) => Promise<{ ok: boolean; name: string }>;
  deskClose?: (pid: number) => Promise<{ ok: boolean; asked: number }>;
  deskMedia?: () => Promise<{ players: Array<Record<string, unknown>>; current: string | null }>;
  deskMediaControl?: (player: string, action: string) => Promise<Record<string, unknown>>;
  deskScreen?: (monitor: number, maxWidth: number, jpegQuality?: number) => Promise<{ png?: string; jpeg?: string; width: number; height: number; monitor: number; monitors: Array<Record<string, unknown>> }>;
  deskInput?: (action: string, monitor: number, x: number | null, y: number | null, text: string, keys: string, amount: number) => Promise<{ ok: boolean; monitor?: number; x?: number; y?: number }>;
  browserPhoneTabs?: () => Promise<{ tabs: Array<{ id: string; url: string; title: string; loading: boolean; mounted: boolean; visible: boolean }> }>;
  browserPhonePage?: (scope: string, action: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onRemoteEvent?: (cb: (message: { computer: string; event: { kind: string } }) => void) => () => void;
  remoteConnect?: (computer: SshReach, name: string) => Promise<{ name: string | null; at: number }>;
  remoteCall?: (name: string, method: string, params: Record<string, unknown>) => Promise<any>;
  remoteDisconnect?: (name: string) => Promise<boolean>;
  /** What that computer last answered to the questions that only read (`sessions.list`, `workspaces.list`, `overview`, `chats.list`, `app.info`), by question. */
  remoteSeen?: (name: string) => Promise<Record<string, any>>;
  sshForward?: (computer: SshReach, name: string, remotePort: number) => Promise<{ localPort: number }>;
  sshForwardStop?: (localPort: number) => Promise<boolean>;
  sshForwardList?: () => Promise<Array<{ localPort: number; remotePort: number; computer: string }>>;
  sshAgentClis?: (computer: SshReach, bins: string[]) => Promise<string[]>;
  /** `terminalId` is a terminal whose own ssh is connected to that computer, when the asker has one. */
  sshCliDefaults?: (computer: SshReach, cliId: string, profile?: string, terminalId?: string) => Promise<CliDefaults>;
  /** The same, for the computer a terminal's own ssh is on when that computer is not saved here. */
  terminalSshCliDefaults?: (sessionId: string, cliId: string, keyFile: string, profile?: string) => Promise<CliDefaults>;
  sshFilesList?: (computer: SshReach, path: string) => Promise<{ path: string; entries: Array<{ name: string; dir: boolean; size: number; modified: string }> }>;
  sshFilesFetch?: (computer: SshReach, name: string, remotePath: string) => Promise<{ localPath: string }>;
  sshFilesSendBack?: (computer: SshReach, localPath: string, remotePath: string) => Promise<boolean>;
  sshFilesUpload?: (computer: SshReach, localPaths: string[], remoteFolder: string) => Promise<{ sent: number }>;
  sshFilesDownload?: (computer: SshReach, remotePath: string, isFolder: boolean, localFolder: string) => Promise<{ localPath: string }>;
  sshFilesDelete?: (computer: SshReach, remotePath: string, isFolder: boolean) => Promise<{ removed: number }>;
  sshFilesRename?: (computer: SshReach, remotePath: string, newName: string) => Promise<boolean>;
  sshFilesNewFolder?: (computer: SshReach, parentFolder: string, name: string) => Promise<boolean>;
  sshFilesSendOn?: (from: SshReach, remotePath: string, isFolder: boolean, to: SshReach, toFolder: string) => Promise<{ sent: number }>;
  terminalHostStart?: () => Promise<{ port: number }>;
  terminalHostStatus?: () => Promise<{ running: boolean; opens: boolean; admin: boolean; autoStart: boolean }>;
  terminalHostPrepare?: (admin: boolean) => Promise<{ running: boolean; opens: boolean; admin: boolean; autoStart: boolean }>;
  sshDiscover?: () => Promise<SshDiscovery>;
  sshAccount?: (computer: SshReach) => Promise<SshAccountTold>;
  /** Makes SpaleStudio on that computer openable from here, unless that was turned off there. Opens nothing itself. */
  sshStudioAllowOpen?: (computer: SshReach, name: string) => Promise<boolean>;
  terminalHostAutoStart?: (on: boolean) => Promise<{ running: boolean; opens: boolean; admin: boolean; autoStart: boolean }>;
  phoneTrustStatus?: () => Promise<PhoneTrustStatus>;
  phoneTrustSet?: (on: boolean) => Promise<PhoneTrustStatus>;
  webLinkStatus?: () => Promise<WebLinkStatus>;
  webLinkSet?: (on: boolean) => Promise<WebLinkStatus>;
  /** A new key: every page that is connected is dropped and the old link stops working. */
  webLinkNewKey?: () => Promise<WebLinkStatus>;
  /**
   * Sends files to the computer the terminal's ssh is on. With `inner`, the computer the person went on to from
   * there with an `ssh` typed on it, the files go to that one, through the first.
   */
  terminalSshUpload?: (id: string, computerId: string, keyFile: string, paths: string[], inner?: { host: string; user?: string; port?: number }) => Promise<{ paths: string[] }>;
  terminalHasChild: (id: string) => Promise<boolean>;
  terminalRuntimeStates?: () => Promise<TerminalRuntimeSnapshot[]>;
  terminalRecoverShell?: (id: string, expectedArchiveId: string, cols: number, rows: number) => Promise<TerminalSession>;
  terminalDetectShells: () => Promise<DetectedShell[]>;
  terminalOpenElevated: (shellId: string, cwd: string) => Promise<{ ok: boolean; file?: string }>;

  checkCommand: (command: string) => Promise<CommandCheckResult>;

  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: Partial<AppSettings>) => Promise<boolean>;
  swarmHistory?: (op: string, input: unknown) => Promise<{ ok: boolean; error?: string; [key: string]: unknown }>;
  terminalCheckAgentStart: (id: string) => Promise<{ ok: boolean; reason?: string }>;
  agentSessionHistory: (op: string, input: Record<string, unknown>) => Promise<AgentHistoryResult>;
  providerHistoryList: (input: Record<string, unknown>) => Promise<ProviderHistoryResult>;
  providerHistoryRead: (input: Record<string, unknown>) => Promise<ProviderHistoryResult>;
  terminalGuiWrite: (sessionId: string, archiveId: string, text: string, requestId: string, parsedSeq: number, operatorPrefix?: string) => Promise<{ ok: true }>;
  terminalGuiInterrupt: (sessionId: string, archiveId: string) => Promise<{ ok: true }>;
  terminalArchiveStatus: (archiveId: string) => Promise<TerminalArchiveStatus>;
  terminalContinuation: (historyKey: string, fallbackArchiveId?: string) => Promise<TerminalContinuation>;
  terminalContinuationReconnect: (input: { historyKey: string; expectedArchiveId: string; provider: string; nativeSessionId: string }) => Promise<TerminalContinuation>;
  terminalHistoryFork: (sessionId: string, historyKey: string) => Promise<{ historyKey: string; archiveId?: string | null }>;
  terminalHistoryForkBatch: (bindings: Array<{ sessionId: string; historyKey: string }>) => Promise<Array<{ sessionId: string; historyKey: string; archiveId: string | null }>>;
  terminalHistoryClaim?: (owner: string, historyKeys: string[]) => Promise<{ ok: boolean; refused?: string[]; error?: string }>;
  terminalArchiveFlush: (archiveId: string) => Promise<TerminalArchiveStatus>;
  terminalArchiveRead: (archiveId: string, cursor?: number, maxBytes?: number) => Promise<TerminalArchivePage>;
  terminalArchiveCheckpoint: (checkpoint: TerminalArchiveCheckpoint) => Promise<{ ok: boolean; archiveId: string; seq: number; cursor: number }>;
  terminalArchiveRestore: (archiveId: string) => Promise<TerminalArchiveCheckpoint>;

  resourceSnapshot: () => Promise<ResourceSnapshot>;
  resourceConfigure: (settings: Partial<ResourceSettings>) => Promise<ResourceSnapshot>;
  resourceRequest: (request: ResourceRequest) => Promise<ResourceAdmission>;
  resourceCancel: (scope: { id?: string; owner?: string }) => Promise<void>;
  resourceStartQueued?: (request: { id: string }) => Promise<{ ok: boolean; reason?: string }>;
  resourceReport: (report: { resources: ResourceDescriptor[] }) => Promise<void>;
  onResourceUpdate: (callback: (snapshot: ResourceSnapshot) => void) => () => void;


  getHistory: (limit?: number) => Promise<HistoryEntry[]>;
  getHistoryForTerminal: (terminalId: string, limit?: number) => Promise<HistoryEntry[]>;
  addHistory: (entry: Omit<HistoryEntry, 'id'>) => Promise<void>;
  clearHistory: () => Promise<void>;
  deleteHistory: (id: number) => Promise<void>;
  togglePin: (id: number) => Promise<void>;
  searchHistory: (query: string) => Promise<HistoryEntry[]>;

  projectNew: (data: SpvProjectData) => Promise<void>;
  projectOpen: () => Promise<{ data: SpvProjectData; filePath: string } | null>;
  projectOpenPath: (filePath: string) => Promise<{ data: SpvProjectData; filePath: string } | null>;
  projectSave: (filePath: string, data: SpvProjectData) => Promise<boolean>;
  projectCreateFile: (name: string, cwd: string, data: SpvProjectData) => Promise<string | null>;
  projectSaveAs: (data: SpvProjectData) => Promise<string | false | null>;
  projectRenameFile: (filePath: string, data: SpvProjectData) => Promise<string>;
  projectGetRecent: () => Promise<RecentProject[]>;
  projectSetRecent: (recent: RecentProject[]) => Promise<void>;
  projectRemoveRecent: (filePath: string) => Promise<void>;
  projectCurrentSet: (id: string | null) => Promise<void>;
  projectProcessesEnd: () => Promise<boolean>;
  projectProcessesEndIfIdle: () => Promise<boolean>;
  projectSetRecentPinned: (filePath: string, pinned: boolean) => Promise<void>;
  projectSaveSession: (data: SpvProjectData) => Promise<boolean>;
  projectLoadSession: (projectId?: string | null) => Promise<SpvProjectData | null>;

  getSnippets: () => Promise<Snippet[]>;
  addSnippet: (snippet: Omit<Snippet, 'id'>) => Promise<Snippet | null>;
  updateSnippet: (id: number, updates: Partial<Omit<Snippet, 'id'>>) => Promise<boolean>;
  deleteSnippet: (id: number) => Promise<void>;
  searchSnippets: (query: string) => Promise<Snippet[]>;

  getAgents: (projectId?: string | null) => Promise<Agent[]>;
  createAgent: (input: CreateAgentInput) => Promise<Agent | null>;
  updateAgent: (id: number, updates: Partial<CreateAgentInput>) => Promise<boolean>;
  deleteAgent: (id: number) => Promise<void>;
  duplicateAgent: (id: number) => Promise<Agent | null>;

  getConversations: (agentId: number) => Promise<AgentConversation[]>;
  createConversation: (input: CreateConversationInput) => Promise<AgentConversation | null>;
  deleteConversation: (id: number) => Promise<void>;
  getMessages: (conversationId: number) => Promise<AgentMessage[]>;
  addMessage: (conversationId: number, role: 'user' | 'assistant' | 'system', content: string) => Promise<AgentMessage | null>;

  getAgentMemory: (agentId: number, projectId?: string | null) => Promise<AgentMemory[]>;
  addAgentMemory: (input: CreateMemoryInput) => Promise<AgentMemory | null>;
  updateAgentMemory: (id: number, content: string) => Promise<boolean>;
  deleteAgentMemory: (id: number) => Promise<void>;

  claudeSend: (sessionId: string, messages: Array<{ role: 'user' | 'assistant'; content: string }>, systemPrompt?: string) => Promise<{ error?: string }>;
  claudeIsConfigured: () => Promise<boolean>;
  claudeSetApiKey: (apiKey: string) => Promise<boolean>;
  claudeGetApiKey: () => Promise<string>;
  claudeRemoveApiKey: () => Promise<boolean>;
  onClaudeStream: (callback: (sessionId: string, text: string) => void) => () => void;
  onClaudeDone: (callback: (sessionId: string, fullText: string) => void) => () => void;
  onClaudeError: (callback: (sessionId: string, error: string) => void) => () => void;
  claudeStop: (sessionId: string) => Promise<{ stopped: boolean }>;
  onClaudeStopped: (callback: (sessionId: string) => void) => () => void;

  fsReadDirectory: (dirPath: string, options?: ReadDirectoryOptions) => Promise<FileEntry[]>;
  pickerListFolders: (dirPath: string) => Promise<PickerListing>;
  pickerNotePicked: (dirPath: string) => Promise<boolean>;
  fsListNames: (dirPath: string) => Promise<string[]>;
  fsCreateFolderAnywhere?: (dir: string, name: string) => Promise<{ success: boolean; path?: string; error?: string }>;
  fsReadFile: (filePath: string) => Promise<FileReadResult>;
  fsWriteFile: (filePath: string, content: string) => Promise<FileWriteResult>;
  fsWriteFileBase64: (filePath: string, base64: string) => Promise<FileWriteResult>;
  fsStat: (filePath: string) => Promise<FileStatResult>;
  fsRename: (oldPath: string, newName: string) => Promise<{ success: boolean; newPath?: string; error?: string }>;
  fsDelete: (filePath: string) => Promise<{ success: boolean; error?: string }>;
  fsDuplicate: (filePath: string) => Promise<{ success: boolean; newPath?: string; error?: string }>;
  fsUploadCreateTemp: (tempPath: string) => Promise<{ success: boolean; error?: string }>;
  fsUploadAppendChunk: (tempPath: string, base64Data: string) => Promise<{ success: boolean; error?: string }>;
  fsUploadFinalize: (tempPath: string, finalPath: string) => Promise<{ success: boolean; finalPath?: string; error?: string }>;
  fsUploadCleanup: (tempPath: string) => Promise<void>;
  fsReveal: (filePath: string) => void;
  fsOpenExternal: (filePath: string) => void;
  fsCreateFile: (dirPath: string, name: string) => Promise<{ success: boolean; path?: string; error?: string }>;
  fsCreateFolder: (dirPath: string, name: string) => Promise<{ success: boolean; path?: string; error?: string }>;
  fsSearch: (rootPath: string, query: string) => Promise<FileEntry[]>;
  fsGetParent: (filePath: string) => Promise<string>;
  fsWatchFile: (filePath: string) => void;
  fsUnwatchFile: (filePath: string) => void;
  onFileChanged: (callback: (filePath: string, event: string) => void) => () => void;
  fsWatchTree: (rootPath: string) => Promise<{ watchId: string }>;
  fsWatchTreeDirs: (watchId: string, dirs: string[]) => Promise<{ success: boolean; watching?: number; error?: string }>;
  fsUnwatchTree: (watchId: string) => Promise<void>;
  onFsTreeChange: (callback: (change: { watchId: string; dir: string }) => void) => () => void;
  fsMoveInto: (sourcePath: string, destDir: string) => Promise<{ success: boolean; path?: string; unchanged?: boolean; error?: string }>;
  fsCopyInto: (sourcePath: string, destDir: string) => Promise<{ success: boolean; path?: string; error?: string }>;
  fsImportBegin: (destDir: string, name: string) => Promise<{ success: boolean; token?: string; path?: string; error?: string }>;
  fsImportChunk: (token: string, base64Chunk: string) => Promise<{ success: boolean; error?: string }>;
  fsImportEnd: (token: string, cancel: boolean) => Promise<{ success: boolean; path?: string; error?: string }>;
  selectFile: () => Promise<string | null>;

  archiveList: (archivePath: string) => Promise<Array<{ path: string; name: string; isDir: boolean; size: number; compressed: number; modified: string }>>;
  archiveExtractAll: (archivePath: string, destDir: string) => Promise<{ success: boolean; error?: string }>;
  archiveExtractFile: (archivePath: string, entryPath: string, destDir: string) => Promise<{ success: boolean; error?: string; outputPath?: string }>;
  archiveCreate: (archivePath: string, sourcePaths: string[], format?: string) => Promise<{ success: boolean; error?: string }>;

  getLastEmail: () => Promise<string | null>;

  toolchainDetectAll: () => Promise<ToolchainInfo[]>;
  toolchainDetectOne: (id: string) => Promise<ToolchainInfo | null>;
  runnerResolveRun: (filePath: string, projectRoot?: string) => Promise<ResolvedCommand | null>;
  runnerResolveBuild: (filePath: string, projectRoot?: string) => Promise<ResolvedCommand | null>;
  runnerPrepareLaunch: (command: string, cwd: string) => Promise<{ file: string; args: string[] }>;
  runnerDetectConfigs: (projectRoot: string) => Promise<LaunchConfig[]>;
  runnerGetLanguage: (filePath: string) => Promise<string | null>;
  runnerRunnableExtensions: () => Promise<string[]>;

  gitIsRepo: (dirPath: string) => Promise<boolean>;
  gitGetStatus: (repoPath: string) => Promise<GitRepoStatus | null>;
  gitAdd: (repoPath: string, files: string[]) => Promise<GitActionResult>;
  gitAddAll: (repoPath: string) => Promise<GitActionResult>;
  gitUnstage: (repoPath: string, files: string[]) => Promise<GitActionResult>;
  gitDiscard: (repoPath: string, files: string[]) => Promise<GitActionResult>;
  gitCommit: (repoPath: string, message: string) => Promise<GitActionResult>;
  gitPush: (repoPath: string, force?: boolean) => Promise<GitActionResult>;
  gitPull: (repoPath: string) => Promise<GitActionResult>;
  gitFetch: (repoPath: string) => Promise<GitActionResult>;
  gitGetBranches: (repoPath: string) => Promise<GitBranch[]>;
  gitSwitchBranch: (repoPath: string, branch: string) => Promise<GitActionResult>;
  gitCreateBranch: (repoPath: string, name: string, checkout?: boolean) => Promise<GitActionResult>;
  gitDeleteBranch: (repoPath: string, name: string, force?: boolean) => Promise<GitActionResult>;
  gitGetLog: (repoPath: string, limit?: number) => Promise<GitCommitInfo[]>;
  gitGetDiff: (repoPath: string, filePath: string, staged?: boolean) => Promise<GitFileDiff | null>;
  gitStash: (repoPath: string, message?: string) => Promise<GitActionResult>;
  gitStashPop: (repoPath: string) => Promise<GitActionResult>;
  gitStashList: (repoPath: string) => Promise<GitStashEntry[]>;
  gitClone: (url: string, destPath: string) => Promise<GitActionResult>;
  gitInit: (dirPath: string) => Promise<GitActionResult>;
  gitGetConfig: (key: string) => Promise<string>;
  gitSetConfig: (key: string, value: string) => Promise<{ success: boolean; error?: string }>;
  gitRemoveRemote: (repoPath: string, remoteName: string) => Promise<{ success: boolean; error?: string }>;

  gitDiscoverRepository: (dirPath: string) => Promise<GitDiscoverResult>;
  gitDiscoverRepositories: (dirPath: string, maxDepth?: number) => Promise<GitDiscoverResult[]>;
  gitGetDiffText: (repoRoot: string, opts?: GitDiffTextOptions) => Promise<GitDiffTextResult>;
  gitReviewDiffs: (repoRoot: string, opts?: { includeUntracked?: boolean }) => Promise<GitReviewResult>;
  gitGetRecentLog: (repoRoot: string, limit?: number) => Promise<GitLogEntry[]>;
  gitGetHistoryComparison: (repoRoot: string, limit?: number) => Promise<GitHistoryComparison>;
  gitGetCommit: (repoRoot: string, oid: string) => Promise<GitCommitDetail>;
  gitGetCommitDiff: (repoRoot: string, oid: string, paths?: string[], maxBytes?: number) => Promise<GitDiffTextResult>;
  gitCreateWorktree: (repoRoot: string, opts: GitWorktreeOptions) => Promise<GitWorktreeResult>;
  systemGetInfo: (cwd: string) => Promise<SystemInfo>;
  webPasswordState?: () => Promise<{ set: boolean; min: number; limit: number; signedIn: number }>;
  webSetDeviceLimit?: (n: number) => Promise<{ ok: boolean; message?: string }>;
  webSignOutAll?: () => Promise<{ ok: boolean }>;
  webDevices?: () => Promise<Array<{ id: number; what: string; ip: string | null; since: string | null; current: boolean }>>;
  webSignOutDevice?: (id: number) => Promise<{ ok: boolean }>;
  webPasswordSet?: (plain: string) => Promise<{ ok: boolean; message?: string }>;
  webPasswordClear?: () => Promise<{ ok: boolean }>;
  claudeHooksState?: () => Promise<{ installed: boolean; listening: boolean; port: number }>;
  swarmHooksEnsure?: (provider: string) => Promise<{ cooperative: boolean; reason?: string }>;
  onClaudeHookEvent?: (cb: (e: { agentId: string; event: Record<string, unknown> }) => void) => () => void;
  claudeHooksInstall?: () => Promise<{ ok: boolean; message?: string }>;
  claudeHooksUninstall?: () => Promise<{ ok: boolean; message?: string }>;
  claudeSessionsList: () => Promise<ClaudeSessionSummary[]>;

  getFileUrl: (filePath: string) => Promise<string>;

  setupDetect: () => Promise<SetupEnvironment>;
  setupRun: (ids: string[]) => Promise<{ outcomes: SetupOutcome[]; cancelled: boolean }>;
  setupCancel: () => Promise<void>;
  setupSetLocation: (dir: string) => Promise<{ ok: boolean; error?: string }>;
  setupAddToPath: (dir: string) => Promise<{ ok: boolean; error?: string }>;
  addonsTakeOpenRequest?: () => Promise<boolean>;
  onAddonsOpen?: (callback: (request: { kind: 'hooks' }) => void) => () => void;
  setupWasShown: () => Promise<boolean>;
  setupMarkShown: () => Promise<void>;
  onSetupProgress: (callback: (progress: SetupProgress) => void) => () => void;

  externalAgentSync?: (targets: ExternalAgentTarget[]) => Promise<{ ok: boolean; messages?: ExternalAgentMessage[] }>;
  externalAgentDeliver?: (connection: string, message: string, scope: string, mail: Record<string, unknown>) => Promise<{ ok: boolean }>;
  externalAgentRevoke?: (id: string) => Promise<{ ok: boolean; error?: string }>;
  swarmPermissionsGet?: () => Promise<SwarmPermissionSnapshot>;
  swarmPermissionsSet?: (key: string, value: string, revision: number) => Promise<SwarmPermissionResult>;
  swarmPermissionsDecide?: (id: string, allow: boolean, scope?: boolean | 'once' | 'session' | 'always') => Promise<SwarmPermissionResult>;
  onSwarmPermissionsChanged?: (cb: (snapshot: SwarmPermissionSnapshot) => void) => () => void;
  agentSecretPending?: () => Promise<AgentSecretSnapshot>;
  agentSecretAnswer?: (id: string, answer: AgentSecretAnswer) => Promise<AgentSecretResult>;
  agentSecretForget?: (name: string) => Promise<AgentSecretResult>;
  onAgentSecretChanged?: (cb: () => void) => () => void;
  agentBusList: () => Promise<BusAgent[]>;
  agentBusSetWorkspaces?: (workspaces: { id: string; name: string; terminals: { id: string; name: string }[] }[]) => Promise<{ ok: boolean; terminals?: number }>;
  agentBusSend: (to: string, text: string, verbatim?: boolean) => Promise<{ ok: boolean; error?: string }>;
  agentBusHistory: () => Promise<BusMessage[]>;
  agentBusHold?: (terminalId: string, held: boolean, why?: 'btw' | 'question' | 'agent' | '') => Promise<{ ok: boolean; waiting?: number }>;
  agentSkillState: () => Promise<{ installed: boolean; path: string }>;
  agentSkillInstall: () => Promise<{ ok: boolean; path?: string; error?: string }>;
  agentSkillRemove: () => Promise<{ ok: boolean; error?: string }>;
  onAgentBusMessage: (callback: (message: BusMessage) => void) => () => void;

  overlayToggle: () => Promise<boolean>;
  onOverlayHint: (cb: (accelerator: string | null) => void) => () => void;
  overlayIsOpen: () => Promise<boolean>;
  overlaySetInteractive: (interactive: boolean) => Promise<boolean>;
  onOverlayInteractive: (callback: (interactive: boolean) => void) => () => void;

  netOnline: () => Promise<void>;

  onFlushSession: (cb: () => void) => () => void;

  editorSaveDraft: (filePath: string, content: string, baseModifiedAt: number | null) => Promise<boolean>;
  editorLoadDraft: (filePath: string) => Promise<{
    path: string; content: string; baseModifiedAt: number | null; savedAt: number;
  } | null>;
  editorDropDraft: (filePath: string) => Promise<void>;

  onAgentMovedTo: (cb: (info: { cwd: string; agentId: string }) => void) => () => void;
  onAgentWorkspaceRequest: (cb: (r: AgentWorkspaceRequest) => void) => () => void;

  crashGetPending: () => Promise<PendingCrash>;
  crashSaveReport: (input: { message?: string }) => Promise<{ ok: boolean; path?: string; error?: string }>;
  crashDismiss: () => Promise<{ ok: boolean }>;
  crashOpenFolder: () => Promise<{ ok: boolean; error?: string }>;

  onDiagnosticIncident: (callback:(input:{id:string;code:DiagnosticCode;details:import('./diagnostic-details').DiagnosticDetails})=>void)=>()=>void;

  onMenuAction: (callback: (action: string, payload?: string) => void) => () => void;

  onBeforeClose: (callback: () => void) => () => void;
  appUpdateState?: () => Promise<AppUpdateState>;
  appUpdateCheck?: () => Promise<AppUpdateState | null>;
  appUpdateDownload?: () => Promise<AppUpdateState>;
  appUpdateCancel?: () => Promise<AppUpdateState>;
  /** Just before the window closes for the update; taken back with `appUpdateDisarm` when it stays open. `project` is opened again after it. */
  appUpdateArm?: (project: string) => Promise<AppUpdateState>;
  appUpdateDisarm?: () => Promise<AppUpdateState>;
  appUpdateOutcome?: () => Promise<{ from: string; to: string; installed: boolean; project: string | null } | null>;
  onAppUpdate?: (callback: (state: AppUpdateState) => void) => () => void;
  showCloseDialog: (isTemporary: boolean) => Promise<number>;
  confirmClose: () => Promise<void>;
  agentDraftRegister: () => Promise<void>;
  agentDraftCloseAck: (requestId: string, ok: boolean, error?: string) => Promise<void>;
  onAgentDraftPrepareClose: (callback: (request: { requestId: string }) => void) => () => void;
  onAgentDraftReleaseClose: (callback: (request: { requestId: string; error?: string }) => void) => () => void;
  onAgentDraftRequestClose: (callback: (request: { panelId: string }) => void) => () => void;
  projectClearSession: () => Promise<void>;

  clipboardReadText: () => string;
  clipboardWriteText: (text: string) => void;
  clipboardReadImage: () => string;
  clipboardReadFiles?: () => string[];
  clipboardHasImage: () => boolean;
  clipboardSnapshot?: () => Promise<ClipboardSnapshot | null>;

  gameModeGet: () => Promise<GameModeState>;
  gameModeSetEnabled: (enabled: boolean) => Promise<GameModeState>;
  gameModeSetWatchlist: (titles: string[]) => Promise<GameModeState>;
  webHasPassword: () => Promise<{ email: string; set: boolean }>;
  webSetPassword: (password: string) => Promise<{ ok: boolean; message?: string }>;
  gameModeOpenWindows: () => Promise<OpenWindow[]>;
  gameModeSetExes: (exes: string[]) => Promise<GameModeState>;
  gameModeIconFor: (key: string) => Promise<string | null>;
  onGameModeChanged: (callback: (state: GameModeState) => void) => () => void;

  getPathForFile: (file: File) => string;
  getPathsForFiles?: (files: File[]) => Promise<string[]>;

  selectDirectory: () => Promise<string | null>;
  getDefaultShell: () => Promise<string>;
  getPlatform: () => Promise<string>;
  getHomePath: () => Promise<string>;
  getPlaces: () => Promise<QuickPlace[]>;
  getCwd: () => Promise<string>;
  setWindowTitle: (title: string) => void;
  toggleFullscreen: () => Promise<boolean>;
  nativeNotify: (title: string, body: string, route?: NotificationRoute, brand?: { source: string; label: string }) => void;
  onNotificationActivate?: (cb: (route: NotificationRoute) => void) => () => void;

  notesGetAll: () => Promise<Note[]>;
  notesGet: (id: number) => Promise<Note | null>;
  notesCreate: (input: NoteCreateInput) => Promise<Note | null>;
  notesUpdate: (id: number, input: NoteUpdateInput) => Promise<boolean>;
  notesDelete: (id: number) => Promise<boolean>;
  notesDuplicate: (id: number) => Promise<Note | null>;
  notesSearch: (query: string) => Promise<Note[]>;
  notesGetByNotebook: (notebookId: number) => Promise<Note[]>;
  notesGetJournal: (month?: string) => Promise<Note[]>;
  notesGetRecent: (limit?: number) => Promise<Note[]>;
  notesGetPinned: () => Promise<Note[]>;

  notebooksGetAll: () => Promise<Notebook[]>;
  notebooksCreate: (name: string, icon?: string, color?: string) => Promise<Notebook | null>;
  notebooksUpdate: (id: number, name: string, icon?: string, color?: string) => Promise<boolean>;
  notebooksDelete: (id: number) => Promise<boolean>;

  studySessionSave: (input: StudySessionInput) => Promise<StudySession | null>;
  studySessionsGet: (limit?: number) => Promise<StudySession[]>;
  studySessionsGetToday: () => Promise<StudySession[]>;
  studyStatsGet: () => Promise<StudyStats>;

  androidDetectToolchain: () => Promise<any>;
  androidDetectProject: (projectRoot: string) => Promise<any>;
  androidListDevices: () => Promise<any[]>;
  androidWifiPair: (host: string, port: string | number, code: string) =>
    Promise<{ success: boolean; message?: string; error?: string }>;
  androidWifiConnect: (host: string, port: string | number) =>
    Promise<{ success: boolean; message?: string; error?: string }>;
  androidWifiDisconnect: (deviceId: string) =>
    Promise<{ success: boolean; message?: string; error?: string }>;
  androidScanMdns: () => Promise<Array<{ name: string; type: 'pairing' | 'connect'; host: string; port: number }>>;
  androidListAvds: () => Promise<any[]>;
  androidRestartAdb: () => Promise<any[]>;
  androidKillEmulator: (target: { deviceId: string; expectedAvdName: string; expectedLaunchId?: string }) => Promise<{ success: boolean; error?: string }>;
  androidLaunchEmulator: (avdName: string, options?: { headless?: boolean }) => Promise<{ success: boolean; error?: string; launchId?: string }>;
  androidEmulatorLaunchStatus?: (target: { avdName: string; launchId: string }) => Promise<{ avdName: string; launchId: string; state: 'running' | 'exited' | 'unknown' }>;
  androidGetEmulatorLaunchDiagnostics?: (avdName: string) => Promise<{ avdName: string; detail: string }>;
  onAndroidEmulatorCrash: (cb: (avdName: string, error: string, launchId?: string) => void) => () => void;
  androidGetHostArch: () => Promise<any>;
  androidListSystemImages: () => Promise<any[]>;
  androidListDeviceProfiles: () => Promise<any[]>;
  androidCreateAvd: (options: { name: string; systemImage: string; deviceProfile?: string }) => Promise<{ success: boolean; error?: string }>;
  androidDeleteAvd: (avdName: string) => Promise<{ success: boolean; error?: string }>;
  androidInstallSystemImage: (imageId: string) => Promise<{ success: boolean; error?: string }>;
  androidInstallSdkComponent: (toolId: string) => Promise<{ success: boolean; output: string; error?: string }>;
  androidInstallSdkComponentAsync: (toolId: string) => Promise<{ success: boolean; error?: string }>;
  onAndroidInstallProgress: (callback: (toolId: string, percent: number, message: string) => void) => () => void;
  androidGetToolInstallCommand: (toolId: string) => Promise<{ command: string; description: string } | null>;
  androidInstallToolAsync: (toolId: string) => Promise<{ success: boolean; error?: string }>;
  androidCheckToolUpdates: () => Promise<Record<string, string | null>>;
  androidGetBuildCommand: (projectRoot: string, variant?: string) => Promise<string>;
  androidGetRunCommand: (projectRoot: string, deviceId: string, packageName: string, activityName?: string) => Promise<string>;
  androidGetCleanCommand: (projectRoot: string) => Promise<string>;
  androidFindApk: (projectRoot: string) => Promise<string | null>;
  androidReadLayoutXml: (filePath: string) => Promise<string | null>;
  androidListLayoutFiles: (projectRoot: string) => Promise<string[]>;
  androidStreamDiag: (msg: string) => Promise<void>;
  runCommand?: (cmd: string) => Promise<string>;
  androidGetEmulatorSettings: () => Promise<unknown>;
  androidListEmulatorGpuAdapters: () => Promise<unknown>;
  androidEmulatorGraphicsSettings: (open?: boolean) => Promise<{ rendererPath?: string; opened: boolean; error?: string }>;
  androidSaveEmulatorSettings: (settings: unknown) => Promise<unknown>;
  androidApplyEmulatorSettingsToAvd: (avdName: string, settings: unknown) => Promise<unknown>;
  androidGetSystemHardwareInfo: () => Promise<unknown>;
  systemMemory?: () => Promise<SystemMemory | null>;
  androidOpenWindowsFeatures: () => Promise<boolean>;
  androidWatchLayoutDir: (projectRoot: string) => Promise<void>;
  androidUnwatchLayoutDir: () => Promise<void>;
  onAndroidLayoutFileChanged: (cb: (event: { type: string; filePath: string; isLayout: boolean }) => void) => () => void;
  androidCreateProject: (options: any) => Promise<{ success: boolean; projectPath: string; error?: string }>;
  androidSelectDirectory: () => Promise<string | null>;

  androidDetectModules: (projectRoot: string) => Promise<any[]>;
  androidDetectBuildVariants: (projectRoot: string, moduleName?: string) => Promise<any[]>;
  androidGetAdvancedBuildCommand: (config: any) => Promise<string>;
  androidValidateBuildConfig: (config: any) => Promise<{ valid: boolean; errors: string[] }>;
  androidFindBuildOutput: (config: any) => Promise<string | null>;
  androidCopyBuildOutput: (sourcePath: string, outputDir: string, nameTemplate?: string, config?: any) => Promise<{ success: boolean; path?: string; error?: string }>;
  androidInstallApk: (apkPath: string, deviceId: string) => Promise<{ success: boolean; error?: string }>;
  androidLaunchApp: (deviceId: string, packageName: string, activityName?: string) => Promise<{ success: boolean; error?: string }>;
  androidUninstallApp: (deviceId: string, packageName: string) => Promise<{ success: boolean; error?: string }>;
  androidListBuildOutputs: (projectRoot: string) => Promise<{ path: string; name: string; variant: string; type: string; size: number; modified: number }[]>;
  androidDeleteBuildOutput: (filePath: string) => Promise<{ success: boolean; error?: string }>;
  androidFixGradleCache: (projectRoot: string) => Promise<{ success: boolean; cleaned: string[]; error?: string }>;
  androidRevealInExplorer: (folderPath: string) => Promise<{ success: boolean }>;
  androidSelectFile: () => Promise<string | null>;

  androidCaptureScreen: (deviceId: string) => Promise<string | null>;
  androidStartStreamMirror: (deviceId: string, config?: {
    maxFps?: number; bitrate?: number; maxSize?: number;
    quality?: 'low' | 'balanced' | 'high'; lowLatency?: boolean; sessionId?: string; forceScreenshot?: boolean;
  }) => Promise<{ success: boolean; provider?: string; error?: string }>;
  androidStopStreamMirror: (sessionId?: string) => Promise<{ success: boolean }>;
  androidDeviceTouch: (deviceId: string, phase: 'start' | 'move' | 'end', x: number, y: number) => Promise<{success: boolean}>;
  terminalDiagnostics: (operation: 'fault', payload: {code: string}) => Promise<{ok:boolean}>;
  terminalDebug: (options: {enabled?:boolean}) => Promise<{enabled:boolean; events?:unknown[]}>;
  androidPreviewFault: (code:string) => Promise<{success:boolean}>;
  androidDebug: (options:{enabled?:boolean}) => Promise<{enabled:boolean;events?:unknown[];stream?:unknown}>;
  androidGetStreamStats: () => Promise<any>;
  androidUpdateStreamConfig: (config: { maxFps?: number; bitrate?: number; maxSize?: number; quality?: string; lowLatency?: boolean }) => Promise<{ success: boolean }>;
  onAndroidStreamFrame: (callback: (data: Uint8Array, meta: {
    provider: string; keyframe: boolean; frameNum: number; codec?: string; sessionId?: string; pipeline?: string;
    timestamp: number; captureLatencyMs: number; byteSize: number;
    width?: number; height?: number;
  }) => void) => () => void;
  onAndroidStreamState: (callback: (state: string, provider: string) => void) => () => void;
  androidStartScreenMirror: (deviceId: string, fps: number) => Promise<{ success: boolean; error?: string }>;
  androidStopScreenMirror: () => Promise<any>;
  androidIsScreenMirroring: () => Promise<boolean>;
  onAndroidScreenFrame: (callback: (data: Uint8Array, meta: { pipeline: string; keyframe: boolean; frameNum: number; timestamp: number; captureLatencyMs: number; byteSize: number }) => void) => () => void;
  androidDeviceTap: (deviceId: string, x: number, y: number) => Promise<any>;
  androidDeviceSwipe: (deviceId: string, x1: number, y1: number, x2: number, y2: number, duration?: number) => Promise<any>;
  androidDeviceMotionStart: (deviceId: string, x: number, y: number) => Promise<{ success: boolean }>;
  androidDeviceMotionMove: (deviceId: string, x: number, y: number) => Promise<{ success: boolean }>;
  androidDeviceMotionEnd: (deviceId: string, x: number, y: number) => Promise<{ success: boolean }>;
  androidPrewarmDeviceShell: (deviceId: string) => Promise<boolean>;

  androidFilesList: (deviceId: string, remotePath: string) => Promise<AdbListResult>;
  androidFilesStat: (deviceId: string, remotePath: string) => Promise<AdbFileEntry | null>;
  androidFilesPull: (deviceId: string, remotePath: string, localPath: string) => Promise<AdbWriteResult>;
  androidFilesPush: (deviceId: string, localPath: string, remotePath: string) => Promise<AdbWriteResult>;
  androidFilesMkdir: (deviceId: string, remotePath: string) => Promise<AdbWriteResult>;
  androidFilesRm: (deviceId: string, remotePath: string, recursive?: boolean) => Promise<AdbWriteResult>;
  androidFilesMv: (deviceId: string, fromPath: string, toPath: string) => Promise<AdbWriteResult>;
  androidFilesStorage: (deviceId: string, mountPoint?: string) => Promise<AdbStorageInfo | null>;
  systemSelectFiles: (opts?: { title?: string }) => Promise<string[]>;
  systemSaveFile: (opts?: { title?: string; defaultName?: string }) => Promise<string | null>;
  androidDeviceKeyEvent: (deviceId: string, keycode: number) => Promise<any>;
  androidDeviceInputText: (deviceId: string, text: string) => Promise<any>;
  androidGetDeviceScreenSize: (deviceId: string) => Promise<{ width: number; height: number; physicalWidth?: number; physicalHeight?: number } | null>;
  androidMinimizeEmulatorWindow: (deviceId: string) => Promise<boolean>;

  showInputDialog: (title: string, message: string, defaultValue?: string) => Promise<string | null>;
  showConfirmDialog: (title: string, message: string, confirmLabel?: string) => Promise<boolean>;
  showAdminConsent?: (agent: string, computer: string) => Promise<'allow' | 'deny' | 'allow:remember' | 'deny:remember'>;
  showPickerDialog: (title: string, message: string, items: Array<{ id: string; label: string }>, confirmLabel?: string) => Promise<string | null>;

  workspaceSave: (data: Partial<WorkspaceData>) => Promise<string>;
  workspaceSaveAs: (name: string, data: Partial<WorkspaceData>) => Promise<string>;
  workspaceRename: (id: string, name: string) => Promise<boolean>;
  /** Writes one terminal's permission mode into its saved Space, found by its history key; false when nothing changed. */
  workspaceTerminalMode?: (id: string, historyKey: string, mode: Pick<TerminalSession, 'autoAccept' | 'permission' | 'modeRead'>) => Promise<boolean>;
  /** The permission mode Claude Code last wrote into a conversation of this computer, in its own words, or null. */
  claudeLastMode?: (conversation: string) => Promise<string | null>;
  workspaceLoad: (id: string) => Promise<WorkspaceData | null>;
  workspaceList: (projectId?: string | null) => Promise<RecentWorkspace[]>;
  workspacePresets: (projectId?: string | null) => Promise<Array<{ id: string; name: string; terminals: number }>>;
  workspaceWindows: (projectId?: string | null) => Promise<Array<{ id: string; windows: number }>>;
  workspaceDelete: (id: string) => Promise<boolean>;
  workspaceGetLast: (projectId?: string | null) => Promise<WorkspaceData | null>;

  getLocalIp: () => Promise<string | null>;
  networkGetMode: () => Promise<NetworkMode>;
  networkSetMode: (mode: NetworkMode) => Promise<{ success: boolean; error?: string }>;

  floatCreate: (opts: { panelId: string; component: string; config?: any }) => Promise<boolean>;
  floatClose: (panelId: string) => Promise<void>;
  floatSetAlwaysOnTop: (panelId: string, value: boolean) => Promise<void>;
  floatMinimize: (panelId: string) => Promise<void>;
  floatMaximize: (panelId: string) => Promise<void>;
  floatGetIds: () => Promise<string[]>;
  floatOpenTerminalLink: (url: string) => Promise<void>;
  floatTerminalLinkAck: (requestId: string, error?: string) => Promise<void>;
  onFloatTerminalLink: (cb: (request: { requestId: string; panelId: string; sessionId: string; url: string; expiresAt: number }) => void) => () => void;
  floatDockBack: (panelId: string, component: string, config?: any) => Promise<void>;
  floatDockBackAck: (requestId: string, error?: string) => Promise<void>;
  floatRequestDockBack: (panelId: string) => Promise<void>;
  onFloatRequestDockBack: (callback: (payload: { panelId: string }) => void) => () => void;
  floatTabDrag: (payload: {
    panelId: string; filePath: string; fileName?: string;
    screenX: number; screenY: number;
    phase: 'move' | 'drop' | 'cancel';
    content?: string; assist?: unknown;
  }) => void;
  floatTabDropDone: (panelId: string, filePath: string, accepted: boolean) => void;
  onFloatTabDrag: (callback: (payload: {
    panelId: string; filePath: string; fileName?: string;
    x: number; y: number; inside: boolean;
    phase: 'move' | 'drop' | 'cancel';
    content?: string; assist?: { open?: boolean; width?: number };
  }) => void) => () => void;
  onFloatTabDropDone: (callback: (filePath: string, accepted: boolean) => void) => () => void;

  openExternalUrl: (url: string) => Promise<boolean>;

  webServerGetStatus: () => Promise<{ running: boolean; port: number; url: string | null; error: string | null }>;
  webServerStart: (port?: number) => Promise<{ success: boolean; error?: string }>;
  webServerStop: () => Promise<void>;
  webServerPrewarm: () => Promise<boolean>;
  onWebServerStatus: (callback: (s: { running: boolean; port: number; url: string | null; error: string | null }) => void) => () => void;
  onFloatClosed: (callback: (panelId: string) => void) => () => void;
  onFloatDockBack: (callback: (panelId: string, component: string, config: any, requestId?: string) => void) => () => void;
  isFloatingWindow: () => boolean;
  getFloatingPanelInfo: () => { panelId: string; component: string; config: any };
  stateSyncBroadcast: (channel: string, payload: any) => void;
  onStateSyncUpdate: (callback: (channel: string, payload: any) => void) => () => void;

  extensionsList: () => Promise<ExtensionsSnapshot>;
  extensionsInstallFromFile: () => Promise<ExtensionMutationResult>;
  extensionsInstallFromPath: (filePath: string) => Promise<ExtensionMutationResult>;
  extensionsUninstall: (id: string) => Promise<ExtensionMutationResult>;
  extensionsSetEnabled: (id: string, enabled: boolean) => Promise<ExtensionMutationResult>;
  onExtensionsChanged: (
    callback: (installed: Record<string, InstalledExtensionRecord>) => void,
  ) => () => void;


  claudeCodeDetect: () => Promise<{ status: 'connected' | 'not-detected' | 'error'; message?: string; version?: string }>;
  claudeCodeLaunchTerminal: (cwd?: string) => Promise<{ ok: boolean; terminalId?: string; error?: string }>;
  claudeCodeSendPrompt: (terminalId: string, prompt: string) => Promise<{ ok: boolean; error?: string }>;
  onClaudeCodeStatus: (callback: (status: 'connected' | 'not-detected' | 'error', message?: string) => void) => () => void;

  aiProviderGet: () => Promise<ProviderSettings['ai']>;
  aiProviderSet: (ai: ProviderSettings['ai']) => Promise<{ ok: boolean; error?: string }>;
  aiProviderStatus: () => Promise<{ status: 'ready' | 'disabled' | 'not-configured' | 'error'; message?: string }>;
  aiCompleteCode: (req: {
    prefix: string;
    suffix: string;
    language: string;
    mode: 'conservative' | 'balanced' | 'aggressive';
  }) => Promise<
    | { ok: true; text: string }
    | { ok: false; unavailable: true; reason: string }
    | { ok: false; unavailable: false }
  >;
  aiListModels: () => Promise<{ ok: boolean; models: string[]; current: string; reason?: string }>;
  aiSetModel: (model: string) => Promise<{ ok: boolean; error?: string }>;
  aiNewModelOffer: () => Promise<{ model: string; current: string } | null>;

  assistChat: (req: {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    files: Array<{ path: string; content: string; language?: string; dirty?: boolean }>;
    activePath?: string;
    mode: 'ask' | 'edit';
  }) => Promise<
    | {
        ok: true;
        reply: string;
        edits: Array<{ path: string; next: string; hunks: number }>;
        failed: Array<{ path: string; reason: string }>;
        actions: Array<{ kind: 'run'; path: string } | { kind: 'stop' }>;
      }
    | { ok: false; reason: string }
  >;

  summarizeTerminalContext: (payload: { text: string; sourceLabel?: string }) => Promise<TerminalSummaryResult>;
  nameConversation: (payload: { user: string; reply: string }) => Promise<{ ok: boolean; title?: string } | null>;


  traySetStatus: (status: { tooltip?: string; muted?: boolean }) => Promise<void>;
  onTrayAction: (callback: (action: string, payload?: unknown) => void) => () => void;
  brandSetTheme: (theme: ThemeMode) => Promise<void>;
  onLanguageChanged?: (callback: (change: { language: string; by?: string }) => void) => () => void;

  shortcutSet: (id: keyof ShortcutMap, accelerator: string) => Promise<{ ok: boolean; conflict?: string; error?: string }>;
  shortcutCheckConflict: (accelerator: string) => Promise<{ conflict: boolean; with?: string }>;
  onShortcutTriggered: (callback: (id: keyof ShortcutMap | string) => void) => () => void;

  spaleSettingsSetKey: (name: SecureKeyName, value: string) => Promise<SecureKeyStatus>;
  spaleSettingsGetKeyStatus: (name: SecureKeyName) => Promise<SecureKeyStatus>;
  spaleSettingsDeleteKey: (name: SecureKeyName) => Promise<SecureKeyStatus>;
  sshKeyFolder?: () => Promise<string | null>;
  sshKeyCreate?: (folder: string, name?: string) => Promise<SshKeyMade>;
  sshHostStatus?: () => Promise<SshHostStatus>;
  sunshineStatus?: () => Promise<SunshineStatus>;
  sunshineReady?: () => Promise<SunshineStatus>;
  sunshinePair?: (pin: string, name: string, known: Array<string | number>) => Promise<{ ok: boolean; name: string }>;
  moonlightStatus?: () => Promise<{ installed: boolean }>;
  moonlightPaired?: (host: string) => Promise<MoonlightPaired>;
  moonlightPair?: (host: string, pin: string) => Promise<{ ok: boolean }>;
  moonlightPairGiveUp?: () => Promise<boolean>;
  moonlightStream?: (host: string, app: string) => Promise<{ ok: boolean; app: string }>;
  sshHostApply?: (choice: { addresses: string[]; keys: string[]; keysOnly: boolean }) => Promise<SshHostResult>;
  sshKeyPrivate?: (folder: string, name?: string) => Promise<string>;
  sshKeyRename?: (folder: string, from: string, to: string) => Promise<SshKeyMade>;
  sshKeyPassphraseNeeded?: (file: string) => Promise<{ name: string | null; protected: boolean; unlocked: boolean } | null>;
  sshPasswordSet?: (computerId: string, host: string, user: string, password: string) => Promise<SecureKeyStatus>;

  cliResolve: (agentId: string) => Promise<CliResolveResult>;
  cliPrepareLaunch?: (agentId: string) => Promise<CliResolveResult>;
  cliUpdateNow?: (agentId: string) => Promise<CliResolveResult>;
  cliPreparationStatus?: (agentId: string) => Promise<CliPreparationProgress>;
  cliCapabilities: (cliId: string, bin: string, force?: boolean) => Promise<AgentCliCapabilities>;
  clineHubEnsure?: (root: string) => Promise<{ running: boolean; started: boolean; pid?: number | null; error?: string }>;
  onCliCapabilities?: (cb: (caps: AgentCliCapabilities) => void) => () => void;
  cliSlashCommands?: (cliId: string, bin: string, cwd: string) => Promise<CliSlashCommandsAnswer>;
  /** `scope` is the account scope the agent was started in: on an account of its own it has settings of its own. */
  cliDefaults?: (cliId: string, cwd: string, scope?: string, profile?: string) => Promise<CliDefaults>;
  onCliSlashCommands?: (cb: (answer: CliSlashCommandsAnswer) => void) => () => void;
  chatThreads: (op: ChatOp, input: Record<string, unknown>) => Promise<Record<string, unknown> & { ok?: boolean; error?: string }>;
  customApi: (op: CustomApiOp, input: Record<string, unknown>) => Promise<Record<string, unknown> & { ok?: boolean; error?: string }>;
  onChatEvent: (callback: (event: ChatEvent) => void) => () => void;

  agentLogList: () => Promise<AgentLogSessionMeta[]>;
  agentLogRead: (file: string) => Promise<{ meta: AgentLogSessionMeta; entries: AgentLogEntry[] } | null>;
  agentLogDelete: (file: string) => Promise<{ ok: boolean }>;
  agentLogClearAll: () => Promise<{ ok: boolean; removed: number }>;
  agentLogReveal: () => Promise<void>;
  agentLogGetDir: () => Promise<string>;

  skillsInstalledOperation: (request: { action: 'read' | 'write' | 'uninstall'; name: string; scope?: 'user' | 'project'; program?: string; project?: string; expectedSha256?: string; content?: string; reviewed?: boolean }) => Promise<{ success: boolean; content?: string; sha256?: string; version?: string; error?: string; backup?: string }>;
  skillsList: () => Promise<SkillFileRecord[]>;
  skillsWrite: (slug: string, content: string) => Promise<SkillFileWriteResult>;
  skillsCreate: (slug: string, content: string) => Promise<SkillFileWriteResult>;
  skillsDelete: (slug: string) => Promise<SkillFileWriteResult>;
  skillsPlacement: () => Promise<Record<string, Record<string, number>>>;

  boardProjectsGet: () => Promise<BoardProject[]>;
  boardProjectOpened?: (id: string) => Promise<{ ok: boolean; lastOpenedAt?: string | null }>;
  boardProjectCreate: (name: string) => Promise<{ ok: boolean; project?: BoardProject; error?: string }>;
  boardProjectDelete: (id: string) => Promise<{ ok: boolean }>;
  boardSummary: () => Promise<BoardSummary>;
  boardTasksGet: (projectId: string) => Promise<BoardTask[]>;
  boardTaskCreate: (projectId: string, title: string, status?: BoardStatus) => Promise<{ ok: boolean; task?: BoardTask; error?: string }>;
  boardTaskMove: (id: string, status: BoardStatus) => Promise<{ ok: boolean; error?: string }>;
  boardTaskRename: (id: string, title: string) => Promise<{ ok: boolean; title?: string; error?: string }>;
  boardTaskDelete: (id: string) => Promise<{ ok: boolean }>;

  browserMount: (
    bounds: { x: number; y: number; width: number; height: number },
    url: string,
    fullscreen: boolean,
    workspaceId?: string,
    resumeExisting?: boolean,
  ) => Promise<{ ok: boolean; path?: 'fast' | 'cold'; workspaceId?: string; instanceId?: number; url?: string; title?: string; isLoading?: boolean; navigated?: boolean; error?: string } | null>;
  browserNavigate: (url: string, workspaceId?: string) => Promise<{ ok: boolean; url: string }>;
  browserSetVisible: (visible: boolean, workspaceId?: string) => Promise<boolean>;
  browserReload: (workspaceId?: string) => Promise<boolean>;
  browserStop: (workspaceId?: string) => Promise<boolean>;
  browserGoBack: (workspaceId?: string) => Promise<boolean>;
  browserGoForward: (workspaceId?: string) => Promise<boolean>;
  browserDestroy: (workspaceId?: string) => Promise<boolean>;
  browserBridgeBind?: (nonce: string, workspaceId: string) => Promise<{ ok: boolean; live?: boolean }>;
  browserBridgeStop?: (workspaceId: string) => Promise<{ ok: boolean; stopped?: number }>;
  browserBridgeStatus?: () => Promise<BrowserBridgeState[]>;
  browserBridgeRelease?: (workspaceId: string) => Promise<{ ok: boolean }>;
  browserBridgeDevCrew?: (log: string, folder: string) => Promise<{ ok: boolean }>;
  onBrowserBridge?: (cb: (state: BrowserBridgeState) => void) => () => void;
  onBrowserBridgePoint?: (cb: (point: BrowserBridgePoint) => void) => () => void;
  browserCapture: (workspaceId?: string) => Promise<{ ok: boolean; bytes?: number[]; error?: string } | null>;
  browserCaptureToFile: (dir: string, workspaceId?: string) => Promise<{ ok: boolean; path?: string; bytes?: number; inWorkspace?: boolean; error?: string } | null>;
  onBrowserState: (cb: (state: { workspaceId?: string; instanceId?: number; url?: string; title?: string; isLoading?: boolean; error?: string }) => void) => () => void;
  onBrowserOpenUrl: (cb: (payload: { workspaceId?: string; instanceId?: number; url: string }) => void) => () => void;

  memoryHubsGet: () => Promise<MemoryHub[]>;
  memoryHubAdd: (path: string) => Promise<{ ok: boolean; path?: string; already?: boolean; error?: string }>;
  memoryHubRemove: (path: string) => Promise<{ ok: boolean; removed: boolean }>;
  memoryNotesGet: () => Promise<MemoryNoteSummary[]>;
  memoryKeepNote?: (cwd: string, title: string, body: string) => Promise<{ ok: boolean; hub?: string; title?: string; created?: boolean; error?: string }>;
  memoryNoteGet: (id: string) => Promise<MemoryNote | null>;
  memoryNoteCreate: (hub: string, title: string) => Promise<{ ok: boolean; id?: string; title?: string; error?: string }>;
  memoryNoteSave: (id: string, title: string, body: string) => Promise<{ ok: boolean; id?: string; title?: string; renamed?: boolean; note?: string; error?: string }>;
  memoryNoteDelete: (id: string) => Promise<{ ok: boolean }>;
  memoryGraph: () => Promise<MemoryGraph>;
  memoryLayoutSave: (hub: string, positions: Record<string, { x: number; y: number }>) => Promise<{ ok: boolean }>;
  memorySummary: () => Promise<MemorySummary>;
  memoryHubRename: (hub: string, name: string) => Promise<{ ok: boolean; name?: string; error?: string }>;
  memorySectionCreate: (hub: string, name: string) => Promise<{ ok: boolean; id?: string; name?: string; error?: string }>;
  memorySectionRename: (hub: string, id: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  memorySectionDelete: (hub: string, id: string) => Promise<{ ok: boolean }>;
  memorySectionAssign: (hub: string, file: string, section: string) => Promise<{ ok: boolean }>;
  memoryDiscoverHubs: (roots?: string[], maxDepth?: number) => Promise<Array<{ path: string; name: string; count: number }>>;


  memoryHubTrustAndAdd: (path: string) => Promise<MemoryHubAdded>;
  memoryGlobalHubState: () => Promise<MemoryHubState>;
  memorySeedGlobalHub: () => Promise<MemoryHubCreated>;
  memoryProjectHubState: (project: string) => Promise<MemoryHubState>;
  memoryProjectHubCreate: (project: string) => Promise<MemoryHubCreated>;

  memoryCapture: (kind: MemoryCaptureKind, payload: MemoryCapturePayload) => Promise<{ ok: boolean; error?: string }>;
  memoryRecall: (cwd: string, maxBytes?: number) => Promise<MemoryRecall>;
  memoryJournalTail: (hub: string, n?: number) => Promise<MemoryJournalTail>;
  memoryJournalStats: () => Promise<MemoryJournalStats>;
  memorySearch: (query: string, hub?: string, limit?: number) => Promise<MemorySearchResult>;
  memoryChanges: (hub?: string, since?: number, limit?: number) => Promise<MemoryChangesResult>;
  memoryMcpEnsure: (cwd: string, cli?: string) => Promise<MemoryMcpEnsured>;
  memoryMcpRemove: (cwd: string) => Promise<MemoryMcpRemoved>;
  memoryMcpState: (cwd: string) => Promise<MemoryMcpState>;

  memoryDistillNow: (hub: string) => Promise<{ ok: boolean; hub?: string; started?: boolean; error?: string }>;
  memoryDistillStatus: () => Promise<MemoryDistillStatus>;

  onMemoryChanged: (cb: (change: MemoryChange) => void) => () => void;

  mcpGetSource: () => Promise<McpSource>;
  mcpEnsureSource: () => Promise<string>;
  mcpSaveSource: (raw: string) => Promise<{ ok: boolean; path?: string }>;
  mcpOpenSourceFile: () => Promise<{ ok: boolean; path?: string }>;
  mcpReadAll: (projectRoot?: string) => Promise<{ tools: McpTool[] }>;
  mcpDetectTools: () => Promise<Array<{ tool: string; displayName: string; configPath: string; present: boolean }>>;
  mcpSyncAll: () => Promise<{ canonicalCount: number; results: McpSyncResult[] }>;
  mcpValidatePluginSetup: (id: string, values: Record<string, string>) => Promise<{ ok: boolean }>;
  mcpUpsertSourceServer: (name: string, entry: Record<string, unknown>) => Promise<{ ok: boolean; name?: string }>;
  mcpSetSourceServerEnabled: (name: string, enabled: boolean) => Promise<{ ok: boolean }>;
  mcpDeleteSourceServer: (name: string) => Promise<{ ok: boolean; removed?: boolean }>;
  mcpImportToSource: (tool: string) => Promise<{ ok: boolean; imported?: number; skipped?: number }>;
  mcpVerifyConnection: (url: string, token?: string) => Promise<{ ok: boolean; reason: string | null }>;

  addonsHooksStatus?: () => Promise<import('./addons').HookAddonSnapshot>;
  addonsHooksInstall?: (id: string) => Promise<import('./addons').HookAddonMutation>;
  addonsHooksUninstall?: (id: string) => Promise<import('./addons').HookAddonMutation>;
  agentHooksList: () => Promise<AgentHookRow[]>;
  agentHooksInstall: (id: string) => Promise<{ ok: boolean; installed?: boolean; error?: string }>;
  agentHooksUninstall: (id: string) => Promise<{ ok: boolean; installed?: boolean; error?: string }>;
  agentHooksInstallAll: () => Promise<{ ok: boolean; error: string | null }>;
  agentHooksUninstallAll: () => Promise<{ ok: boolean; error: string | null }>;
}


export type BoardStatus = 'todo' | 'doing' | 'review' | 'done' | 'cancelled';

export interface BoardProject {
  lastOpenedAt?: string | null;
  id: string;
  name: string;
  createdAt: string;
  taskCount: number;
}

export interface BoardTask {
  id: string;
  projectId: string;
  title: string;
  status: BoardStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface BoardSummary {
  projects: number;
  open: number;
  inFlight: number;
}


export interface MemorySection {
  id: string;
  name: string;
  memoryFiles: string[];
}

export interface MemoryHub {
  path: string;
  name: string;
  sections: MemorySection[];
  count: number;
  present: boolean;
}

export interface MemoryNoteSummary {
  metadataPartial?: boolean;
  id: string;
  hub: string;
  title: string;
  file: string;
  preview: string;
  words: number;
  linksOut: number;
  linksIn: number;
  orphan: boolean | null;
  updatedAtMs: number;
}

export interface MemoryLink {
  title: string;
  id: string | null;
}

export interface MemoryNote {
  metadataPartial?: boolean;
  id: string;
  hub: string;
  title: string;
  file: string;
  body: string;
  words: number;
  links: MemoryLink[];
  backlinks: Array<{ id: string; title: string }>;
  updatedAtMs: number;
}

export interface MemoryGraphNode {
  id: string;
  title: string;
  hub: string;
  words: number;
  x: number | null;
  y: number | null;
}

export interface MemoryGraph {
  metadataPartial?: boolean;
  nodes: MemoryGraphNode[];
  edges: Array<{ from: string; to: string }>;
}


export interface MemoryHubState {
  ok: boolean;
  path?: string;
  exists?: boolean;
  registered?: boolean;
  count?: number;
  error?: string;
}

export interface MemoryHubCreated {
  ok: boolean;
  path?: string;
  created?: boolean;
  count?: number;
  error?: string;
}

export interface MemoryHubAdded {
  ok: boolean;
  path?: string;
  added?: boolean;
  count?: number;
  error?: string;
}

export type MemoryCaptureKind =
  | 'tile-open' | 'tile-close' | 'tile-cwd' | 'note'
  | 'swarm-start' | 'swarm-task' | 'swarm-done';

export interface MemoryCapturePayload {
  cwd: string;
  agent?: string;
  session?: string;
  text?: string;
}

export interface MemoryRecall {
  ok: boolean;
  hub: string | null;
  block: string;
  bytes: number;
}

export interface MemoryJournalTail {
  ok: boolean;
  hub?: string;
  lines?: string[];
  error?: string;
}

export interface MemoryJournalStats {
  ok: boolean;
  written: number;
  dropped: number;
  unresolved: number;
}

export interface MemorySearchHit {
  hub: string;
  id: string;
  file: string;
  title: string;
  score: number;
  snippet: string;
  updatedAtMs: number;
}

export interface MemorySearchResult {
  index?: Array<{ hub: string; partial: boolean; pendingNotes: number; truncatedNotes: number }>;
  ok: boolean;
  query?: string;
  hits?: MemorySearchHit[];
  error?: string;
}

export interface MemoryChange {
  when: number;
  at: string;
  hub: string;
  title: string;
  kind: 'created' | 'updated' | 'linked' | 'renamed' | 'deleted';
  by: string;
  links: string[];
  summary: string;
}

export interface MemoryChangesResult {
  ok: boolean;
  changes?: MemoryChange[];
  error?: string;
}

export interface MemoryMcpWrite {
  cli: string;
  file: string;
}

export interface MemoryMcpEnsured {
  ok: boolean;
  server?: string;
  command?: string;
  argsTemplate?: string[];
  written?: MemoryMcpWrite[];
  skills?: string[];
  approvedForClaude?: boolean;
  note?: string | null;
  error?: string | null;
}

export interface MemoryMcpRemoved {
  ok: boolean;
  removed?: MemoryMcpWrite[];
  skills?: string[];
  error?: string | null;
}

export interface MemoryMcpState {
  ok: boolean;
  server?: string;
  claude?: boolean;
  codex?: boolean;
  opencode?: boolean;
  kimi?: boolean;
  approvedForClaude?: boolean;
  skill?: boolean;
  error?: string;
}

export interface MemoryDistillHub {
  hub: string;
  lastRun: number | null;
  lastRead?: number | null;
  lastMade?: number | null;
  pending: number;
  wiki: number;
  due: boolean;
}

export interface MemoryDistillStatus {
  ok: boolean;
  running: boolean;
  runningHub: string | null;
  cli: string | null;
  debounceMs: number;
  hubs: MemoryDistillHub[];
  error?: string;
}


export interface McpServerView {
  name: string;
  enabled: boolean;
  transport: 'stdio' | 'http' | 'sse';
  command: string | null;
  args: string[];
  env: Record<string, string>;
  url: string | null;
  headers: Record<string, string>;
  fingerprint: string;
}

export interface McpSource {
  path: string;
  exists: boolean;
  rawText: string;
  parseError: string | null;
  servers: McpServerView[];
}

export interface McpTool {
  tool: string;
  displayName: string;
  configPath: string;
  present: boolean;
  error: string | null;
  servers: McpServerView[];
}

export interface McpSyncResult {
  tool: string;
  ok: boolean;
  skipped: boolean;
  skippedReason: string | null;
  written: number;
  backupPath: string | null;
  error: string | null;
}


export interface AgentHookRow {
  id: string;
  displayName: string;
  present: boolean;
  installed: boolean;
}

export interface MemorySummary {
  metadataPartial?: boolean;
  hubs: number;
  notes: number;
  links: number;
}

export interface SystemMemory {
  totalPhysMb: number;
  availPhysMb: number;
  commitLimitMb: number;
  commitAvailMb: number;
}
