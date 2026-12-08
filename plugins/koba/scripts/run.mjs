// koba-run <仕様の ID> [--dry-run]
// 承認済みの仕様 1 件を、専用の worktree の中で、人のいない Claude Code に流す。
// - 編集は worktree の中だけ。シェルの許可と禁止は .claude/settings.json のルールで決まる
// - 確認が要る操作は、待たずに拒否される（--permission-prompts none）
// - koba-verify の許可は、起動する側が渡す（--allowedTools）。信頼の確認をしていないフォルダでは、
//   リポジトリの .claude/settings.json の allow は無視されるため（記録 2026-12-08-05）
// --dry-run は worktree と準備までを行い、Claude Code は起動しない。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { PLUGIN_ROOT, git, kobaVersion, loadConfig, tryGit, writeJson } from './lib.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const specId = args.find((a) => !a.startsWith('--'));

function fail(message) {
  console.error(`koba-run: ${message}`);
  process.exit(64);
}

const top = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
if (!top) fail('git のリポジトリの中で実行してください。');
const config = loadConfig(top);
if (!config) fail('.koba/config.json がありません。');
if (!specId) fail('使い方: koba-run <仕様の ID> [--dry-run]');

const specFile = readdirSync(join(top, 'specs')).find((f) => f.startsWith(`${specId}-`) && f.endsWith('.md'));
if (!specFile) fail(`specs/${specId}-*.md が見つかりません。`);

// 承認は、基準のブランチにコミットされた仕様で確かめる（作業中の書き換えは見ない）。
const committed = tryGit(top, ['show', `${config.base_branch}:specs/${specFile}`]);
if (committed === null) fail(`specs/${specFile} が ${config.base_branch} にコミットされていません。`);
if (!/^status:\s*approved\b/m.test(/^---\n([\s\S]*?)\n---/.exec(committed)?.[1] ?? '')) {
  fail(`specs/${specFile} は承認されていません（status: approved にしてコミットしてください）。`);
}

const branch = `koba/${specFile.replace(/\.md$/, '')}`;
const worktree = join(dirname(top), `${basename(top)}.koba`, specId);
if (!existsSync(worktree)) {
  mkdirSync(dirname(worktree), { recursive: true });
  const exists = tryGit(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]) !== null;
  git(top, ['worktree', 'add', '-q', ...(exists ? [worktree, branch] : ['-b', branch, worktree, config.base_branch])]);
}
console.log(`koba-run: worktree ${worktree}（ブランチ ${branch}）`);

const setup = join(worktree, '.koba', 'setup.sh');
if (existsSync(setup)) {
  const r = spawnSync('bash', [setup], { cwd: worktree, stdio: 'inherit', env: { ...process.env, KOBA_MAIN_DIR: top } });
  if (r.status !== 0) fail('.koba/setup.sh が失敗しました。');
}
if (dryRun) {
  console.log('koba-run: --dry-run のため、Claude Code は起動しません。');
  process.exit(0);
}

const startedAt = Date.now();
const run = spawnSync(
  'claude',
  ['-p', `/koba:implement ${specId}`, '--plugin-dir', PLUGIN_ROOT, '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--allowedTools', 'Bash(koba-verify *)', '--output-format', 'json'],
  { cwd: worktree, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
);

// 1 件にかかった時間と費用を証拠に残す（基盤の改善を測る材料）。
let summary = {};
try {
  summary = JSON.parse(run.stdout);
} catch {
  summary = { raw: run.stdout };
}
const evidenceDir = join(worktree, '.koba', 'evidence', specId);
mkdirSync(evidenceDir, { recursive: true });
const { result: text, ...meta } = summary;
writeJson(join(evidenceDir, 'run.json'), { spec: specId, exit_code: run.status, wall_ms: Date.now() - startedAt, koba: kobaVersion(), ...meta });
if (typeof text === 'string') writeFileSync(join(evidenceDir, 'run.md'), text + '\n');

console.log(typeof text === 'string' ? text : run.stdout);
const merge = existsSync(join(evidenceDir, 'merge.json')) ? JSON.parse(readFileSync(join(evidenceDir, 'merge.json'), 'utf8')) : null;
console.log(`\nkoba-run: 終了コード ${run.status}、マージの判定 ${merge ? merge.decision : 'なし'}`);
console.log(`証拠: ${join(evidenceDir, 'report.md')}`);
process.exit(run.status ?? 1);
