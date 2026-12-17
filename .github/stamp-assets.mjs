// Deploy step: give every local script and stylesheet link a ?v=<commit> stamp,
// so after a deploy the browser fetches the new files together instead of mixing
// fresh pages with cached old modules (which made the old lobby come and go).
// Runs on the CI copy only; the files in the repo stay unstamped.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const v = (process.argv[2] || Date.now().toString(36)).slice(0, 12);
const SKIP = new Set(['.git', '.github', 'node_modules', 'tests']);
const local = (u) => !/^(?:[a-z]+:|\/\/|#)/i.test(u) && !u.includes('?');

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    if (SKIP.has(f)) continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (['.html', '.js', '.mjs'].includes(extname(f))) out.push(p);
  }
  return out;
}

let n = 0;
for (const file of walk('.')) {
  const src = readFileSync(file, 'utf8');
  let out;
  if (file.endsWith('.html')) {
    out = src.replace(/\b(src|href)="([^"]+\.(?:js|mjs|css))"/g, (m, a, u) => (local(u) ? `${a}="${u}?v=${v}"` : m));
  } else {
    out = src.replace(/(\bfrom\s*|\bimport\s*)(['"])(\.{1,2}\/[^'"]+\.m?js)\2/g, (m, k, q, u) => (local(u) ? `${k}${q}${u}?v=${v}${q}` : m));
  }
  if (out !== src) { writeFileSync(file, out); n++; }
}
console.log(`Stamped ${n} files with ?v=${v}`);
