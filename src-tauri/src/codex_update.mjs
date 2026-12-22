import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
const exec = promisify(execFile);
export const CHECK_MS = 6 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
const INSTALL_MS = 10 * 60_000;
const version = value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value) ? value : null;
export function newer(a, b) {
  if (!version(a) || !version(b)) return false;
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
const read = async file => { try { const s = await fs.readFile(file, 'utf8'); return s.length < 32_768 ? JSON.parse(s) : {}; } catch { return {}; } };
const exists = async file => { try { return (await fs.stat(file)).isFile(); } catch { return false; } };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function atomic(file, value, rename = fs.rename) {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(tmp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value) + '\n'); }
    finally { await handle.close(); }
    for (let attempt = 0; ; attempt++) {
      try { await rename(tmp, file); return; }
      catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt === 7) throw error;
        await pause(Math.min(25 * 2 ** attempt, 250));
      }
    }
  } finally { await fs.unlink(tmp).catch(() => {}); }
}
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
async function lock(root, wait) {
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, 'update.lock');
  const until = Date.now() + 3 * INSTALL_MS + 5 * 60_000;
  for (;;) {
    try {
      const fd = await fs.open(file, 'wx');
      await fd.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }));
      return async () => { await fd.close(); await fs.unlink(file).catch(() => {}); };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const owner = await read(file);
      const age = Date.now() - (await fs.stat(file).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs;
      if ((owner.pid && !alive(owner.pid)) || (!owner.pid && age > 10_000)) {
        await fs.unlink(file).catch(() => {}); continue;
      }
      if (!wait) return null;
      if (Date.now() >= until) throw Error('Codex update is still running. Retry the launch when it finishes.');
      await pause(100);
    }
  }
}
export async function invocation(found, node = process.execPath) {
  if (/\.exe$/i.test(found) || (process.platform !== 'win32' && !/\.(cmd|ps1|bat)$/i.test(found))) {
    return { file: found, args: [] };
  }
  let dir = path.dirname(found);
  for (let i = 0; i < 4; i++, dir = path.dirname(dir)) {
    for (const entry of [path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'), path.join(dir, '@openai', 'codex', 'bin', 'codex.js')]) {
      if (await exists(entry)) return { file: node, args: [entry] };
    }
  }
  throw Error('The Codex launcher has no readable package. Reinstall Codex from Agents.');
}
async function declaredVersion(found) {
  try {
    const call = await invocation(found);
    const entry = call.args.find(arg => arg.endsWith('codex.js'));
    if (!entry) return null;
    const manifest = await read(path.join(path.dirname(path.dirname(entry)), 'package.json'));
    return manifest.name === '@openai/codex' ? version(manifest.version) : null;
  } catch { return null; }
}
async function fingerprint(found, call) {
  const files = [...new Set([found, ...call.args.filter(s => path.isAbsolute(s))])];
  if (call.args[0]?.endsWith('codex.js')) {
    const root = path.dirname(path.dirname(call.args[0]));
    files.push(path.join(root, 'package.json'));
    const platform = `codex-${process.platform}-${process.arch}`;
    const triple = process.platform === 'win32' ? `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc`
      : process.platform === 'darwin' ? `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`
      : `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-unknown-linux-musl`;
    const vendors = [path.join(root, 'vendor'), ...[path.join(root, 'node_modules', '@openai'), path.dirname(root)].map(base => {
      files.push(path.join(base, platform, 'package.json'));
      return path.join(base, platform, 'vendor');
    })];
    for (const vendor of vendors) {
      for (const directory of ['bin', 'codex']) {
        files.push(path.join(vendor, triple, directory, process.platform === 'win32' ? 'codex.exe' : 'codex'));
      }
      files.push(path.join(vendor, triple, 'bin', process.platform === 'win32' ? 'codex-code-mode-host.exe' : 'codex-code-mode-host'));
    }
  }
  return JSON.stringify(await Promise.all(files.map(async f => {
    const stat = await fs.stat(f).catch(() => null);
    return [f, stat?.size, stat?.mtimeMs];
  })));
}

export const NPM_FRESH_ARGS = ['--prefer-online', '--prefer-offline=false', '--offline=false'];
const npmPackage = value => typeof value === 'string' && /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(value);
const npmVersion = value => typeof value === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value);
export async function lookupNpmRelease(packageName, target, request = fetch) {
  if (!npmPackage(packageName) || !(target === 'latest' || npmVersion(target))) throw Error('Invalid npm release request');
  const response = await request(`https://registry.npmjs.org/${encodeURIComponent(packageName)}/${encodeURIComponent(target)}`, {
    signal: AbortSignal.timeout(15_000), redirect: 'error', cache: 'no-store', headers: { 'Cache-Control': 'no-cache' },
  });
  if (response.status === 404) throw Object.assign(Error(`${packageName}@${target} is not published on npm yet. Retry after the publisher makes this release available.`), { code: 'ERELEASEUNAVAILABLE' });
  if (!response.ok) throw Error(`${packageName} package lookup returned ${response.status}. Check the connection and retry.`);
  const body = await response.text();
  if (body.length > 128 * 1024) throw Error('npm package response is too large');
  const manifest = JSON.parse(body);
  if (manifest.name !== packageName || !npmVersion(manifest.version) || (target !== 'latest' && manifest.version !== target)) throw Error('npm returned mismatched package metadata');
  return manifest;
}
const isNpmTargetError = error => /\bETARGET\b|No matching version found/i.test(String(error.stderr || error.message || error));
export async function installNpmPackage({ packageName, target, prefix, npm, cache, run, timeout = INSTALL_MS }) {
  if (!npmPackage(packageName) || !npmVersion(target)) throw Error('Invalid npm install target');
  const args = [npm, 'install', '--global', '--prefix', prefix, `${packageName}@${target}`, '--ignore-scripts', '--include=optional', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org', ...NPM_FRESH_ARGS, '--cache', cache];
  try { return await run(process.execPath, args, timeout); }
  catch (error) {
    if (!isNpmTargetError(error)) throw error;
    const retry = [...args]; retry[retry.length - 1] = path.join(prefix, '.npm-retry-cache');
    try { return await run(process.execPath, retry, timeout); }
    catch (retryError) {
      if (isNpmTargetError(retryError)) throw Error(`${packageName}@${target} is not available from npm after a fresh lookup. Retry after the publisher finishes publishing the release.`);
      throw retryError;
    }
  }
}

export async function prefetchNative({ target, root, npm, run, report, request = fetch }) {
  const platform = `${process.platform}-${process.arch}`;
  if (!['win32-x64', 'win32-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64'].includes(platform)) return;
  const registry = 'https://registry.npmjs.org';
  const manifest = await lookupNpmRelease('@openai/codex', `${target}-${platform}`, request), expected = manifest.dist?.integrity;
  const url = new URL(manifest.dist?.tarball);
  if (manifest.name !== '@openai/codex' || manifest.version !== `${target}-${platform}` ||
      url.origin !== registry || !url.pathname.startsWith('/@openai/codex/-/') ||
      !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(expected || '')) throw Error('Codex package metadata could not be verified');
  const response = await request(url.href, { signal: AbortSignal.timeout(INSTALL_MS), redirect: 'error' });
  if (!response.ok || !response.body) throw Error(`Codex download returned ${response.status}`);
  const length = Number(response.headers.get('content-length'));
  const total = Number.isSafeInteger(length) && length > 0 ? length : null;
  const maximum = 1024 * 1024 * 1024;
  if (total && total > maximum) throw Error('Codex download is too large');
  const directory = path.join(root, 'downloads');
  await fs.mkdir(directory, { recursive: true });
  const archive = path.join(directory, `${target}-${platform}-${randomUUID()}.tgz`);
  const file = await fs.open(archive, 'wx', 0o600), digest = createHash('sha512');
  let received = 0, lastProgress = -1, lastReport = 0;
  const progress = async force => {
    const percent = total ? Math.min(99, Math.floor(received * 100 / total)) : null;
    if (force || percent !== lastProgress || Date.now() - lastReport >= 1000) {
      await report({ state: 'updating', phase: 'downloading', progress: percent, progressKind: total ? 'bytes' : null,
        downloadedBytes: received, totalBytes: total, message: `Downloading Codex ${target}` });
      lastProgress = percent; lastReport = Date.now();
    }
  };
  try {
    await progress(true);
    for await (const chunk of response.body) {
      received += chunk.length;
      if (received > maximum || (total && received > total)) throw Error('Codex download exceeded its expected size');
      digest.update(chunk); await file.writeFile(chunk); await progress(false);
    }
    if ((total && received !== total) || `sha512-${digest.digest('base64')}` !== expected) throw Error('Codex download integrity verification failed');
    await file.close();
    await report({ state: 'updating', phase: 'downloading', progress: 100, progressKind: 'bytes', downloadedBytes: received, totalBytes: total || received, message: `Codex ${target} downloaded` });
    await report({ state: 'updating', phase: 'installing', progress: null, progressKind: null, message: `Installing Codex ${target}` });
    await run(process.execPath, [npm, 'cache', 'add', archive, '--cache', path.join(root, 'npm-cache'), '--ignore-scripts', '--no-audit', '--no-fund'], INSTALL_MS);
  } finally {
    await file.close().catch(() => {});
    await fs.unlink(archive).catch(() => {});
  }
}

const diagnostic = error => error.killed || error.name === 'TimeoutError'
  ? 'The Codex download or installation timed out. Check the connection and retry.'
  : String(error.stderr || error.message || error).replace(/\s+/g, ' ').trim().slice(0, 1000);
function failure(message, errorCode, installed) {
  return Object.assign(Error(message), { errorCode, installed: Boolean(installed) });
}
export class CodexUpdater {
  constructor({ root, found, npm, codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), now = Date.now, run, fetchLatest, verifyRelease, prefetch = prefetchNative, write = atomic } = {}) {
    this.root = root; this.found = found; this.npm = npm; this.codexHome = codexHome; this.now = now;
    this.prefetch = prefetch; this.write = write;
    this.run = run || ((file, args, timeout = 15_000) => exec(file, args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024, env: { ...process.env, npm_config_update_notifier: 'false' } }));
    this.fetchLatest = fetchLatest || (async () => (await lookupNpmRelease('@openai/codex', 'latest')).version);
    this.verifyRelease = verifyRelease || (target => lookupNpmRelease('@openai/codex', target));
  }
  async report(value) {
    this.progress = { agent: 'codex', installed: false, progress: null, progressKind: null, ...this.progress, ...value, updatedAt: Date.now() };
    try { await this.write(path.join(this.root, 'progress.json'), this.progress); }
    catch (error) { this.progressPersistenceError = diagnostic(error); }
  }
  async refresh() {
    const unlock = await lock(this.root, false); if (!unlock) return;
    const file = path.join(this.root, 'state.json');
    try {
      const state = await read(file), now = this.now();
      if (Number.isFinite(state.checkedAt) && now >= state.checkedAt && now - state.checkedAt < CHECK_MS) return;
      state.checkedAt = now; await this.write(file, state);
    } finally { await unlock(); }
    let latest;
    try { latest = version(await this.fetchLatest()); } catch { return; }
    if (!latest) return;
    const finish = await lock(this.root, true);
    try { const state = await read(file); state.latest = latest; await this.write(file, state); }
    finally { await finish(); }
  }
  async update() {
    const latest = version(await this.fetchLatest());
    if (!latest) throw Error('Codex update discovery returned no valid version.');
    const file = path.join(this.root, 'state.json'), unlock = await lock(this.root, true);
    try {
      const state = await read(file);
      state.latest = latest; state.checkedAt = this.now(); delete state.failure;
      await this.write(file, state);
    } finally { await unlock(); }
    return await this.prepare();
  }
  async installed(found, state) {
    const call = await invocation(found), key = await fingerprint(found, call);
    const bad = state.unusable?.[found];
    if (bad?.key === key) throw Error(bad.message);
    const cached = state.verified?.[found];
    if (cached?.key === key && version(cached.version)) return cached.version;
    let result;
    try { result = await this.run(call.file, [...call.args, '--version']); }
    catch (e) {
      state.unusable = { ...(state.unusable || {}), [found]: { key, message: String(e.message).slice(0, 1000) } };
      throw e;
    }
    const installed = version(String(result.stdout).match(/(?:codex-cli\s+)?(\d+\.\d+\.\d+)(?:\s|$)/)?.[1]);
    if (!installed) throw Error('Codex did not report a valid installed version.');
    state.verified = { ...(state.verified || {}), [found]: { key, version: installed } };
    return installed;
  }
  async prepare() {
    const unlock = await lock(this.root, true);
    try {
      this.progress = undefined;
      await this.report({ state: 'checking', phase: 'checking', message: 'Checking installed Codex' });
      const stateFile = path.join(this.root, 'state.json'), state = await read(stateFile);
      let found = this.found, installed = null;
      try { installed = await this.installed(found, state); } catch { }
      const managed = state.managed;
      if (managed && version(managed.version) && (!installed || newer(managed.version, installed))) {
        const directory = managed.directory && new RegExp('^' + managed.version.replaceAll('.', '\\.') + '-[a-f0-9-]{36}$').test(managed.directory)
          ? managed.directory : managed.version;
        const prefix = path.join(this.root, 'versions', directory);
        const candidate = process.platform === 'win32' ? path.join(prefix, 'codex.cmd') : path.join(prefix, 'bin', 'codex');
        if (await exists(candidate)) {
          try {
            const actual = await this.installed(candidate, state);
            if (actual === managed.version) { found = candidate; installed = actual; }
          } catch { }
        }
      }
      await this.report({ installed: Boolean(installed), version: installed || undefined });
      const nativeCache = await read(path.join(this.codexHome, 'version.json'));
      const targets = [state.latest, nativeCache.latest_version, state.managed?.version, await declaredVersion(this.found)].filter(version);
      let target = targets.reduce((best, next) => newer(next, best) ? next : best, installed || '0.0.0');
      if (!installed && target === '0.0.0') {
        if (state.repairDiscoveryRetryAt > this.now()) throw Error('Codex repair is waiting for update discovery to become available. Retry in a few minutes.');
        try {
          target = version(await this.fetchLatest());
          if (!target) throw Error('Codex update discovery returned no valid version.');
          state.latest = target; state.checkedAt = this.now(); delete state.repairDiscoveryRetryAt;
        } catch (error) {
          state.repairDiscoveryRetryAt = this.now() + RETRY_MS;
          await this.write(stateFile, state);
          throw Error('The installed Codex is incomplete and its repair version could not be discovered. ' + String(error.message).slice(0, 500));
        }
      }
      if (installed && !newer(target, installed)) {
        await this.write(stateFile, state);
        await this.report({ state: 'ready', phase: 'ready', progress: 100, progressKind: 'steps', version: installed, message: `Codex ${installed} is ready` });
        return { path: found, version: installed, updated: false };
      }
      const continueInstalled = async () => {
        if (!installed || await this.installed(found, state) !== installed) throw Error('The previous Codex installation is no longer usable. Retry its repair.');
        const warning = `Codex ${target} could not be installed: ${state.failure.reason} Continuing with verified Codex ${installed}. Retry the update after ${new Date(state.failure.retryAt).toLocaleTimeString()}.`;
        await this.write(stateFile, state);
        await this.report({ state: 'ready', phase: 'ready', progress: 100, progressKind: 'steps', installed: true, version: installed, message: warning });
        return { path: found, version: installed, updated: false, warning };
      };
      const staleCacheFailure = state.failure?.policy !== 2 && isNpmTargetError(state.failure?.reason || '');
      if (state.failure?.target === target && this.now() < state.failure.retryAt && !staleCacheFailure) {
        if (installed) return await continueInstalled();
        throw failure(`Codex ${target} update is pending after a failed attempt. ${state.failure.reason || 'The previous package download or installation did not complete.'} Retry after ${new Date(state.failure.retryAt).toLocaleTimeString()}. ${installed ? `Codex ${installed} is still installed.` : 'The existing Codex installation needs repair.'} Your sessions are unchanged.`, 'update-pending', installed);
      }
      try {
        await this.report({ state: 'updating', phase: 'checking', version: target, progress: null, progressKind: null, message: `Preparing Codex ${target} update` });
        if (!this.npm || !await exists(this.npm)) throw Error('npm is required to prepare the detected Codex update. Install Node.js, then retry.');
        await this.verifyRelease(target);
        const directory = `${target}-${randomUUID()}`;
        const prefix = path.join(this.root, 'versions', directory);
        await fs.mkdir(prefix, { recursive: true });
        await this.prefetch({ target, root: this.root, npm: this.npm, run: this.run, report: value => this.report(value) });
        await this.report({ state: 'updating', phase: 'installing', progress: null, progressKind: null, message: `Installing Codex ${target}` });
        await installNpmPackage({ packageName: '@openai/codex', target, prefix, npm: this.npm, cache: path.join(this.root, 'npm-cache'), run: this.run });
        await this.report({ state: 'updating', phase: 'verifying', progress: null, progressKind: null, message: `Verifying Codex ${target}` });
        const candidate = process.platform === 'win32' ? path.join(prefix, 'codex.cmd') : path.join(prefix, 'bin', 'codex');
        delete state.verified?.[candidate];
        delete state.unusable?.[candidate];
        const actual = await this.installed(candidate, state);
        if (actual !== target) throw Error(`Codex update returned ${actual}, expected ${target}`);
        state.managed = { version: target, directory }; delete state.failure;
        await this.write(stateFile, state);
        await this.report({ state: 'ready', phase: 'ready', progress: 100, progressKind: 'steps', installed: true, version: actual, message: `Codex ${actual} is ready` });
        return { path: candidate, version: actual, updated: true };
      } catch (e) {
        const reason = diagnostic(e);
        state.failure = { target, retryAt: this.now() + RETRY_MS, reason, policy: 2 };
        await this.write(stateFile, state);
        if (installed) return await continueInstalled();
        throw failure(`Could not update Codex to ${target}: ${reason}. ${installed ? `Codex ${installed} is still installed. ` : ''}Existing installations and conversations were kept.`, installed ? 'update-failed' : 'installation-broken', installed);
      }
    } catch (error) {
      error.errorCode ||= this.progress?.installed ? 'update-failed' : 'installation-broken';
      error.installed ??= Boolean(this.progress?.installed);
      await this.report({ state: 'failed', phase: 'failed', progress: null, progressKind: null, message: error.message, errorCode: error.errorCode });
      throw error;
    } finally { await unlock(); }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [mode, root, found, npm] = process.argv.slice(2);
  try {
    if (!root || !['refresh', 'prepare', 'update'].includes(mode)) throw Error('Invalid Codex update request');
    const updater = new CodexUpdater({ root, found, npm });
    const result = await updater[mode]();
    console.log(JSON.stringify(result || { ok: true }));
  } catch (e) { console.log(JSON.stringify({ error: e.message, errorCode: e.errorCode || 'update-failed', installed: e.installed })); process.exitCode = 1; }
}
