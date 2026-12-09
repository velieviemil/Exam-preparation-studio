#!/usr/bin/env node
// Small helper so the version and the site address live in one place each.
//
//   node tools/site.mjs version 1.2            -> bumps APP_VERSION and every ?v= stamp
//   node tools/site.mjs domain https://example.az/   -> rewrites canonical / og / sitemap URLs
//
// Run it from the repo root, then commit.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const [cmd, value] = process.argv.slice(2);
const edit = (file, fn) => {
  const before = readFileSync(file, 'utf8');
  const after = fn(before);
  if (after !== before) { writeFileSync(file, after); console.log('updated', file); }
};

if (cmd === 'version' && /^\d+(\.\d+)*$/.test(value || '')) {
  edit('index.html', s => s
    .replace(/const APP_VERSION = '[^']+'/, `const APP_VERSION = '${value}'`)
    .replace(/\?v=[\d.]+/g, `?v=${value}`));
} else if (cmd === 'domain' && /^https:\/\/.+\/$/.test(value || '')) {
  // The current address is whatever the canonical link says; replace it everywhere.
  const current = readFileSync('index.html', 'utf8').match(/<link rel="canonical" href="([^"]+)"/)[1];
  for (const f of ['index.html', 'robots.txt']) {
    edit(f, s => s.split(current).join(value));
  }
} else {
  console.log('Usage:\n  node tools/site.mjs version 1.2\n  node tools/site.mjs domain https://example.az/   (with trailing slash)');
  process.exit(1);
}

// Content pages and sitemap.xml carry the version and the site address too.
spawnSync(process.execPath, ['tools/build-pages.mjs'], { stdio: 'inherit' });
