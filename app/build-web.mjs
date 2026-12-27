// Copies the website into app/www, which Capacitor packs into the Android and iOS apps.
// The games need no build step, so this is a plain copy of the files the site serves.
// Run with: node build-web.mjs

import { cpSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..');
const out = join(here, 'www');

// Folders and files of the repository that are not part of the site.
const SKIP = new Set(['app', 'tests', '.github', '.git', 'node_modules', 'README.md', 'database.rules.json',
  'firebase.json', '.firebaserc', '.gitignore', '.nojekyll', 'CARDS.md', 'build']);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of readdirSync(site)) {
  if (SKIP.has(name)) continue;
  cpSync(join(site, name), join(out, name), {
    recursive: true,
    filter: (src) => !src.split(/[\\/]/).some((p) => SKIP.has(p)) && !src.endsWith('.md'),
  });
}
console.log('Copied the site into', out);
