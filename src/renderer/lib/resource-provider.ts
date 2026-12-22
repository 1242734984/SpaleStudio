import { shellKindOf, shellPathFor, quoteFor } from '../components/terminal/menu/shell-quote';
import { AGENT_CLIS, AGENT_CLI_BY_ID } from '../../shared/agent-clis';
import type { CliResolution, CliResolveResult, CliPreparationProgress } from '../../shared/types';
import type { ResourceProviderContextInput } from '../../shared/resource-types';
import { codexTerminalArgs } from './codex-terminal-launch';
import { publishCliPreparation } from '../stores/cli-preparation-store';
import { useToastStore } from '../stores/toast-store';

export function providerId(cli: string): string {
  return AGENT_CLI_BY_ID[cli]?.id ?? AGENT_CLIS.find(a => a.bin === cli)?.id ?? cli;
}
export function providerBin(cli: string): string {
  const id = providerId(cli);
  return AGENT_CLI_BY_ID[id]?.bin ?? cli;
}
export function resolveAgentCli(cli: string) {
  return window.spalestudio.cliResolve(providerBin(cli));
}

type PreparationListener = (progress: CliPreparationProgress) => void;
const preparations = new Map<string, { promise: Promise<CliResolveResult>; listeners: Set<PreparationListener>; progress: CliPreparationProgress }>();
let lastPreparationWarning = '';
/** An update waited for by whoever opens several terminals is not checked for again by the terminal that then opens. */
const PREPARED_MS = 10_000;
const prepared = new Map<string, { result: CliResolveResult; at: number }>();

/** True as soon as the CLI is found to need an update, which takes minutes; false once it can be started as it is. */
export function agentUpdateUnderway(cli: string, onProgress?: PreparationListener): Promise<boolean> {
  if (providerBin(cli) !== 'codex' || !window.spalestudio.cliPrepareLaunch) return Promise.resolve(false);
  return new Promise(resolve => {
    agentUpdateFinished(cli, progress => { onProgress?.(progress); if (progress.state === 'updating') resolve(true); })
      .then(() => resolve(false));
  });
}
/** Waits for the CLI to be ready or to have failed. What went wrong is told when its terminal is opened. */
export async function agentUpdateFinished(cli: string, onProgress?: PreparationListener): Promise<void> {
  try {
    const result = await prepareAgentCli(cli, onProgress);
    if (!('error' in result)) prepared.set(providerBin(cli), { result, at: Date.now() });
  } catch { }
}

export async function prepareAgentCli(cli: string, onProgress?: PreparationListener, newest = false): Promise<CliResolveResult> {
  const bin = providerBin(cli);
  if (bin !== 'codex' || !window.spalestudio.cliPrepareLaunch) return resolveAgentCli(cli);
  let flight = preparations.get(bin);
  const ready = prepared.get(bin);
  if (!newest && !flight && ready && Date.now() - ready.at < PREPARED_MS) return ready.result;
  prepared.delete(bin);
  if (!flight) {
    const startedAt = Date.now();
    const current = { promise: null! as Promise<CliResolveResult>, listeners: new Set<PreparationListener>(),
      progress: { agent: bin, state: 'checking', phase: 'checking', progress: null, progressKind: null,
        installed: false, updatedAt: startedAt, message: 'Checking Codex...' } as CliPreparationProgress };
    flight = current;
    preparations.set(bin, current);
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = (progress: CliPreparationProgress) => {
      current.progress = progress;
      publishCliPreparation(bin, progress);
      for (const listener of current.listeners) { try { listener(progress); } catch { } }
    };
    const poll = async () => {
      if (done || !window.spalestudio.cliPreparationStatus) return;
      try {
        const progress = await window.spalestudio.cliPreparationStatus(bin);
        if (!done && progress?.agent === bin && progress.state !== 'idle' &&
          (progress.updatedAt >= startedAt || ['checking', 'updating'].includes(progress.state))) publish(progress);
      } catch { }
      if (!done) timer = setTimeout(() => void poll(), 300);
    };
    current.promise = Promise.resolve().then(async () => {
      try {
        const pending = newest && window.spalestudio.cliUpdateNow ? window.spalestudio.cliUpdateNow(bin) : window.spalestudio.cliPrepareLaunch!(bin);
        void poll();
        const result = await pending;
        if (!result || typeof result !== 'object') throw new Error('Codex preparation could not be confirmed. Your conversation was kept.');
        if ('error' in result) {
          publish({ ...current.progress, state: 'failed', phase: 'failed', progress: null, message: result.error, updatedAt: Date.now() });
        } else {
          publish({ ...current.progress, state: 'ready', phase: 'ready', progress: 100, installed: true,
            version: result.version, message: result.warning || 'Codex is ready', updatedAt: Date.now() });
          if (result.warning && result.warning !== lastPreparationWarning) {
            lastPreparationWarning = result.warning;
            useToastStore.getState().addToast('info', result.warning, 12000);
          } else if (!result.warning) lastPreparationWarning = '';
        }
        return result;
      } finally {
        done = true;
        if (timer) clearTimeout(timer);
        preparations.delete(bin);
        publishCliPreparation(bin, null);
      }
    });
    publish(current.progress);
  }
  if (onProgress) { flight.listeners.add(onProgress); try { onProgress(flight.progress); } catch { } }
  try { return await flight.promise; }
  finally { if (onProgress) flight.listeners.delete(onProgress); }
}

export function buildResourceProfile(
  provider: string, resolution: Pick<CliResolution, 'file' | 'args'> & Partial<Pick<CliResolution, 'resolvedFrom'>>,
  cwd?: string, variant?: string,
): ResourceProviderContextInput {
  const metadata = AGENT_CLI_BY_ID[providerId(provider)];
  const pointerPart = (value: string) => value.replace(/~/g, '~0').replace(/\//g, '~1');
  const paths = [...new Set([cwd ?? '', (cwd ?? '').replace(/\\/g, '/')])].map(pointerPart);
  const configJsonPointers = Object.fromEntries(
    Object.entries(metadata?.resourceConfigJsonPointers ?? {}).map(([file,pointers]) => [
      file, [...new Set(pointers.flatMap(pointer => pointer.includes('{cwd}')
        ? paths.map(path => pointer.replace('{cwd}',path)) : [pointer]))],
    ]),
  );
  const args = [...resolution.args];
  if (resolution.resolvedFrom && resolution.resolvedFrom !== resolution.file && !args.includes(resolution.resolvedFrom)) args.push(resolution.resolvedFrom);
  return {
    executable: resolution.file,
    args, cwd, variant,
    configJsonPointers,
    configFiles: [...(metadata?.resourceConfigFiles ?? [])],
  };
}

export function resolvedTerminalLaunch(provider: string, resolution: CliResolution, args: string[] = []): { file: string; args: string[] } {
  const terminalArgs = providerId(provider) === 'codex' ? codexTerminalArgs(args, resolution.version) : [...args];
  if (resolution.managedUpdates && !terminalArgs.some(arg => arg.startsWith('check_for_update_on_startup='))) terminalArgs.unshift('-c', 'check_for_update_on_startup=false');
  return { file: resolution.file, args: [...resolution.args, ...terminalArgs] };
}

export function resolvedShellCommand(resolution: CliResolution, shell: string | undefined, args: string[] = []): string {
  const executableName = (resolution.resolvedFrom || resolution.file).split(/[\\/]/).pop() || '';
  if (resolution.managedUpdates || /^codex(?:\.(?:cmd|bat|ps1|exe|js|mjs|cjs))?$/i.test(executableName)) args = codexTerminalArgs(args, resolution.version);
  if (resolution.managedUpdates && !args.some(arg => arg.startsWith('check_for_update_on_startup='))) args = ['-c', 'check_for_update_on_startup=false', ...args];
  const kind = shellKindOf(shell);
  const executable = resolution.resolvedFrom || resolution.file;
  const path = shellPathFor(kind, executable);
  if ((kind === 'posix' || kind === 'wsl') && /\.(?:cmd|bat)$/i.test(executable)) {
    const line = [quoteFor('cmd',executable),...args.map(arg=>quoteFor('cmd',arg))].join(' ');
    return 'MSYS_NO_PATHCONV=1 cmd.exe /d /s /c ' + quoteFor(kind,line);
  }
  const words = [quoteFor(kind,path),...args.map(arg=>quoteFor(kind,arg))].join(' ');
  if (/\.ps1$/i.test(executable)) return 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File ' + words;
  return (kind === 'pwsh' || kind === 'powershell' ? '& ' : kind === 'cmd' && /\.(cmd|bat)$/i.test(executable) ? 'call ' : '') + words;
}

export type ProviderState = 'rate-limited' | 'awaiting-input';
export interface ProviderBlock { state: ProviderState; reason: string }

declare module './swarm/types' {
  interface SwarmAgent {
    providerState?: ProviderState | null;
    providerReason?: string;
  }
}

export function detectProviderBlock(output: string): ProviderBlock | null {
  const lines = output.split('\n').slice(-40);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].replace(/^[\s│┃║›>●✕×]+/, '').trim();
    if (!line || line.length > 1200) continue;
    const diagnostic = line.replace(/^(?:(?:api\s+)?error(?:\s+code)?\s*:?\s*|RateLimitError\s*:\s*)/i, '');
    const limited = /^(?:you(?:['’]ve| have)? (?:hit|reached|exceeded) your (?:usage|rate|request|token) limit\b|(?:usage|rate|request|token) limit (?:has been )?(?:reached|exceeded)\b|(?:429\b.*(?:too many requests|rate|quota|limit))|too many requests\b|(?:insufficient_quota|rate_limit_exceeded)\b|your (?:usage|request|token) quota (?:has been )?(?:exhausted|exceeded)\b)/i.test(diagnostic);
    const needsInput = /^(?:authentication required\b|(?:you are |you're )?not logged in\b|please (?:log in|sign in|authenticate)\b|login required\b|(?:do you want to|would you like to) (?:proceed|continue|run the following command)\?|approval required\b|waiting for (?:user )?(?:input|approval)\b)/i.test(diagnostic);
    if (!limited && !needsInput) continue;
    const clipped = line.length <= 300 ? line : line.slice(0, 297).replace(/\s+\S*$/, '') + '...';
    return { state: limited ? 'rate-limited' : 'awaiting-input', reason: clipped };
  }
  return null;
}
