import type { SshTypedReach } from '../../shared/types';

export interface SshComputer {
  id: string;
  name: string;
  host: string;
  user: string;
  port?: number;
  password?: boolean;
  own?: boolean;
  admin?: boolean;
}

export const SSH_PLAIN = 'terminal';

export interface Destination { user: string; host: string; port?: number }

const HOST = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$/;
const USER = /^[A-Za-z0-9_][A-Za-z0-9._@-]{0,63}$/;

export function parseDestination(text: string): Destination | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  let port: number | undefined;
  let rest: string;
  if (words[0].toLowerCase() === 'ssh' && words.length > 1) {
    const targets: string[] = [];
    for (let i = 1; i < words.length; i++) {
      const word = words[i];
      const joined = /^-p(\d+)$/.exec(word);
      if (joined) port = Number(joined[1]);
      else if (word === '-p') port = Number(words[++i]);
      else if (word.startsWith('-')) return null;
      else targets.push(word);
    }
    if (targets.length !== 1) return null;
    rest = targets[0];
  } else if (words.length === 1 && words[0].toLowerCase() !== 'ssh') rest = words[0];
  else return null;

  rest = rest.replace(/^ssh:\/\//i, '').replace(/\/+$/, '');
  let user = '';
  const at = rest.lastIndexOf('@');
  if (at >= 0) { user = rest.slice(0, at); rest = rest.slice(at + 1); }
  const bracketed = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(rest);
  const named = /^([^:]+):(\d{1,5})$/.exec(rest);
  if (bracketed) { rest = bracketed[1]; if (bracketed[2]) port ??= Number(bracketed[2]); }
  else if (named) { rest = named[1]; port ??= Number(named[2]); }

  if (!HOST.test(rest) || (at >= 0 && !USER.test(user))) return null;
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) return null;
  return { user, host: rest, ...(port && port !== 22 ? { port } : {}) };
}

export function computerAddress(computer: Destination): string {
  const host = computer.port && computer.host.includes(':') ? `[${computer.host}]` : computer.host;
  return `${computer.user ? `${computer.user}@` : ''}${host}${computer.port ? `:${computer.port}` : ''}`;
}

export function identityOption(keyFile: string | undefined): string {
  const file = (keyFile ?? '').trim();
  return file && /^[A-Za-z0-9 _.:\\/()@+,=~-]+$/.test(file) ? ` -i "${file}"` : '';
}

export function ownSessionCommand(admin = false): string {
  return `cmd /c AppData\\Roaming\\spalestudio\\attach.cmd${admin ? ' --admin' : ''}`;
}

export function sshCommand(computer: Destination & { admin?: boolean }, keyFile?: string): string {
  const destination = `${computer.user ? `${computer.user}@` : ''}${computer.host}${computer.port ? ` -p ${computer.port}` : ''}`;
  return `ssh -t${identityOption(keyFile)} ${destination} "${ownSessionCommand(!!computer.admin)}"`;
}

const JUMP = /^[A-Za-z0-9][A-Za-z0-9._:@,[\]-]{0,254}$/;
const FILE = /^[A-Za-z0-9 _.:\\/()@+,=~-]+$/;

/**
 * The ssh line that reaches a computer the way a hand-typed ssh did: its address, user and port, and the key, jump
 * host and config file that ssh named. Null when a part cannot be typed back safely: then nothing is opened,
 * rather than an ssh that is not the one the person typed.
 */
export function typedSshLine(reach: SshTypedReach): string | null {
  if (!HOST.test(reach.host ?? '') || (reach.user && !USER.test(reach.user))) return null;
  const port = reach.port || 0;
  if (!Number.isInteger(port) || port < 0 || port > 65535) return null;
  if (reach.jump && !JUMP.test(reach.jump)) return null;
  const files = [reach.keyFile, reach.configFile].map((file) => (file ?? '').trim());
  if (files.some((file) => file && !FILE.test(file))) return null;
  const [key, config] = files;
  return `ssh${port ? ` -p ${port}` : ''}${key ? ` -i "${key}"` : ''}${config ? ` -F "${config}"` : ''}${reach.jump ? ` -J ${reach.jump}` : ''} `
    + `${reach.user ? `${reach.user}@` : ''}${reach.host}`;
}

/** A Windows path that is nothing but a path inside the quotes of PowerShell, cmd and POSIX shells alike. */
const WINDOWS_FOLDER = /^[A-Za-z]:\\[\p{L}\p{N} _.~\\()+@,-]*$/u;

/**
 * The folder a remote prompt showed, when it is one a command can go back to: a whole path (`~/proj`, `/srv/app`,
 * `C:\Users\me\proj`) with nothing a shell reads as more than a name. A prompt that shows only a folder's last
 * name tells no path, and an agent is not started again somewhere it may not have been.
 */
export function folderToReturnTo(folder: string | undefined): string | null {
  const text = (folder ?? '').trim();
  if (!text || text.length > 240) return null;
  if (WINDOWS_FOLDER.test(text)) return text;
  return /^(~|\/|[A-Za-z]:\\)/.test(text) && /^[A-Za-z0-9_.~:\\/-]+$/.test(text) ? text : null;
}

/** `line` run in `folder` on the far side, and not at all when that folder cannot be entered. */
export function lineInFolder(line: string, folder: string | undefined, prompt: string): string {
  if (!folder || folder === '~') return line;
  const text = prompt.trim();
  if (/^PS [A-Za-z]:\\/.test(text) || /^PS\s/.test(text)) return `Set-Location '${folder}'; if ($?) { ${line} }`;
  if (/[A-Za-z]:\\[^>]*>$/.test(text)) return `cd /d "${folder}" && (${line})`;
  return `cd ${/^[A-Za-z]:\\/.test(folder) ? `'${folder}'` : folder} && { ${line}; }`;
}

/** The step into `folder` by itself, for a shell that comes back with nothing to run. Null where there is none to take. */
export function stepInto(folder: string | undefined, prompt: string): string | null {
  if (!folder || folder === '~') return null;
  const text = prompt.trim();
  if (/^PS [A-Za-z]:\\/.test(text) || /^PS\s/.test(text)) return `Set-Location '${folder}'`;
  if (/[A-Za-z]:\\[^>]*>$/.test(text)) return `cd /d "${folder}"`;
  return `cd ${/^[A-Za-z]:\\/.test(folder) ? `'${folder}'` : folder}`;
}

const CONVERSATION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isConversationId = (id: string | undefined): id is string => !!id && CONVERSATION_ID.test(id);

/**
 * What starts an agent on another computer so that its conversation is known. Claude Code takes the id of a new
 * conversation and goes back to one by its id: the terminal then comes back into that very conversation, not into
 * whichever was held last in that folder. The other CLIs go on with the last one. `shared` is for a folder where
 * another tile already goes on with the last one: this tile is given the CLI's own list to pick from.
 */
export function remoteAgentStart(cliId: string | undefined, fresh: string | null, options: {
  template?: string; resume?: boolean; conversation?: string; shared?: boolean; newId?: () => string;
} = {}): { command: string | null; fallback?: string; conversation?: string; continuing?: boolean } {
  if (!fresh) return { command: null };
  const starts = cliId === 'claude' && options.newId ? options.newId() : undefined;
  const begin = (id: string | undefined) => (id ? `${fresh} --session-id ${id}` : fresh);
  if (!options.resume) return { command: begin(starts), ...(starts ? { conversation: starts } : {}) };
  if (cliId === 'claude' && isConversationId(options.conversation)) {
    // It is not there when nothing was ever said in it: then it begins now, under the same id.
    return { command: `${fresh} --resume ${options.conversation}`, fallback: begin(options.conversation), conversation: options.conversation };
  }
  const list = options.shared ? (cliId === 'claude' ? `${fresh} --resume` : cliId === 'codex' ? `${fresh} resume` : null) : null;
  if (options.shared) return list ? { command: list, fallback: fresh } : { command: fresh };
  const continued = continuedAgentLine(fresh, options.template);
  return continued ? { command: continued, fallback: fresh, continuing: true } : { command: fresh };
}

export function computerId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'computer';
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * How a CLI goes on with its last conversation in the folder it is started in, from its own template: the fresh
 * command with one word of its own and flags after it (`claude --continue`, `codex resume --last`). Null for a
 * template of any other shape: nothing else is typed on another computer.
 */
export function continuedAgentLine(fresh: string | null | undefined, template: string | undefined): string | null {
  if (!fresh || !template || !/^\{command\}(?: [a-z][a-z-]*)?(?: --?[A-Za-z][A-Za-z-]*)+$/.test(template)) return null;
  return template.replace('{command}', fresh);
}

export function isPasswordQuestion(line: string): boolean {
  const text = line.trim();
  return text.length < 400 && (/password:$/i.test(text) || /^Enter passphrase for .{1,300}:$/i.test(text));
}

export function isQuestion(line: string): boolean {
  const text = line.trim();
  return /[:?]$/.test(text) || /\(yes\/no/i.test(text);
}

export function remoteCommandLine(command: string, env: Record<string, string> | undefined, prompt: string, fallback?: string): string {
  const pairs = Object.entries(env ?? {}).filter(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && /^[A-Za-z0-9_.,:/=-]*$/.test(v));
  const text = prompt.trim();
  const powershell = /^PS [A-Za-z]:\\/.test(text) || /^PS\s/.test(text);
  const line = !fallback ? command : powershell ? `${command}; if (-not $?) { ${fallback} }` : `${command} || ${fallback}`;
  if (!pairs.length) return line;
  if (powershell) return `${pairs.map(([k, v]) => `$env:${k}='${v}'`).join('; ')}; ${line}`;
  if (/[A-Za-z]:\\[^>]*>$/.test(text)) return `${pairs.map(([k, v]) => `set "${k}=${v}"`).join(' && ')} && ${line}`;
  return `${pairs.map(([k, v]) => `${k}=${v}`).join(' ')} ${line}`;
}
