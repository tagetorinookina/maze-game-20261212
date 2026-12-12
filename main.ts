// main.ts — deterministic build step (Node 22, standard library only).
// Copies game/ and screenshots/ into the output directory and writes
// dossier.json via the vendored makefun kit helper. Running it twice
// produces byte-identical output: entries are sorted, no timestamps,
// no absolute paths are embedded.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const root = dirname(fileURLToPath(import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

/** Recursively list files under dir as sorted relative paths. */
function listFiles(dir: string, prefix = ''): string[] {
  const entries = readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...listFiles(join(dir, entry.name), rel));
    else if (entry.isFile()) files.push(rel);
  }
  return files;
}

/** Replace out/<name> with a fresh copy of root/<name>, file by sorted file. */
function copyTree(name: string): number {
  const source = join(root, name);
  const target = join(out, name);
  if (!existsSync(source)) throw new Error(`missing required directory: ${name}/`);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const files = listFiles(source);
  for (const rel of files) {
    const destination = join(target, rel);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(source, rel), destination);
    // Preserve nothing time-based: content bytes are the whole contract.
    if (statSync(destination).size !== statSync(join(source, rel)).size) {
      throw new Error(`copy size mismatch: ${name}/${rel}`);
    }
  }
  return files.length;
}

mkdirSync(out, { recursive: true });
const gameFiles = copyTree('game');
const shotFiles = copyTree('screenshots');

const dossier = await buildDossier(out, caps);
// buildDossier returns the exact dossier.json bytes (Buffer/Uint8Array) or
// a string. Write it verbatim — no newline or reformatting — because the
// gate compares the file byte-for-byte against a fresh buildDossier run.
if (dossier instanceof Uint8Array) {
  writeFileSync(join(out, 'dossier.json'), dossier);
} else if (typeof dossier === 'string') {
  writeFileSync(join(out, 'dossier.json'), dossier);
} else {
  throw new Error(
    `buildDossier returned unexpected type: ${dossier === null ? 'null' : typeof dossier}`,
  );
}

console.log(`copied ${gameFiles} game files, ${shotFiles} screenshots -> ${out}`);
console.log('wrote dossier.json');
