// koba-init
// 今いるプロジェクトに koba の雛形を置く。すでにあるファイルは上書きしない。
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
    console.log(`そのまま: ${rel}`);
    continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest);
  console.log(`作成:     ${rel}`);
}

const marker = '<!-- koba -->';
const claudeMd = join(dir, 'CLAUDE.md');
const current = existsSync(claudeMd) ? readFileSync(claudeMd, 'utf8') : '';
if (!current.includes(marker)) {
  appendFileSync(claudeMd, (current && !current.endsWith('\n\n') ? '\n' : '') + readFileSync(join(templates, 'CLAUDE.fragment.md'), 'utf8'));
  console.log('追記:     CLAUDE.md');
}

const gitignore = join(dir, '.gitignore');
const ignored = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
if (!ignored.split('\n').includes('.koba/run/')) {
  appendFileSync(gitignore, (ignored && !ignored.endsWith('\n') ? '\n' : '') + '.koba/run/\n');
  console.log('追記:     .gitignore');
}

console.log('\n次にすること: .koba/verify.sh にこのプロジェクトの検証（lint・型・テスト・ビルド・E2E）を書き、.koba/config.json の ask_paths を見直す。');
