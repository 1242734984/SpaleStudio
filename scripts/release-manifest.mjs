// Makes `latest.json` next to an installer: what SpaleStudio reads to find and check a newer version of itself
// (src-tauri/src/app_update.rs). Every release on GitHub needs it as an asset beside its installer:
//
//   node scripts/release-manifest.mjs <installer> <notes.md>
//   gh release create v1.2.3 <installer> <folder>/latest.json --title "SpaleStudio 1.2.3" --notes-file <notes.md>
//
// The notes a person sees in the app are the list items ("- …") of the release notes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** What `latest.json` holds. Throws when the installer is not the one of `version`. */
export function releaseManifest({ name, bytes, notes, version, published }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a version: ${version}`);
  if (name !== `SpaleStudio_${version}_x64-setup.exe`) throw new Error(`${name} is not the installer of ${version}.`);
  const items = [];
  for (const line of notes.split(/\r?\n/)) {
    const item = /^[-*]\s+(.+)$/.exec(line);
    if (item) items.push(item[1]);
    else if (items.length && /^\s{2,}\S/.test(line)) items[items.length - 1] += ' ' + line.trim();
  }
  const plain = items.map(item => item.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|`/g, '').trim()).filter(Boolean);
  if (!plain.length) throw new Error('The release notes have no list of what is new.');
  return {
    v: 1, version, published, notes: plain,
    installer: { name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [installer, notes] = process.argv.slice(2);
  if (!installer || !notes) { console.error('node scripts/release-manifest.mjs <installer> <notes.md>'); process.exit(1); }
  const { version } = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf8'));
  const manifest = releaseManifest({
    name: path.basename(installer), bytes: readFileSync(installer), notes: readFileSync(notes, 'utf8'), version,
    published: new Date().toISOString().slice(0, 10),
  });
  const to = path.join(path.dirname(installer), 'latest.json');
  writeFileSync(to, JSON.stringify(manifest, null, 1) + '\n');
  console.log(`${to}\n${version}, ${manifest.installer.size} bytes, ${manifest.installer.sha256}, ${manifest.notes.length} notes`);
}
