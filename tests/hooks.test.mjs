import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { globToRegExp } from '../plugins/koba/scripts/lib.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'koba', 'scripts');

function gitIn(dir) {
  return (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function write(dir, rel, text) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

function makeProject({ koba = true, verify = 'exit 0', config = {} } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'koba-test-')));
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  write(dir, '.gitignore', '.koba/run/\n');
  if (koba) {
    write(dir, '.koba/config.json', JSON.stringify({ human_review_paths: ['package.json', 'migrations/**'], ...config }));
    write(dir, '.koba/verify.sh', `#!/usr/bin/env bash\n${verify}\n`);
  }
  write(dir, 'specs/001-draft.md', '---\nid: 001\nstatus: draft\n---\n');
  write(dir, 'specs/002-approved.md', '---\nid: 002\nstatus: approved\n---\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return dir;
}

function node(script, dir, args = [], { input, env = {} } = {}) {
  return spawnSync('node', [join(scripts, script), ...args], {
    cwd: dir,
    input: input === undefined ? undefined : JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env },
  });
}

function guard(dir, rel, extra = {}, env = {}) {
  const r = node('guard.mjs', dir, [], { input: { tool_name: 'Edit', tool_input: { file_path: join(dir, rel) }, ...extra }, env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'none';
}

const stopGate = (dir) => node('stop-gate.mjs', dir, [], { input: { session_id: 's' } });
const readJson = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), 'utf8'));

// 作業ブランチを作り、変更をコミットし、検証役が通した状態にする。
function makeBranch(dir, { files = { 'src/app.ts': 'export const a = 1;\n' }, verdict = 'pass' } = {}) {
  const git = gitIn(dir);
  git('switch', '-q', '-c', 'koba/002-approved');
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  git('add', '-A');
  git('commit', '-q', '-m', '仕様 002');
  if (verdict) {
    write(dir, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict, head: git('rev-parse', 'HEAD').trim() }));
  }
  return git;
}

test('glob: * は 1 階層、** は階層をまたぐ', () => {
  assert.ok(globToRegExp('specs/*.md').test('specs/001.md'));
  assert.ok(!globToRegExp('specs/*.md').test('specs/sub/001.md'));
  assert.ok(globToRegExp('**/*.md').test('README.md'));
  assert.ok(globToRegExp('**/*.md').test('docs/a/b.md'));
  assert.ok(globToRegExp('specs/**').test('specs/sub/001.md'));
  assert.ok(!globToRegExp('package.json').test('packageXjson'));
});

test('guard: koba の対象でないプロジェクトでは何もしない', () => {
  const dir = makeProject({ koba: false });
  assert.equal(guard(dir, 'specs/002-approved.md'), 'none');
});

test('guard: 承認済みの仕様は deny、下書きは通す', () => {
  const dir = makeProject();
  assert.equal(guard(dir, 'specs/002-approved.md'), 'deny');
  assert.equal(guard(dir, 'specs/001-draft.md'), 'none');
  assert.equal(guard(dir, 'specs/003-new.md'), 'none');
});

test('guard: 人への確認は返さない。元に戻しにくい変更も、編集の時点では通す', () => {
  const dir = makeProject();
  assert.equal(guard(dir, 'package.json'), 'none');
  assert.equal(guard(dir, 'migrations/001/up.sql'), 'none');
  assert.equal(guard(dir, 'src/app.ts'), 'none');
});

test('guard: 合否を決めるファイルは誰も変えられない。人の保守のときだけ通す', () => {
  const dir = makeProject();
  for (const rel of ['.koba/verify.sh', '.koba/config.json', '.claude/settings.json']) {
    assert.equal(guard(dir, rel), 'deny', rel);
    assert.equal(guard(dir, rel, {}, { KOBA_MAINTENANCE: '1' }), 'none', rel);
  }
});

test('guard: 実装役は仕様を変えられない', () => {
  const dir = makeProject();
  const asImplementer = { agent_type: 'koba:implementer' };
  assert.equal(guard(dir, 'specs/001-draft.md', asImplementer), 'deny');
  assert.equal(guard(dir, 'src/app.ts', asImplementer), 'none');
});

test('guard: プロジェクトの外のファイルには関わらない', () => {
  const dir = makeProject();
  const r = node('guard.mjs', dir, [], { input: { tool_input: { file_path: '/tmp/package.json' } } });
  assert.equal(r.stdout, '');
});

test('stop-gate: 変更がなければ終了を認める', () => {
  assert.equal(stopGate(makeProject()).status, 0);
});

test('stop-gate: 文書だけの変更では止めない', () => {
  const dir = makeProject();
  write(dir, 'docs/note.md', 'memo');
  assert.equal(stopGate(dir).status, 0);
});

test('stop-gate: 未検証の変更があれば止め、上限を超えたら認める', () => {
  const dir = makeProject();
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  for (let i = 0; i < 3; i++) {
    const r = stopGate(dir);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /koba-verify/);
  }
  assert.equal(stopGate(dir).status, 0);
});

test('stop-gate: 検証に合格した状態なら認め、その後に変えたら止める', () => {
  const dir = makeProject();
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  const v = node('verify.mjs', dir, ['001']);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.equal(stopGate(dir).status, 0);
  write(dir, 'src/app.ts', 'export const a = 2;\n');
  assert.equal(stopGate(dir).status, 2);
});

test('stop-gate: 検証が不合格なら止める', () => {
  const dir = makeProject({ verify: 'echo NG; exit 3' });
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  const v = node('verify.mjs', dir, ['001']);
  assert.equal(v.status, 1);
  assert.match(v.stdout, /不合格/);
  assert.equal(stopGate(dir).status, 2);
});

test('stop-gate: 変更より後に止まった理由の記録があれば認める', async () => {
  const dir = makeProject();
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  await new Promise((r) => setTimeout(r, 20));
  write(dir, '.koba/log/2026-01-01-01.md', '---\nkind: stopped\n---\n');
  assert.equal(stopGate(dir).status, 0);
});

test('verify: 結果、証拠、koba の版を残す', () => {
  const dir = makeProject({ verify: 'echo ok > "$KOBA_EVIDENCE_DIR/proof.txt"' });
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  const v = node('verify.mjs', dir, ['007']);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  const result = readJson(dir, '.koba/evidence/007/result.json');
  assert.equal(result.ok, true);
  assert.deepEqual(result.changed_files, ['src/app.ts']);
  assert.ok(result.koba.version);
  assert.equal(readFileSync(join(dir, '.koba/evidence/007/proof.txt'), 'utf8').trim(), 'ok');
});

test('verify: コミット済みの変更も含めて、人の承認が要るかを分類する', () => {
  const dir = makeProject();
  makeBranch(dir, { files: { 'src/app.ts': 'x\n', 'package.json': '{}\n' } });
  write(dir, 'migrations/001/up.sql', 'create table t();\n');
  assert.equal(node('verify.mjs', dir, ['002']).status, 0);
  const { risk, changed_files } = readJson(dir, '.koba/evidence/002/result.json');
  assert.deepEqual(changed_files, ['migrations/001/up.sql', 'package.json', 'src/app.ts']);
  assert.equal(risk.human_review, true);
  assert.deepEqual(risk.reasons.map((r) => r.path), ['migrations/001/up.sql', 'package.json']);
});

test('merge: 条件を満たしても、自動マージが切られていれば人を待つ。通っていたはずの件として残す', () => {
  const dir = makeProject();
  const git = makeBranch(dir);
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  const merge = readJson(dir, '.koba/evidence/002/merge.json');
  assert.equal(merge.decision, 'waiting');
  assert.equal(merge.would_auto, true);
  assert.equal(git('status', '--porcelain').trim(), '', '証拠はコミットされている');
  assert.ok(!git('log', '--oneline', 'main').includes('マージ'));
});

test('merge: 自動マージを入れていれば、低リスクの変更は main に入る', () => {
  const dir = makeProject({ config: { auto_merge: true } });
  const git = makeBranch(dir);
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(readJson(dir, '.koba/evidence/002/merge.json').by, 'auto');
  assert.equal(git('show', 'main:src/app.ts'), 'export const a = 1;\n');
});

test('merge: 元に戻しにくい変更は、自動マージを入れていても人を待つ。人が承認すれば入る', () => {
  const dir = makeProject({ config: { auto_merge: true } });
  const git = makeBranch(dir, { files: { 'package.json': '{}\n' } });
  const waiting = node('merge.mjs', dir, ['002']);
  assert.equal(waiting.status, 3, waiting.stdout + waiting.stderr);
  assert.match(waiting.stdout, /package\.json/);
  assert.equal(readJson(dir, '.koba/evidence/002/merge.json').would_auto, false);
  const approved = node('merge.mjs', dir, ['002', '--approve']);
  assert.equal(approved.status, 0, approved.stdout + approved.stderr);
  assert.equal(git('show', 'main:package.json'), '{}\n');
  assert.equal(JSON.parse(git('show', 'main:.koba/evidence/002/merge.json')).by, 'human');
});

test('merge: 検証役の判定がない、差し戻し、判定の後の変更、検証の不合格は通さない', () => {
  const cases = [
    [{}, { verdict: null }, /判定（verdict\.json）がない/],
    [{}, { verdict: 'reject' }, /差し戻して/],
    [{ verify: 'exit 1' }, {}, /検証が不合格/],
  ];
  for (const [project, branch, message] of cases) {
    const dir = makeProject({ config: { auto_merge: true }, ...project });
    makeBranch(dir, branch);
    const r = node('merge.mjs', dir, ['002', '--approve']);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, message);
  }
  const dir = makeProject({ config: { auto_merge: true } });
  const git = makeBranch(dir);
  write(dir, 'src/app.ts', 'export const a = 2;\n');
  git('commit', '-q', '-am', '後から変更');
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /検証役が見た後に変更がある/);
});

test('merge: 未コミットの変更があれば通さない。作業ブランチの外では動かない', () => {
  const dir = makeProject();
  assert.equal(node('merge.mjs', dir, ['002']).status, 64);
  makeBranch(dir);
  write(dir, 'src/other.ts', 'x\n');
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /コミットされていない変更/);
});

test('merge: 差し戻しは理由とともに記録される', () => {
  const dir = makeProject();
  makeBranch(dir);
  assert.equal(node('merge.mjs', dir, ['002', '--reject']).status, 64);
  assert.equal(node('merge.mjs', dir, ['002', '--reject', '見出しの文言が違う']).status, 0);
  const merge = readJson(dir, '.koba/evidence/002/merge.json');
  assert.equal(merge.decision, 'rejected');
  assert.equal(merge.reason, '見出しの文言が違う');
});

test('run: 承認済みの仕様だけ、worktree を作って準備する', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  write(dir, '.koba/setup.sh', 'echo "$KOBA_MAIN_DIR" > setup-ran.txt\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'setup');
  assert.equal(node('run.mjs', dir, ['001', '--dry-run']).status, 64, '下書きは流さない');
  assert.equal(node('run.mjs', dir, ['009', '--dry-run']).status, 64, 'ない仕様は流さない');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  assert.equal(gitIn(worktree)('rev-parse', '--abbrev-ref', 'HEAD').trim(), 'koba/002-approved');
  assert.equal(readFileSync(join(worktree, 'setup-ran.txt'), 'utf8').trim(), dir);
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0, '2 回目は同じ worktree を使う');
});

test('run: 承認は main にコミットされた仕様で確かめる（作業中の書き換えは見ない）', () => {
  const dir = makeProject();
  write(dir, 'specs/001-draft.md', '---\nid: 001\nstatus: approved\n---\n');
  assert.equal(node('run.mjs', dir, ['001', '--dry-run']).status, 64);
});

test('init: 雛形を置き、2 回目は上書きしない', () => {
  const dir = makeProject({ koba: false });
  const first = node('init.mjs', dir);
  assert.equal(first.status, 0, first.stderr);
  assert.match(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), /<!-- koba -->/);
  assert.ok(existsSync(join(dir, '.koba/setup.sh')));
  const settings = readJson(dir, '.claude/settings.json');
  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false, 'サンドボックスの外には出られない');
  for (const rule of ['Bash(git merge *)', 'Bash(git push * main)', 'Bash(koba-merge * --approve*)']) {
    assert.ok(settings.permissions.deny.includes(rule), rule);
  }
  assert.equal(readJson(dir, '.koba/config.json').auto_merge, false, '自動マージは最初は切る');
  write(dir, '.koba/verify.sh', 'exit 0\n');
  assert.equal(node('init.mjs', dir).status, 0);
  assert.equal(readFileSync(join(dir, '.koba/verify.sh'), 'utf8'), 'exit 0\n');
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8').match(/<!-- koba -->/g).length, 1);
});
