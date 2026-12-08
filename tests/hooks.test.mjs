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

// Creates the work branch, commits the changes, and puts it in the state where the verifier has passed it.
function makeBranch(dir, { files = { 'src/app.ts': 'export const a = 1;\n' }, verdict = 'pass' } = {}) {
  const git = gitIn(dir);
  git('switch', '-q', '-c', 'koba/002-approved');
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  git('add', '-A');
  git('commit', '-q', '-m', 'spec 002');
  if (verdict) {
    write(dir, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict, head: git('rev-parse', 'HEAD').trim() }));
  }
  return git;
}

test('glob: * matches one level, ** crosses levels', () => {
  assert.ok(globToRegExp('specs/*.md').test('specs/001.md'));
  assert.ok(!globToRegExp('specs/*.md').test('specs/sub/001.md'));
  assert.ok(globToRegExp('**/*.md').test('README.md'));
  assert.ok(globToRegExp('**/*.md').test('docs/a/b.md'));
  assert.ok(globToRegExp('specs/**').test('specs/sub/001.md'));
  assert.ok(!globToRegExp('package.json').test('packageXjson'));
});

test('guard: does nothing in a project outside koba\'s scope', () => {
  const dir = makeProject({ koba: false });
  assert.equal(guard(dir, 'specs/002-approved.md'), 'none');
});

test('guard: denies approved specs, lets drafts through', () => {
  const dir = makeProject();
  assert.equal(guard(dir, 'specs/002-approved.md'), 'deny');
  assert.equal(guard(dir, 'specs/001-draft.md'), 'none');
  assert.equal(guard(dir, 'specs/003-new.md'), 'none');
});

test('guard: never asks a human. Hard-to-undo changes also pass at edit time', () => {
  const dir = makeProject();
  assert.equal(guard(dir, 'package.json'), 'none');
  assert.equal(guard(dir, 'migrations/001/up.sql'), 'none');
  assert.equal(guard(dir, 'src/app.ts'), 'none');
});

test('guard: nobody can change the files that decide pass/fail. Only human maintenance passes', () => {
  const dir = makeProject();
  for (const rel of ['.koba/verify.sh', '.koba/config.json', '.claude/settings.json']) {
    assert.equal(guard(dir, rel), 'deny', rel);
    assert.equal(guard(dir, rel, {}, { KOBA_MAINTENANCE: '1' }), 'none', rel);
  }
});

test('guard: the implementer cannot change specs', () => {
  const dir = makeProject();
  const asImplementer = { agent_type: 'koba:implementer' };
  assert.equal(guard(dir, 'specs/001-draft.md', asImplementer), 'deny');
  assert.equal(guard(dir, 'src/app.ts', asImplementer), 'none');
});

test('guard: leaves files outside the project alone', () => {
  const dir = makeProject();
  const r = node('guard.mjs', dir, [], { input: { tool_input: { file_path: '/tmp/package.json' } } });
  assert.equal(r.stdout, '');
});

test('stop-gate: allows finishing when there are no changes', () => {
  assert.equal(stopGate(makeProject()).status, 0);
});

test('stop-gate: does not block on document-only changes', () => {
  const dir = makeProject();
  write(dir, 'docs/note.md', 'memo');
  assert.equal(stopGate(dir).status, 0);
});

test('stop-gate: blocks on unverified changes, allows once past the limit', () => {
  const dir = makeProject();
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  for (let i = 0; i < 3; i++) {
    const r = stopGate(dir);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /koba-verify/);
  }
  assert.equal(stopGate(dir).status, 0);
});

test('stop-gate: allows a state that passed verification, blocks after a later change', () => {
  const dir = makeProject();
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  const v = node('verify.mjs', dir, ['001']);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.equal(stopGate(dir).status, 0);
  write(dir, 'src/app.ts', 'export const a = 2;\n');
  assert.equal(stopGate(dir).status, 2);
});

test('stop-gate: blocks when verification failed', () => {
  const dir = makeProject({ verify: 'echo NG; exit 3' });
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  const v = node('verify.mjs', dir, ['001']);
  assert.equal(v.status, 1);
  assert.match(v.stdout, /koba-verify: failed/);
  assert.equal(stopGate(dir).status, 2);
});

test('stop-gate: allows when a record of why work stopped is newer than the changes', async () => {
  const dir = makeProject();
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  await new Promise((r) => setTimeout(r, 20));
  write(dir, '.koba/log/2026-01-01-01.md', '---\nkind: stopped\n---\n');
  assert.equal(stopGate(dir).status, 0);
});

test('verify: keeps the result, the evidence, and the koba version', () => {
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

test('verify: classifies whether human approval is required, including committed changes', () => {
  const dir = makeProject();
  makeBranch(dir, { files: { 'src/app.ts': 'x\n', 'package.json': '{}\n' } });
  write(dir, 'migrations/001/up.sql', 'create table t();\n');
  assert.equal(node('verify.mjs', dir, ['002']).status, 0);
  const { risk, changed_files } = readJson(dir, '.koba/evidence/002/result.json');
  assert.deepEqual(changed_files, ['migrations/001/up.sql', 'package.json', 'src/app.ts']);
  assert.equal(risk.human_review, true);
  assert.deepEqual(risk.reasons.map((r) => r.path), ['migrations/001/up.sql', 'package.json']);
});

test('merge: waits for a human when auto-merge is off even if conditions are met. Recorded as one that would have passed', () => {
  const dir = makeProject();
  const git = makeBranch(dir);
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  const merge = readJson(dir, '.koba/evidence/002/merge.json');
  assert.equal(merge.decision, 'waiting');
  assert.equal(merge.would_auto, true);
  assert.equal(git('status', '--porcelain').trim(), '', 'the evidence is committed');
  assert.ok(!git('log', '--oneline', 'main').includes('Merge spec'));
});

test('merge: with auto-merge on, a low-risk change goes into main', () => {
  const dir = makeProject({ config: { auto_merge: true } });
  const git = makeBranch(dir);
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(readJson(dir, '.koba/evidence/002/merge.json').by, 'auto');
  assert.equal(git('show', 'main:src/app.ts'), 'export const a = 1;\n');
});

test('merge: a hard-to-undo change waits for a human even with auto-merge on. It goes in once a human approves', () => {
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

test('merge: does not pass with no verifier verdict, a rejection, changes after the verdict, or failed verification', () => {
  const cases = [
    [{}, { verdict: null }, /no verifier verdict \(verdict\.json\)/],
    [{}, { verdict: 'reject' }, /the verifier rejected it/],
    [{ verify: 'exit 1' }, {}, /verification failed/],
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
  git('commit', '-q', '-am', 'later change');
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /changes after the verifier's check/);
});

test('merge: does not pass with uncommitted changes. Does not run outside a work branch', () => {
  const dir = makeProject();
  assert.equal(node('merge.mjs', dir, ['002']).status, 64);
  makeBranch(dir);
  write(dir, 'src/other.ts', 'x\n');
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /uncommitted changes/);
});

test('merge: a rejection is recorded with its reason', () => {
  const dir = makeProject();
  makeBranch(dir);
  assert.equal(node('merge.mjs', dir, ['002', '--reject']).status, 64);
  assert.equal(node('merge.mjs', dir, ['002', '--reject', 'the heading text is wrong']).status, 0);
  const merge = readJson(dir, '.koba/evidence/002/merge.json');
  assert.equal(merge.decision, 'rejected');
  assert.equal(merge.reason, 'the heading text is wrong');
});

test('run: creates and sets up a worktree only for an approved spec', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  write(dir, '.koba/setup.sh', 'echo "$KOBA_MAIN_DIR" > setup-ran.txt\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'setup');
  assert.equal(node('run.mjs', dir, ['001', '--dry-run']).status, 64, 'a draft is not run');
  assert.equal(node('run.mjs', dir, ['009', '--dry-run']).status, 64, 'a missing spec is not run');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  assert.equal(gitIn(worktree)('rev-parse', '--abbrev-ref', 'HEAD').trim(), 'koba/002-approved');
  assert.equal(readFileSync(join(worktree, 'setup-ran.txt'), 'utf8').trim(), dir);
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0, 'the second run uses the same worktree');
});

test('run: approval is checked on the spec committed to main (uncommitted rewrites are not looked at)', () => {
  const dir = makeProject();
  write(dir, 'specs/001-draft.md', '---\nid: 001\nstatus: approved\n---\n');
  assert.equal(node('run.mjs', dir, ['001', '--dry-run']).status, 64);
});

test('run: preflight stops before starting when verification already fails on the untouched branch', () => {
  const dir = makeProject({ verify: 'echo "browser cannot start"; exit 1' });
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /verification fails before any change/);
  assert.match(r.stderr, /browser cannot start/, 'shows the end of the verification output');
});

test('run: preflight stops when the remote cannot be reached, unless told to run offline', () => {
  const dir = makeProject();
  gitIn(dir)('remote', 'add', 'origin', join(dir, 'no-such-remote.git'));
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /cannot reach the remote/);
  assert.equal(node('run.mjs', dir, ['002', '--dry-run'], { env: { KOBA_OFFLINE: '1' } }).status, 0);
});

test('run: preflight stops when git cannot decide the commit identity', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  git('config', '--unset', 'user.email');
  git('config', '--unset', 'user.name');
  git('config', 'user.useConfigOnly', 'true');
  const r = node('run.mjs', dir, ['002', '--dry-run'], { env: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /commit identity/);
});

test('merge: after merging, pushes the base branch to the remote', () => {
  const dir = makeProject();
  const remote = realpathSync(mkdtempSync(join(tmpdir(), 'koba-remote-')));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  const main = gitIn(dir);
  main('remote', 'add', 'origin', remote);
  main('push', '-q', 'origin', 'main');
  const git = makeBranch(dir);
  const r = node('merge.mjs', dir, ['002', '--approve']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /pushed main to origin/);
  assert.equal(gitIn(remote)('rev-parse', 'main').trim(), git('rev-parse', 'main').trim());
});

test('merge: after merging from a worktree, marks the spec done and cleans up the worktree and both branches', () => {
  const dir = makeProject();
  const remote = realpathSync(mkdtempSync(join(tmpdir(), 'koba-remote-')));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  const main = gitIn(dir);
  main('remote', 'add', 'origin', remote);
  main('push', '-q', 'origin', 'main');
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  main('worktree', 'add', '-q', '-b', 'koba/002-approved', worktree, 'main');
  const git = gitIn(worktree);
  write(worktree, 'src/app.ts', 'export const a = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'spec 002');
  git('push', '-q', '-u', 'origin', 'koba/002-approved');
  write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));

  const r = node('merge.mjs', worktree, ['002', '--approve']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(readFileSync(join(dir, 'specs/002-approved.md'), 'utf8'), /^status: done$/m, 'the spec is marked done');
  assert.equal(node('run.mjs', dir, ['002', '--dry-run'], { env: { KOBA_OFFLINE: '1' } }).status, 64, 'a done spec is not run again');
  assert.ok(existsSync(join(dir, 'src/app.ts')), 'the change is in main');
  assert.ok(existsSync(join(dir, '.koba/evidence/002/merge.json')), 'the evidence is in main');
  assert.ok(!existsSync(worktree), 'the worktree is removed');
  assert.equal(main('branch', '--list', 'koba/002-approved').trim(), '', 'the local branch is deleted');
  assert.equal(gitIn(remote)('branch', '--list', 'koba/002-approved').trim(), '', 'the remote branch is deleted');
  assert.equal(gitIn(remote)('rev-parse', 'main').trim(), main('rev-parse', 'main').trim(), 'main is pushed, including the done mark');
  assert.equal(main('status', '--porcelain').trim(), '', 'nothing is left uncommitted in main');
});

test('init: places the templates, and does not overwrite on the second run', () => {
  const dir = makeProject({ koba: false });
  const first = node('init.mjs', dir);
  assert.equal(first.status, 0, first.stderr);
  assert.match(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), /<!-- koba -->/);
  assert.ok(existsSync(join(dir, '.koba/setup.sh')));
  const settings = readJson(dir, '.claude/settings.json');
  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false, 'cannot leave the sandbox');
  for (const rule of ['Bash(git merge *)', 'Bash(git push * main)', 'Bash(koba-merge * --approve*)']) {
    assert.ok(settings.permissions.deny.includes(rule), rule);
  }
  assert.equal(readJson(dir, '.koba/config.json').auto_merge, false, 'auto-merge starts off');
  write(dir, '.koba/verify.sh', 'exit 0\n');
  assert.equal(node('init.mjs', dir).status, 0);
  assert.equal(readFileSync(join(dir, '.koba/verify.sh'), 'utf8'), 'exit 0\n');
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8').match(/<!-- koba -->/g).length, 1);
});
