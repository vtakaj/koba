// koba-init
// Places the koba templates in the current project. Existing files are not overwritten.
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PLUGIN_ROOT } from './lib.mjs';

const templates = join(PLUGIN_ROOT, 'templates');
const dir = process.cwd();

function walk(d) {
  return readdirSync(d).flatMap((name) => {
    const full = join(d, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

for (const src of walk(templates)) {
  const rel = relative(templates, src);
  if (rel === 'CLAUDE.fragment.md') continue;
  const dest = join(dir, rel);
  if (existsSync(dest)) {
    console.log(`kept:     ${rel}`);
    continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest);
  console.log(`created:  ${rel}`);
}

const marker = '<!-- koba -->';
const claudeMd = join(dir, 'CLAUDE.md');
const current = existsSync(claudeMd) ? readFileSync(claudeMd, 'utf8') : '';
if (!current.includes(marker)) {
  appendFileSync(claudeMd, (current && !current.endsWith('\n\n') ? '\n' : '') + readFileSync(join(templates, 'CLAUDE.fragment.md'), 'utf8'));
  console.log('appended: CLAUDE.md');
}

const gitignore = join(dir, '.gitignore');
const ignored = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
if (!ignored.split('\n').includes('.koba/run/')) {
  appendFileSync(gitignore, (ignored && !ignored.endsWith('\n') ? '\n' : '') + '.koba/run/\n');
  console.log('appended: .gitignore');
}

console.log('\nNext: write this project\'s verification (lint, types, tests, build, E2E) in .koba/verify.sh, and review human_review_paths in .koba/config.json.');
