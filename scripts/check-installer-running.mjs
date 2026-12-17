// The installer over a SpaleStudio that is running, for real: the installer.nsi the last `cargo tauri build` wrote is
// compiled again under another name, with a small stand-in as the program, and run while that program has the same kind
// of processes as SpaleStudio. Each agent keeps a `SpaleStudio.exe --mcp-memory` of its own, so closing SpaleStudio
// closes several processes at once, some of them by themselves in the middle of it.
//
//   cargo tauri build            (from src-tauri, as for a release)
//   node scripts/check-installer-running.mjs [path of another installer.nsi]
//
// Touches neither the installed SpaleStudio nor its data: name, folder and registry keys are the stand-in's own.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const NAME = 'SpaleInstallerCheck';
const ROUNDS = 10; // the fault showed itself about once in seven
const root = path.resolve(import.meta.dirname, '..');
const given = process.argv[2];
const source = path.resolve(given ?? path.join(root, 'src-tauri/target/release/nsis/x64/installer.nsi'));
const makensis = path.join(process.env.LOCALAPPDATA, 'tauri/NSIS/makensis.exe');
const dir = mkdtempSync(path.join(tmpdir(), 'spale-installer-'));
const target = path.join(dir, 'installed');
const exe = path.join(target, `${NAME}.exe`);
const key = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** As SpaleStudio is built: a window that closes when it is asked to, and copies of the same program without a window or
 *  a console, one for each agent, that end by themselves a moment after it. That moment is what made the installer say
 *  "Failed to kill SpaleStudio": Windows had them on its list as running and then found some of them gone. */
const PROGRAM = `
using System; using System.Diagnostics; using System.Drawing; using System.Threading; using System.Windows.Forms;
class StandIn : Form {
  [STAThread] static void Main(string[] args) {
    if (args[0] == "memory") { Console.OpenStandardInput().CopyTo(System.IO.Stream.Null); Thread.Sleep(int.Parse(args[1])); return; }
    for (var i = 0; i < int.Parse(args[1]); i++)
      Process.Start(new ProcessStartInfo(Application.ExecutablePath, "memory " + 8 * i) { UseShellExecute = false, RedirectStandardInput = true });
    Application.Run(new StandIn { Text = "${NAME}", StartPosition = FormStartPosition.Manual, Location = new Point(-32000, -32000), ShowInTaskbar = false });
  }
}`;
let built;
function standIn() {
  if (built) return built;
  const code = path.join(dir, 'stand-in.cs');
  writeFileSync(code, PROGRAM);
  built = path.join(dir, 'stand-in.exe');
  execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:winexe', `/out:${built}`, code], { stdio: 'inherit' });
  return built;
}

/** The generated script for the stand-in, in a given version. Its own language files and utils stay beside it. */
function compile(version) {
  let text = readFileSync(source, 'utf8');
  const define = (name, value) => {
    const line = new RegExp(`^!define ${name} ".*"$`, 'm');
    assert.match(text, line, `${source} has no ${name}`);
    text = text.replace(line, () => `!define ${name} "${value}"`);
  };
  mkdirSync(path.join(dir, version));
  const program = path.join(dir, version, `${NAME}.exe`); // the installer keeps the file's own name
  writeFileSync(program, Buffer.concat([readFileSync(standIn()), Buffer.from(version)])); // told apart by what stands at its end
  const out = path.join(dir, `setup-${version}.exe`);
  for (const [name, value] of Object.entries({
    PRODUCTNAME: NAME, MAINBINARYNAME: NAME, BUNDLEID: 'com.spalestudio.installer-check', MANUFACTURER: NAME,
    VERSION: version, VERSIONWITHBUILD: `${version}.0`, MAINBINARYSRCPATH: program, OUTFILE: out,
  })) define(name, value);
  text = text.replace('SetCompressor /SOLID "lzma"', 'SetCompress off');
  const script = path.join(path.dirname(source), `check-${version}.nsi`);
  writeFileSync(script, text);
  try { execFileSync(makensis, ['/INPUTCHARSET', 'UTF8', '/V1', script], { stdio: 'inherit' }); } finally { rmSync(script, { force: true }); }
  return out;
}

const version = () => readFileSync(exe).subarray(-5).toString();
const running = () => spawnSync('tasklist.exe', ['/FI', `IMAGENAME eq ${NAME}.exe`, '/NH', '/FO', 'CSV'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes(NAME)).length;
const install = (setup, ...switches) => new Promise((done) => {
  const child = spawn(setup, [...switches, '/NS', `/D=${target}`], { windowsVerbatimArguments: true, stdio: 'ignore' });
  child.on('exit', (code) => done(code));
});

/** SpaleStudio with `inside` agents, whose memory ends with it, and one agent outside of it, which starts its memory again. */
async function open(inside) {
  const studio = spawn(exe, ['studio', String(inside)], { stdio: 'ignore' });
  let over = false, server;
  const again = () => { if (over) return; try { server = spawn(exe, ['memory', '0'], { stdio: ['pipe', 'ignore', 'ignore'] }); server.on('error', () => setTimeout(again, 50)); server.on('exit', () => setTimeout(again, 50)); } catch { setTimeout(again, 50); } };
  again();
  for (let i = 0; i < 100 && running() < inside + 2; i++) await wait(100);
  assert.equal(running(), inside + 2, 'the stand-in did not start');
  return () => { over = true; server?.kill(); studio.kill(); };
}

let failed = 0;
try {
  assert.ok(existsSync(makensis), 'NSIS is not here yet: run `cargo tauri build` once');
  const [older, newer] = [compile('1.0.1'), compile('1.0.2')];
  assert.equal(await install(older, '/S'), 0);
  assert.equal(version(), '1.0.1');
  for (const [what, switches] of [['passive, as "Restart and update" runs it', ['/P', '/UPDATE']], ['silent', ['/S']]]) {
    for (let round = 1; round <= ROUNDS; round++) {
      const setup = version() === '1.0.1' ? newer : older;
      const want = setup === newer ? '1.0.2' : '1.0.1';
      const close = await open(8);
      const began = Date.now();
      const code = await Promise.race([install(setup, ...switches), wait(60_000).then(() => 'still running after a minute')]);
      close();
      const ok = code === 0 && version() === want;
      if (!ok) failed++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}, round ${round}: code ${code}, ${version()} there, wanted ${want}, ${((Date.now() - began) / 1000).toFixed(1)} s`);
      for (let i = 0; i < 50 && running(); i++) await wait(100);
      if (!ok) spawnSync('taskkill.exe', ['/IM', `setup-${want}.exe`, '/F'], { stdio: 'ignore' });
    }
  }
  assert.ok(!existsSync(`${exe}.old`), 'the program set aside was left behind');
} finally {
  if (existsSync(path.join(target, 'uninstall.exe'))) spawnSync(path.join(target, 'uninstall.exe'), ['/S', `_?=${target}`], { windowsVerbatimArguments: true });
  spawnSync('reg.exe', ['delete', key, '/f'], { stdio: 'ignore' });
  spawnSync('reg.exe', ['delete', `HKCU\\Software\\${NAME}`, '/f'], { stdio: 'ignore' });
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
process.exitCode = failed ? 1 : 0;
