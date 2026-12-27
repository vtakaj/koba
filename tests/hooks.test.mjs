import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { baselineSummary, closingLines, conflictsAnswer, missingRecordFields, specsMergedSince, githubRepoUrl, globToRegExp, openRecordsNotice, parseRecord, pullRequestBody, pullRequestSummary, markdownSection, decisionLeads, recordIssue, specHumanChecks, specIrreversible, specIssues, openFollowUpItems, stopIssue, verifyNotAlone, writesWithHeredoc } from '../plugins/koba/scripts/lib.mjs';

const scripts = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'koba', 'scripts');

// Everything a test writes goes under one folder, removed when the tests end. The commands under test get it as
// their TMPDIR too. Until v0.10.2 each run left about a hundred folders of scripts and git repositories in the
// system's temporary folder, and the machine's malware scanner asked about one of them.
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'koba-tests-')));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));

function gitIn(dir) {
  return (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function write(dir, rel, text) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

// humanCheck is the spec's `human_check` list as written in its front matter; null leaves the field out.
function makeProject({ koba = true, verify = 'exit 0', config = {}, humanCheck = '[]' } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmp, 'koba-test-')));
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  write(dir, '.gitignore', '.koba/run/\n.koba/log/\n');
  if (koba) {
    write(dir, '.koba/config.json', JSON.stringify({ human_review_paths: ['package.json', 'migrations/**'], ...config }));
    write(dir, '.koba/verify.sh', `#!/usr/bin/env bash\n${verify}\n`);
  }
  write(dir, 'specs/001-draft.md', '---\nid: 001\nstatus: draft\n---\n');
  write(dir, 'specs/002-approved.md', `---\nid: 002\nstatus: approved\n${humanCheck === null ? '' : `human_check: ${humanCheck}\n`}---\n`);
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return dir;
}

function node(script, dir, args = [], { input, env = {} } = {}) {
  return spawnSync('node', [join(scripts, script), ...args], {
    cwd: dir,
    input: input === undefined ? undefined : JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: tmp, CLAUDE_PROJECT_DIR: dir, ...env },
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

test('stop-gate: a note is not a reason to finish without verification', async () => {
  const dir = makeProject();
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  await new Promise((r) => setTimeout(r, 20));
  write(dir, '.koba/log/2026-01-01-01.md', '---\nid: 2026-01-01-01\nkind: note             # stopped / human_fix / escaped / note\n---\n');
  assert.equal(stopGate(dir).status, 2);
});

test('verify: keeps the result, the evidence, and the koba version', () => {
  const dir = makeProject({ verify: 'echo ok > "$KOBA_EVIDENCE_DIR/proof.txt"' });
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  const v = node('verify.mjs', dir, ['007']);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  const result = readJson(dir, '.koba/evidence/007/result.json');
  assert.equal(result.ok, true);
  assert.deepEqual(result.changed_files, ['src/app.ts']);
  assert.deepEqual(result.uncommitted, ['src/app.ts'], 'what was verified beyond the head commit is named');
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

test('merge: a spec that leaves a point for a human to look at, or does not say, waits even with auto-merge on', () => {
  for (const [humanCheck, reason] of [['[the look of the top screen in top.png]', /leaves a point for a human/], [null, /does not say/]]) {
    const dir = makeProject({ config: { auto_merge: true }, humanCheck });
    makeBranch(dir);
    const r = node('merge.mjs', dir, ['002']);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, reason);
    const merge = readJson(dir, '.koba/evidence/002/merge.json');
    assert.equal(merge.would_auto, false);
    assert.deepEqual(merge.human_check, humanCheck === null ? null : ['the look of the top screen in top.png']);
  }
});

test('merge: the point for a human is read from the spec on the base branch, not from the work branch', () => {
  const dir = makeProject({ config: { auto_merge: true }, humanCheck: '[the wording of the empty state]' });
  const git = makeBranch(dir);
  write(dir, 'specs/002-approved.md', '---\nid: 002\nstatus: approved\nhuman_check: []\n---\n');
  git('commit', '-q', '-am', 'the branch says nobody has to look');
  write(dir, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
  assert.equal(node('merge.mjs', dir, ['002']).status, 3);
  assert.equal(readJson(dir, '.koba/evidence/002/merge.json').would_auto, false);
});

test('merge: does not pass when the branch names the local home path', () => {
  const dir = makeProject();
  makeBranch(dir, { files: { 'src/app.ts': `// built in ${homedir()}/projects/app\n` } });
  const r = node('merge.mjs', dir, ['002']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /the local home path is in: src\/app\.ts/);
});

test('spec: human_check is a list, and a spec without the field says nothing', () => {
  assert.deepEqual(specHumanChecks('---\nid: 1\nhuman_check: []\n---\n'), []);
  assert.deepEqual(specHumanChecks('---\nhuman_check: [the leaf in 011-home.png, "the wording"]   # note\n---\n'), ['the leaf in 011-home.png', 'the wording']);
  assert.equal(specHumanChecks('---\nid: 1\n---\n\nhuman_check: []\n'), null, 'only the front matter counts');
  assert.equal(specHumanChecks(null), null);
  // A comma inside brackets or quotation marks does not end an item; an apostrophe inside a word opens no quotation.
  assert.deepEqual(specHumanChecks('---\nhuman_check: [the answer in 014-hint.png (shown words, the faint word, and no trace of the rest), the whole answer, "one, two", the owner\'s phone, 「足す、練習」の文言, a list [a, b] in it]   # note [x]\n---\n'),
    ['the answer in 014-hint.png (shown words, the faint word, and no trace of the rest)', 'the whole answer', 'one, two', "the owner's phone", '「足す、練習」の文言', 'a list [a, b] in it']);
  assert.deepEqual(specHumanChecks('---\nhuman_check: [the sentences in the table "The chunks", "a, b" first, \'whole\']\n---\n'),
    ['the sentences in the table "The chunks"', '"a, b" first', 'whole'], 'a quotation mark at one end only stays');
  assert.deepEqual(specHumanChecks('---\nhuman_check: [an unclosed (bracket, still two items]\n---\n').length, 1);
});

test('spec: a list in the front matter may be written over several lines (koba#22)', () => {
  // A block list: one item a line, a comma inside an item stays, an indented line continues the item, notes go.
  assert.deepEqual(specHumanChecks('---\nid: 1\nhuman_check:   # what a human looks at\n  - the home screen in 037-home.png\n  - "one, two"   # note\n\n  - the answer in 014-hint.png,\n    and its faint word\nissues: [3]\n---\n'),
    ['the home screen in 037-home.png', 'one, two', 'the answer in 014-hint.png, and its faint word']);
  assert.deepEqual(specHumanChecks('---\nhuman_check:\n- at the same indent as the key\nstatus: approved\n---\n'), ['at the same indent as the key']);
  // A flow list spread over lines, with a trailing comma and the closing bracket on a line of its own.
  assert.deepEqual(specHumanChecks('---\nhuman_check: [\n  the home screen in 037-home.png,   # note\n  "a, b",\n]\nstatus: approved\n---\n'),
    ['the home screen in 037-home.png', 'a, b']);
  assert.deepEqual(specHumanChecks('---\nhuman_check: [\n]\n---\n'), [], 'an empty list over two lines is still empty');
  // Nothing that could be read as an empty list by mistake: an empty `human_check` lets the factory merge unseen.
  assert.equal(specHumanChecks('---\nhuman_check:\nstatus: approved\n---\n'), null, 'a field with no items says nothing');
  assert.equal(specHumanChecks('---\nhuman_check:\n  -\n  - # later\n---\n'), null, 'empty items say nothing');
  assert.equal(specHumanChecks('---\nhuman_check: [the home screen,\nstatus: approved\n---\n'), null, 'a list not closed before the next field');
  assert.equal(specHumanChecks('---\nhuman_check: the home screen\n---\n'), null, 'a plain value is not a list');
  // The other lists read the same way.
  assert.deepEqual(specIrreversible('---\nirreversible:\n  - the shape of the table "chunks"\n  - a new dependency, zod\n---\n'), ['the shape of the table "chunks"', 'a new dependency, zod']);
  assert.deepEqual(specIrreversible('---\nirreversible: [\n  a, b\n]\n---\n'), ['a', 'b']);
  assert.deepEqual(specIssues('---\nissues:\n  - 45\n  - "#46"\n  - #47\n---\n'), [45, 46, 47]);
});

test('merge: reads a human_check written as a block list (koba#22)', () => {
  const dir = makeProject({ config: { auto_merge: true }, humanCheck: '\n  - the home screen in 037-home.png' });
  makeBranch(dir);
  const r = node('merge.mjs', dir, ['002']);
  assert.doesNotMatch(r.stdout + r.stderr, /does not say whether a human has to look/);
  assert.deepEqual(readJson(dir, '.koba/evidence/002/merge.json').human_check, ['the home screen in 037-home.png']);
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

test('run: a spec amended on main after the work branch was cut is brought into the worktree, or the run stops', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  const amend = (line) => {
    write(dir, 'specs/002-approved.md', `${readFileSync(join(dir, 'specs/002-approved.md'), 'utf8')}\n${line}\n`);
    git('commit', '-q', '-am', `amend spec 002: ${line}`);
  };
  amend('AC-9 amended');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /specs\/002-approved\.md changed on main: brought main into/);
  assert.match(readFileSync(join(worktree, 'specs/002-approved.md'), 'utf8'), /AC-9 amended/);
  assert.doesNotMatch(node('run.mjs', dir, ['002', '--dry-run']).stdout, /specs\/002-approved\.md changed on main: brought main into/, 'nothing to bring in the second time');
  amend('AC-10 amended');
  write(worktree, 'src/half-done.ts', 'export const a = 1;\n');
  const stopped = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(stopped.status, 2, stopped.stdout + stopped.stderr);
  assert.match(stopped.stderr, /uncommitted changes/);
  assert.doesNotMatch(readFileSync(join(worktree, 'specs/002-approved.md'), 'utf8'), /AC-10 amended/);
});

test('run: a file the spec uses, fixed on main after a run stopped, is brought into the worktree, or the run stops (kotonoha#493)', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  write(worktree, 'src/applied.ts', 'export const half = 1;\n');
  write(dir, 'work-items/002.patch', 'fixed patch\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fix the patch of spec 002');
  const stopped = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(stopped.status, 2, stopped.stdout + stopped.stderr);
  assert.match(stopped.stderr, /main has 1 commit\(s\) that koba\/002-approved does not have.*uncommitted changes \(src\/applied\.ts\)/);
  assert.ok(!existsSync(join(worktree, 'work-items/002.patch')));
  rmSync(join(worktree, 'src/applied.ts'));
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /brought main into koba\/002-approved/);
  assert.equal(readFileSync(join(worktree, 'work-items/002.patch'), 'utf8'), 'fixed patch\n');
});

test('run: the setup runs again with the dependency files of the spec\'s patch applied, which are then put back (koba#36)', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  // The setup writes down, each time it runs, the variable and the lock file it installs from.
  write(dir, '.koba/setup.sh', 'mkdir -p "$KOBA_MAIN_DIR/.koba/run"; echo "deps=[${KOBA_DEPS_FROM_PATCH:-}] lock=$(cat package-lock.json)" >> "$KOBA_MAIN_DIR/.koba/run/setup-log.txt"\n');
  write(dir, 'package.json', '{"deps":["a"]}\n');
  write(dir, 'package-lock.json', '{"lock":"a"}\n');
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'app');
  // The patch adds a dependency (package.json and the lock), a nested lock file that is new, and changes the code.
  write(dir, 'package.json', '{"deps":["a","b"]}\n');
  write(dir, 'package-lock.json', '{"lock":"a+b"}\n');
  write(dir, 'src/app.ts', 'export const a = 2;\n');
  write(dir, 'tools/yarn.lock', 'b@1\n');
  git('add', '-N', 'tools/yarn.lock');
  const patch = git('diff');
  git('rm', '-q', '--cached', 'tools/yarn.lock');
  rmSync(join(dir, 'tools'), { recursive: true });
  git('checkout', '--', '.');
  write(dir, 'work-items/002-add-b.patch', patch);
  git('add', '-A');
  git('commit', '-q', '-m', 'work item 002');
  const log = join(dir, '.koba/run/setup-log.txt');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /work-items\/002-add-b\.patch changes package-lock\.json, package\.json, tools\/yarn\.lock: running the setup again/);
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [
    'deps=[] lock={"lock":"a"}',
    'deps=[package-lock.json package.json tools/yarn.lock] lock={"lock":"a+b"}',
  ]);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  assert.equal(gitIn(worktree)('status', '--porcelain', '--untracked-files=all'), '', 'the files are put back');
  assert.doesNotThrow(() => gitIn(worktree)('apply', '--check', 'work-items/002-add-b.patch'), 'the implementer can apply the whole patch');
  // Once the patch is in the worktree, the setup is not run again for it.
  gitIn(worktree)('apply', 'work-items/002-add-b.patch');
  gitIn(worktree)('add', '-A');
  gitIn(worktree)('commit', '-q', '-m', 'apply the patch');
  writeFileSync(log, '');
  const again = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /already in the worktree: the setup is not run again/);
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 1);
});

test('run: a patch that does not change a lock file does not run the setup again (koba#36)', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  write(dir, '.koba/setup.sh', 'mkdir -p "$KOBA_MAIN_DIR/.koba/run"; echo "deps=[${KOBA_DEPS_FROM_PATCH:-}]" >> "$KOBA_MAIN_DIR/.koba/run/setup-log.txt"\n');
  write(dir, 'package.json', '{"name":"app"}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'app');
  write(dir, 'package.json', '{"name":"app","scripts":{}}\n');
  const patch = git('diff');
  git('checkout', '--', '.');
  write(dir, 'work-items/002.patch', patch);
  git('add', '-A');
  git('commit', '-q', '-m', 'work item 002');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(readFileSync(join(dir, '.koba/run/setup-log.txt'), 'utf8'), 'deps=[]\n');
});

test('run: the summary of an earlier run is gone before the agent starts, and the new run writes its own (kotonoha#483)', () => {
  const dir = makeProject();
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-claude-')));
  // The stand-in says whether it found the earlier summary when it started.
  writeFileSync(join(bin, 'claude'), '#!/usr/bin/env bash\nif [ -e .koba/evidence/002/run.md ]; then s=stale; else s=fresh; fi\nprintf \'{"result":"%s"}\\n\' "$s"\n', { mode: 0o755 });
  const env = { KOBA_OFFLINE: '1', PATH: `${bin}:${process.env.PATH}` };
  node('run.mjs', dir, ['002'], { env });
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  const runMd = () => gitIn(worktree)('show', 'HEAD:.koba/evidence/002/run.md').trim();
  assert.equal(runMd(), 'fresh');
  const second = node('run.mjs', dir, ['002'], { env });
  assert.match(second.stdout, /removed the summary of the earlier run \(run\.json, run\.md\)/);
  assert.equal(runMd(), 'fresh', 'the agent of the second run did not see the first run\'s summary');
});

test('run: the summary of the baseline verification is in the evidence, and the verifier can read it during the run (koba#38)', () => {
  // A jest-like output whose summary line is followed by more than the kept tail.
  const filler = Array.from({ length: 25 }, (_, i) => `echo "lint line ${i + 1}"`).join('\n');
  const dir = makeProject({ verify: `echo "Test Suites: 3 passed, 3 total"\necho "Tests:       41 passed, 41 total"\n${filler}` });
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  const file = join(worktree, '.koba/evidence/002/baseline.txt');
  const dry = node('run.mjs', dir, ['002', '--dry-run'], { env: { KOBA_OFFLINE: '1' } });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.ok(!existsSync(file), 'a dry run leaves the worktree clean');
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-claude-')));
  // The stand-in reports the Tests line it finds in baseline.txt when it starts.
  writeFileSync(join(bin, 'claude'), '#!/usr/bin/env bash\nl=$(grep "^Tests:" .koba/evidence/002/baseline.txt)\nprintf \'{"result":"%s"}\\n\' "$l"\n', { mode: 0o755 });
  node('run.mjs', dir, ['002'], { env: { KOBA_OFFLINE: '1', PATH: `${bin}:${process.env.PATH}` } });
  const show = (f) => gitIn(worktree)('show', `HEAD:.koba/evidence/002/${f}`);
  assert.match(show('run.md'), /^Tests: +41 passed, 41 total/);
  const kept = show('baseline.txt');
  assert.match(kept, /on the untouched work branch, at main [0-9a-f]+, exit code 0/);
  assert.match(kept, /lint line 25/);
  assert.doesNotMatch(kept, /lint line 5\n/, 'only the tail of the output');
});

test('baselineSummary: the test summary lines are kept even when they are not in the tail (koba#38)', () => {
  const out = ['\x1b[1mTests:\x1b[22m 7 passed, 7 total', ...Array.from({ length: 30 }, (_, i) => `line ${i}`)].join('\n');
  const text = baselineSummary(out, { base: 'main', sha: 'abc1234', status: 0 });
  assert.match(text, /Test summary lines:\nTests: 7 passed, 7 total\n/);
  assert.match(text, /Last 20 lines of the output:\nline 10\n/);
  assert.doesNotMatch(text, /line 9\n/);
  assert.doesNotMatch(baselineSummary('Tests: 1 passed\nok'), /Test summary lines/, 'a summary line in the tail is not repeated');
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

test('run: the evidence of the run does not keep the home path, in either of the forms it appears in', () => {
  const dir = makeProject();
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-claude-')));
  const home = homedir();
  const said = { result: `done in ${home}/x`, permission_denials: [{ command: `cd /private/tmp/claude-1/${home.replaceAll('/', '-')}-projects-app/s` }] };
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash\ncat <<'JSON'\n${JSON.stringify(said)}\nJSON\n`, { mode: 0o755 });
  node('run.mjs', dir, ['002'], { env: { KOBA_OFFLINE: '1', PATH: `${bin}:${process.env.PATH}` } });
  const evidence = join(dirname(dir), `${basename(dir)}.koba`, '002', '.koba', 'evidence', '002');
  const kept = readFileSync(join(evidence, 'run.json'), 'utf8') + readFileSync(join(evidence, 'run.md'), 'utf8');
  assert.ok(!kept.includes(home) && !kept.includes(home.replaceAll('/', '-')), kept);
  assert.match(kept, /claude-1\/~-projects-app/);
});

// A stand-in for the GitHub CLI: logs its arguments, reports no existing pull request, and "merges" by moving the
// remote's main to the pushed branch head.
function fakeGh() {
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-gh-')));
  const log = join(bin, 'calls.log');
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env bash
echo "$*" >> "${log}"
# The command removes the body file after the call: keep what was handed over.
prev=""
for a in "$@"; do
  if [ "$prev" = "--body-file" ]; then mkdir -p "${bin}/kept$(dirname "$a")" && cp "$a" "${bin}/kept$a"; fi
  prev="$a"
done
case "$1 $2" in
  "pr view") exit 1 ;;
  "pr create") echo "https://example.invalid/pull/1" ;;
  "pr merge") case "$*" in *--auto*) ;; *) git push -q origin HEAD:main ;; esac ;;
  "issue list") cat "${bin}/issues.json" 2>/dev/null || echo "[]" ;;
  "issue create") echo "https://example.invalid/issues/7" ;;
esac
`, { mode: 0o755 });
  return {
    env: { PATH: `${bin}:${process.env.PATH}` },
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    // The open issues the remote reports from now on.
    setIssues: (issues) => writeFileSync(join(bin, 'issues.json'), JSON.stringify(issues)),
    bodyOf: (call) => readFileSync(join(bin, 'kept', /--body-file (\S+)/.exec(call)[1]), 'utf8'),
  };
}

// A project with a bare remote, and the work for spec 002 committed in a worktree with the verifier's pass.
function makeRemoteProject(config = {}) {
  const dir = makeProject({ config });
  const remote = realpathSync(mkdtempSync(join(tmp, 'koba-remote-')));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  const main = gitIn(dir);
  main('remote', 'add', 'origin', remote);
  main('push', '-q', '-u', 'origin', 'main');
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  main('worktree', 'add', '-q', '-b', 'koba/002-approved', worktree, 'main');
  const git = gitIn(worktree);
  write(worktree, 'src/app.ts', 'export const a = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'spec 002');
  write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
  return { dir, remote, worktree, main, git };
}

test('merge: with a remote, nothing is merged locally. It pushes the branch and opens a pull request for the human', () => {
  const { dir, remote, worktree, main, git } = makeRemoteProject();
  const gh = fakeGh();
  const r = node('merge.mjs', worktree, ['002'], { env: gh.env });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /Pull request: https:\/\/example\.invalid\/pull\/1/);
  assert.ok(gh.calls().some((c) => c.startsWith('pr create --base main --head koba/002-approved')), gh.calls().join('\n'));
  assert.ok(!gh.calls().some((c) => c.startsWith('pr merge')), 'a waiting item is not merged');
  assert.equal(gitIn(remote)('rev-parse', 'koba/002-approved').trim(), git('rev-parse', 'HEAD').trim(), 'the branch is on the remote');
  assert.match(git('show', 'HEAD:specs/002-approved.md'), /^status: done$/m, 'the branch carries the done mark');
  assert.match(main('show', 'main:specs/002-approved.md'), /^status: approved$/m, 'main is untouched');
  assert.ok(!existsSync(join(dir, 'src/app.ts')), 'nothing reached the local main');
  assert.equal(readJson(worktree, '.koba/evidence/002/merge.json').via, 'pull request');
});

test('merge: with a remote and auto-merge on, a low-risk change asks the remote to merge when its checks pass', () => {
  const { worktree } = makeRemoteProject({ auto_merge: true });
  const gh = fakeGh();
  const r = node('merge.mjs', worktree, ['002'], { env: gh.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(gh.calls().includes('pr merge koba/002-approved --auto --merge'), gh.calls().join('\n'));
});

test('merge: --approve merges the pull request on the remote, then updates main and cleans up locally', () => {
  const { dir, remote, worktree, main } = makeRemoteProject();
  const gh = fakeGh();
  const r = node('merge.mjs', worktree, ['002', '--approve'], { env: gh.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(gh.calls().includes('pr merge koba/002-approved --merge'), gh.calls().join('\n'));
  assert.equal(main('rev-parse', 'main').trim(), gitIn(remote)('rev-parse', 'main').trim(), 'the local main follows the remote');
  assert.ok(existsSync(join(dir, 'src/app.ts')), 'the change is in main');
  assert.match(readFileSync(join(dir, 'specs/002-approved.md'), 'utf8'), /^status: done$/m, 'the spec is done in main');
  assert.equal(node('run.mjs', dir, ['002', '--dry-run'], { env: { KOBA_OFFLINE: '1' } }).status, 64, 'a done spec is not run again');
  assert.ok(!existsSync(worktree), 'the worktree is removed');
  assert.equal(main('branch', '--list', 'koba/002-approved').trim(), '', 'the local branch is deleted');
});

test('merge: a rejection reopens the spec on the branch and closes the pull request', () => {
  const { worktree, git } = makeRemoteProject();
  const gh = fakeGh();
  assert.equal(node('merge.mjs', worktree, ['002'], { env: gh.env }).status, 3);
  const r = node('merge.mjs', worktree, ['002', '--reject', 'wrong', 'wording'], { env: gh.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(git('show', 'HEAD:specs/002-approved.md'), /^status: approved$/m);
  assert.ok(gh.calls().includes('pr close koba/002-approved --comment Rejected: wrong wording'), gh.calls().join('\n'));
});

test('merge: without a remote, the merge happens locally and the worktree and branch are cleaned up', () => {
  const dir = makeProject();
  const main = gitIn(dir);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  main('worktree', 'add', '-q', '-b', 'koba/002-approved', worktree, 'main');
  const git = gitIn(worktree);
  write(worktree, 'src/app.ts', 'export const a = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'spec 002');
  write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
  const r = node('merge.mjs', worktree, ['002', '--approve']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(readFileSync(join(dir, 'specs/002-approved.md'), 'utf8'), /^status: done$/m);
  assert.ok(existsSync(join(dir, 'src/app.ts')) && !existsSync(worktree));
  assert.equal(main('branch', '--list', 'koba/002-approved').trim(), '');
  assert.equal(main('status', '--porcelain').trim(), '', 'nothing is left uncommitted in main');
});

test('run: brings the local main up to date from the remote and removes worktrees whose work is merged', () => {
  const { dir, worktree, main } = makeRemoteProject();
  const gh = fakeGh();
  assert.equal(node('merge.mjs', worktree, ['002'], { env: gh.env }).status, 3);
  gitIn(worktree)('push', '-q', 'origin', 'HEAD:main'); // the human merges the pull request on the remote
  write(dir, 'specs/003-next.md', '---\nid: 003\nstatus: draft\n---\n');
  const r = node('run.mjs', dir, ['003', '--dry-run'], { env: gh.env });
  assert.equal(r.status, 64, 'a draft is still not run');
  assert.ok(existsSync(join(dir, 'src/app.ts')), 'main was fast-forwarded');
  assert.ok(!existsSync(worktree), 'the finished worktree is removed');
  assert.equal(main('branch', '--list', 'koba/002-approved').trim(), '');
});

// For the queue: a stand-in for Claude Code that commits a file and leaves the verifier's pass, and a GitHub CLI whose
// "human" merges a pull request (moves the remote's main to the work branch) the first time its state is asked for.
function fakeQueueTools({ humanMerges = true } = {}) {
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-queue-')));
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash
[ "$1" = "--version" ] && exit 0
case "$2" in "Check this approved spec"*) echo '{"result":"No findings.\\nConflicts: none"}'; exit 0 ;; esac
id="\${2##* }"
mkdir -p src ".koba/evidence/$id"
echo "export const s$id = 1;" > "src/s$id.ts"
git add src && git commit -q -m "spec $id"
echo "{\\"spec\\":\\"$id\\",\\"verdict\\":\\"pass\\",\\"head\\":\\"$(git rev-parse HEAD)\\"}" > ".koba/evidence/$id/verdict.json"
echo '{"result":"done"}'
`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env bash
case "$1 $2" in
  "auth status") exit 0 ;;
  "pr create") echo "https://example.invalid/pull/1" ;;
  "pr view") case "$*" in
    *url,state*) exit 1 ;;
    *) ${humanMerges ? 'git push -q origin "refs/heads/$3:refs/heads/main" && echo MERGED' : 'echo CLOSED'} ;;
  esac ;;
esac
`, { mode: 0o755 });
  return { PATH: `${bin}:${process.env.PATH}`, KOBA_QUEUE_POLL_MS: '10' };
}

function makeQueueProject() {
  const dir = makeProject();
  const main = gitIn(dir);
  write(dir, 'specs/003-next.md', '---\nid: 003\nstatus: approved\n---\n');
  main('add', '-A');
  main('commit', '-q', '-m', 'spec 003 approved');
  const remote = realpathSync(mkdtempSync(join(tmp, 'koba-remote-')));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  main('remote', 'add', 'origin', remote);
  main('push', '-q', '-u', 'origin', 'main');
  return { dir, main };
}

test('run: several specs run one after another, each after the pull request of the one before it is merged', () => {
  const { dir, main } = makeQueueProject();
  const r = node('run.mjs', dir, ['002', '003'], { env: fakeQueueTools() });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /queue 1\/2: spec 002[\s\S]*spec 002 is merged[\s\S]*queue 2\/2: spec 003/);
  assert.match(r.stdout, /queue 2\/2: spec 003[\s\S]*checking specs\/003-next\.md against the specs merged since its approval \(specs\/002-approved\.md\)[\s\S]*no conflict/, 'spec 003 was approved before 002 was merged (koba#21)');
  const second = join(dirname(dir), `${basename(dir)}.koba`, '003');
  assert.ok(existsSync(join(second, 'src/s002.ts')), 'the second spec was built on the merged work of the first');
  assert.ok(existsSync(join(second, 'src/s003.ts')));
  assert.ok(existsSync(join(dir, 'src/s002.ts')) && !existsSync(join(dir, 'src/s003.ts')), 'main has the first, and the last still waits for its merge');
  assert.equal(main('branch', '--list', 'koba/002-approved').trim(), '', 'the finished branch of the first is removed');
});

test('run: the queue starts nothing when one of its specs is not approved, and stops when a pull request is closed', () => {
  const { dir } = makeQueueProject();
  const notApproved = node('run.mjs', dir, ['002', '001'], { env: fakeQueueTools() });
  assert.equal(notApproved.status, 64, notApproved.stdout + notApproved.stderr);
  assert.match(notApproved.stderr, /Nothing was started/);
  assert.ok(!existsSync(join(dirname(dir), `${basename(dir)}.koba`)), 'no worktree was made');
  const closed = node('run.mjs', dir, ['002', '003'], { env: fakeQueueTools({ humanMerges: false }) });
  assert.equal(closed.status, 1, closed.stdout + closed.stderr);
  assert.match(closed.stderr, /closed without a merge[\s\S]*Not run: 003/);
  assert.ok(!existsSync(join(dirname(dir), `${basename(dir)}.koba`, '003')), 'the second spec was not started');
});

test('sync: after a merge on the remote, updates main and removes the finished worktree and branch, from either checkout', () => {
  const { dir, worktree, main } = makeRemoteProject();
  const gh = fakeGh();
  assert.equal(node('merge.mjs', worktree, ['002'], { env: gh.env }).status, 3);
  const before = node('sync.mjs', dir);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.ok(existsSync(worktree), 'work that is not merged stays');
  gitIn(worktree)('push', '-q', 'origin', 'HEAD:main'); // the human merges the pull request on the remote
  const r = node('sync.mjs', worktree); // run from inside the worktree that is about to go
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(dir, 'src/app.ts')), 'main was fast-forwarded');
  assert.ok(!existsSync(worktree), 'the finished worktree is removed');
  assert.equal(main('branch', '--list', 'koba/002-approved').trim(), '');
  assert.match(r.stdout, /1 finished branch removed/);
});

test('sync: keeps a worktree with uncommitted changes, and refuses when the local main went around the remote', () => {
  const { dir, worktree, main } = makeRemoteProject();
  gitIn(worktree)('push', '-q', 'origin', 'HEAD:main');
  write(worktree, 'scratch.txt', 'not committed\n');
  assert.equal(node('sync.mjs', dir).status, 0);
  assert.ok(existsSync(worktree), 'uncommitted work is never removed');
  write(dir, 'note.txt', 'direct commit\n');
  main('add', '-A');
  main('commit', '-q', '-m', 'direct');
  const r = node('sync.mjs', dir);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /through pull requests/);
});

test('sync: counts the open koba-record issues and the record files not filed yet; says nothing when there are none', () => {
  const { dir } = makeRemoteProject();
  const gh = fakeGh();
  assert.doesNotMatch(node('sync.mjs', dir, [], { env: gh.env }).stdout, /open record/);
  assert.ok(gh.calls().includes('issue list --state open --label koba-record --limit 200 --json number,title'), gh.calls().join('\n'));
  gh.setIssues([{ number: 4, title: 'record 2026-01-01-01: a' }, { number: 9, title: 'record 2026-01-02-01: b' }]);
  write(dir, '.koba/log/2026-01-03-01.md', '---\nid: 2026-01-03-01\nkind: escaped\n---\n');
  write(dir, '.koba/log/_template.md', '---\nid: YYYY-MM-DD-NN\n---\n');
  const r = node('sync.mjs', dir, [], { env: gh.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /3 open records \(2 issues labeled koba-record: #4, #9; 1 file in \.koba\/log not filed yet: 2026-01-03-01\)\. Run \/koba:retro/);
  assert.equal(gitIn(dir)('status', '--porcelain').trim(), '', 'a record file is not something git sees');

  // Without gh (or with KOBA_ISSUES=0) the files are still counted, and sync does not fail.
  const quiet = node('sync.mjs', dir, [], { env: { KOBA_ISSUES: '0' } });
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  assert.match(quiet.stdout, /1 open record \(1 file in \.koba\/log not filed yet: 2026-01-03-01\)\. Run \/koba:retro to turn it .* The open issues could not be read\./);
});

test('records: the title comes from the record, and the notice is empty when nothing is known', () => {
  const titled = parseRecord('---\nid: 2026-01-01-01\ntitle: The simulator did not start   # one line\nkind: stopped            # stopped / note\nspec: 002\nfactory_version: v0.17.1\nwhere: implement\ncategory: environment\n---\n\n## What happened\n\nIt hung.\n');
  assert.deepEqual([titled.id, titled.kind, titled.spec, titled.title], ['2026-01-01-01', 'stopped', '002', 'The simulator did not start']);
  assert.equal(recordIssue(titled).title, 'record 2026-01-01-01: The simulator did not start');
  assert.equal(recordIssue(titled).body, titled.text, 'the body is the record itself');
  const untitled = parseRecord('---\nkind: note\n---\n\n## What happened\n\nThe fallback was taken.\n', '2026-01-01-02');
  assert.equal(recordIssue(untitled).title, 'record 2026-01-01-02: The fallback was taken.');
  assert.equal(openRecordsNotice({ issues: null, files: [] }), '');
  assert.equal(openRecordsNotice({ issues: [], files: [] }), '');
});

test('records: a record written without the template says which of its fields are missing (koba#23)', () => {
  const skill = readFileSync(join(scripts, '..', 'skills', 'record', 'SKILL.md'), 'utf8');
  const template = /## Template\n\n```markdown\n([\s\S]*?)```/.exec(skill)?.[1];
  assert.ok(template, 'the template is in the skill itself: a run cannot read a file in the plugin\'s folder');
  assert.ok(!existsSync(join(scripts, '..', 'skills', 'record', 'template.md')));
  assert.ok(!skill.includes('template.md'), 'the skill names no template file');
  assert.deepEqual(missingRecordFields(template), [], 'the template has every field the check asks for');
  const bare = parseRecord('---\nid: 2026-01-01-03\nkind: stopped\ncategory:          # one of five\n---\n\nThe run hung.\n');
  assert.deepEqual(missingRecordFields(bare.text), ['title', 'factory_version', 'where', 'category', '## What happened']);
  assert.match(recordIssue(bare).body, /^---\nid: 2026-01-01-03[\s\S]*The run hung\.\n\n> koba: this record leaves out fields of the record template \(title, factory_version, where, category, ## What happened\)/);
  assert.match(stopIssue({ specId: '002', stage: 'run', records: [bare] }).body, /## Record 2026-01-01-03[\s\S]*leaves out fields of the record template/);
});

test('run: refuses to start when the local main has commits that did not go through the remote', () => {
  const { dir, main } = makeRemoteProject();
  write(dir, 'note.txt', 'direct commit\n');
  main('add', '-A');
  main('commit', '-q', '-m', 'direct');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /through pull requests/);
});

// The gate as CI runs it: the work branch checked out, compared with the base branch.
function gate(dir, env = {}) {
  return node('gate.mjs', dir, [], { env: { KOBA_HEAD_REF: 'koba/002-approved', KOBA_BASE_REF: 'main', GITHUB_STEP_SUMMARY: '', ...env } });
}
function readyBranch() {
  const dir = makeProject();
  const git = makeBranch(dir);
  assert.equal(node('verify.mjs', dir, ['002']).status, 0);
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence');
  return { dir, git };
}

test('gate: passes a work branch whose spec is approved on the base and whose verdict is a pass', () => {
  const { dir } = readyBranch();
  const r = gate(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /The gate passes/);
  assert.equal(gate(dir, { KOBA_HEAD_REF: 'docs/readme' }).status, 0, 'a human branch has nothing to check');
});

test('gate and merge: merging the base branch after the check is not a change after it; changing the branch\'s own lines is (koba#25)', () => {
  // main holds a shared file; the work branch changes its first line and adds src/app.ts; the verifier passes that.
  const lines = (first, last) => `${first}\n${Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')}\n${last}\n`;
  const setup = () => {
    const dir = makeProject();
    const git = gitIn(dir);
    write(dir, 'src/shared.ts', lines('first', 'last'));
    git('add', '-A');
    git('commit', '-q', '-m', 'shared');
    const branch = makeBranch(dir, { files: { 'src/app.ts': 'export const a = 1;\n', 'src/shared.ts': lines('first (spec 002)', 'last') } });
    assert.equal(node('verify.mjs', dir, ['002']).status, 0);
    branch('add', '-A');
    branch('commit', '-q', '-m', 'evidence');
    // main moves on: a file the branch never touched, and the other end of the shared file.
    git('switch', '-q', 'main');
    write(dir, 'e2e/flow.yaml', 'steps: 1\n');
    write(dir, 'src/shared.ts', lines('first', 'last (main)'));
    git('add', '-A');
    git('commit', '-q', '-m', 'other work on main');
    git('switch', '-q', 'koba/002-approved');
    git('merge', '-q', '--no-edit', 'main');
    return { dir, git };
  };

  const merged = setup();
  const r1 = gate(merged.dir);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  const m1 = node('merge.mjs', merged.dir, ['002']);
  assert.doesNotMatch(m1.stderr + m1.stdout, /changes after the verifier's check/);

  const resolved = setup();
  write(resolved.dir, 'src/shared.ts', lines('first (spec 002, changed in the merge)', 'last (main)'));
  resolved.git('commit', '-q', '-am', 'touch the branch\'s own line after the check');
  const r2 = gate(resolved.dir);
  assert.equal(r2.status, 1);
  assert.match(r2.stdout, /changes after the verifier's check: src\/shared\.ts$/m);
  assert.match(node('merge.mjs', resolved.dir, ['002']).stderr, /changes after the verifier's check: src\/shared\.ts/);

  const taken = setup();
  write(taken.dir, 'e2e/flow.yaml', 'steps: 2\n');
  taken.git('commit', '-q', '-am', 'change a file that came from main');
  assert.match(gate(taken.dir).stdout, /changes after the verifier's check: e2e\/flow\.yaml/, 'once the branch changes a file, it is its own change');
});

test('gate: does not pass without a verdict, after later changes, for an unapproved spec, or when protected files changed', () => {
  const noVerdict = makeProject();
  makeBranch(noVerdict, { verdict: null });
  assert.match(gate(noVerdict).stdout, /no verifier verdict/);

  const later = readyBranch();
  write(later.dir, 'src/app.ts', 'export const a = 2;\n');
  later.git('commit', '-q', '-am', 'after the verdict');
  const r1 = gate(later.dir);
  assert.equal(r1.status, 1);
  assert.match(r1.stdout, /changes after the verifier's check: src\/app\.ts/);

  const draft = makeProject();
  const git = gitIn(draft);
  git('switch', '-q', '-c', 'koba/001-draft');
  write(draft, 'specs/001-draft.md', '---\nid: 001\nstatus: approved\n---\n');
  git('commit', '-q', '-am', 'self-approval');
  const r2 = gate(draft, { KOBA_HEAD_REF: 'koba/001-draft' });
  assert.equal(r2.status, 1);
  assert.match(r2.stdout, /not approved on main/, 'approval is read from the base branch, not from the work branch');

  const rules = readyBranch();
  write(rules.dir, '.koba/verify.sh', '#!/usr/bin/env bash\nexit 0\n# weakened\n');
  rules.git('commit', '-q', '-am', 'weaken verification');
  const r3 = gate(rules.dir);
  assert.equal(r3.status, 1);
  assert.match(r3.stdout, /changed protected files: \.koba\/verify\.sh/);
});

test('merge and gate: a work branch that commits a record does not pass; one that removes old records does', () => {
  const dir = makeProject();
  const git = gitIn(dir);
  write(dir, '.koba/log/2025-12-01-01.md', '---\nid: 2025-12-01-01\n---\n');
  git('add', '-f', '.koba/log');
  git('commit', '-q', '-m', 'an old record, from before v0.11.0');
  makeBranch(dir);
  write(dir, '.koba/log/2026-01-01-01.md', '---\nid: 2026-01-01-01\nkind: stopped\n---\n');
  git('add', '-f', '.koba/log/2026-01-01-01.md');
  git('commit', '-q', '-m', 'commit a record');
  assert.equal(node('verify.mjs', dir, ['002']).status, 0);
  write(dir, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence');
  const merged = node('merge.mjs', dir, ['002']);
  assert.equal(merged.status, 1, merged.stdout + merged.stderr);
  assert.match(merged.stderr, /the branch commits records, which belong in issues: \.koba\/log\/2026-01-01-01\.md/);
  assert.doesNotMatch(merged.stderr, /2025-12-01-01/, 'a record already on the base branch is not the branch\'s doing');
  const r = gate(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /a work branch commits records, which belong in issues: \.koba\/log\/2026-01-01-01\.md/);

  git('rm', '-q', '-r', '--cached', '.koba/log');
  git('commit', '-q', '-m', 'remove the records from git');
  write(dir, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence');
  assert.doesNotMatch(gate(dir).stdout, /commits records/, 'removing records from git is fine');
});

test('init: places the templates, and does not overwrite on the second run', () => {
  const dir = makeProject({ koba: false });
  write(dir, '.gitignore', 'node_modules/\n');
  const first = node('init.mjs', dir);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(!existsSync(join(dir, 'CLAUDE.md')), 'koba writes nothing into the app\'s CLAUDE.md');
  assert.ok(!existsSync(join(dir, '.koba/log')), 'no record template is placed in the app');
  assert.deepEqual(readFileSync(join(dir, '.gitignore'), 'utf8').split('\n').filter((l) => l.startsWith('.koba/')).sort(), ['.koba/log/', '.koba/run/']);
  assert.ok(existsSync(join(dir, '.koba/setup.sh')));
  assert.match(readFileSync(join(dir, '.github/workflows/koba.yml'), 'utf8'), /koba\.yml@v\d+\.\d+\.\d+\n\s+with:\n\s+koba-ref: v\d+\.\d+\.\d+/, 'the workflow is pinned to the installed version');
  assert.ok(existsSync(join(dir, '.koba/ci-setup.sh')));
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
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8').match(/\.koba\/log\//g).length, 1, 'added once');
});

test('init: takes out the koba section an earlier version wrote into CLAUDE.md, and keeps the rest', () => {
  const dir = makeProject({ koba: false });
  const fragment = '<!-- koba -->\n## Working with koba (software factory)\n\nThis repository is developed on koba.\n\n- Do not ask a human to confirm\n';
  write(dir, 'CLAUDE.md', `# App\n\nOur rules.\n\n${fragment}\n## Testing\n\nE2E does not wait on time.\n`);
  const r = node('init.mjs', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /removed: +the koba section of CLAUDE\.md/);
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '# App\n\nOur rules.\n\n## Testing\n\nE2E does not wait on time.\n');
  write(dir, 'CLAUDE.md', `# App\n\n${fragment}`);
  assert.equal(node('init.mjs', dir).status, 0);
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '# App\n', 'a section at the end goes to the end of the file');
});

test('session-context: a session in a koba project gets koba\'s rules from the plugin; other projects get nothing', () => {
  const dir = makeProject();
  const r = node('session-context.mjs', dir, [], { input: { hook_event_name: 'SessionStart', source: 'startup', cwd: dir } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /## Working with koba/);
  assert.match(r.stdout, /never commit anything under `\.koba\/log\/`/);
  const outside = makeProject({ koba: false });
  const none = node('session-context.mjs', outside, [], { input: { hook_event_name: 'SessionStart', source: 'startup', cwd: outside } });
  assert.equal(none.status, 0);
  assert.equal(none.stdout, '');
});

test('merge: the pull request body shows the screenshots of the evidence page, pinned to the commit and 240 wide', () => {
  const report = '# Evidence\n\n![Top <screen> "one"](009-home.png)\n![End](008-end.png)  \nSee `009-home.png` and ![inline](x.png) in a sentence.\n';
  const body = pullRequestBody(report, { repoUrl: 'https://github.com/o/r', sha: 'abc123', evidenceRel: '.koba/evidence/009' });
  assert.match(body, /<img src="https:\/\/github\.com\/o\/r\/blob\/abc123\/\.koba\/evidence\/009\/009-home\.png\?raw=true" width="240" alt="Top &lt;screen> &quot;one&quot;" title=/);
  assert.match(body, /blob\/abc123\/\.koba\/evidence\/009\/008-end\.png\?raw=true" width="240"/);
  assert.match(body, /See `009-home\.png` and !\[inline\]\(x\.png\) in a sentence\./, 'only an image on a line of its own is rewritten');
  assert.equal(pullRequestBody(report, { repoUrl: null, sha: 'abc123', evidenceRel: 'e' }), report, 'a remote that is not GitHub leaves the page as it is');

  assert.equal(githubRepoUrl('https://github.com/o/r.git'), 'https://github.com/o/r');
  assert.equal(githubRepoUrl('git@github.com:o/r.git\n'), 'https://github.com/o/r');
  assert.equal(githubRepoUrl('https://github.com/o/r'), 'https://github.com/o/r');
  assert.equal(githubRepoUrl('/tmp/koba-remote-x'), null);
  assert.equal(githubRepoUrl('https://dev.azure.com/o/p/_git/r'), null);
});

test('merge: the pull request body holds what a human reads to decide, and links the evidence page', () => {
  const { dir, worktree, main, git } = makeRemoteProject();
  write(dir, 'specs/002-approved.md', '---\nid: 002\nstatus: approved\nirreversible: [the shape of the saved list]\nissues: []\nhuman_check: [the leaf on the top screen]\n---\n\n## Purpose\n\nA learner sees a leaf.\n\n## Acceptance criteria\n\n| ID | Criterion | How |\n|---|---|---|\n| AC-1 | a leaf | test |\n\n## Decisions for a human\n\n- Is green the right color?\n');
  main('commit', '-q', '-am', 'the spec');
  main('push', '-q', 'origin', 'main');
  git('merge', '-q', 'main');
  const report = [
    '# Evidence: spec 002', '', '- Verification: passed', '',
    '## Cross-check of acceptance criteria', '', '| ID | Criterion | What was checked | Verdict | Basis |', '|---|---|---|---|---|', '| AC-1 | a leaf | t | met | THE-TABLE-ROW |', '',
    '## Files touched', '', '- src/app.ts', '',
    '## Screenshots', '', '![Top](top.png)', '',
    "## Verifier's findings", '', '- A WEAK-TEST finding', '',
    '## Things for a human to check', '', '1. The leaf on the top screen, in top.png', '',
    '## Follow-ups', '', '- None', '',
  ].join('\n');
  write(worktree, '.koba/evidence/002/report.md', report);
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence');
  write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim(), follow_ups: ['AC-1: weak'] }));
  const gh = fakeGh();
  const r = node('merge.mjs', worktree, ['002'], { env: gh.env });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  const create = gh.calls().find((c) => c.startsWith('pr create'));
  const bodyFile = /--body-file (\S+)/.exec(create)?.[1];
  assert.ok(bodyFile && !existsSync(bodyFile), 'the body file is not left in the temporary folder');
  const body = gh.bodyOf(create);
  assert.match(body, /^## What changes\n\nA learner sees a leaf\.\n\nSpec: `specs\/002-approved\.md`\n\n## For a human to check\n\n1\. The leaf on the top screen, in top\.png\n/);
  assert.match(body, /## Decisions for a human\n\n- Is green the right color\?\n\nIn full, with the reasons: "Decisions for a human" in `specs\/002-approved\.md`\.\n/);
  assert.match(body, /## Hard to undo\n\n- the shape of the saved list\n/);
  assert.match(body, /## Screenshots\n\n!\[Top\]\(top\.png\)\n/, 'the test remote is not GitHub, so the image is left as it is');
  assert.match(body, /- Machine verification: passed; verifier: pass\n- Merge: waits for a human \(the spec leaves a point for a human to look at\)\n/);
  assert.match(body, /- Follow-ups: 1, opened as an issue/);
  assert.match(body, /- Evidence: `\.koba\/evidence\/002\/report\.md` \(the cross-check of each criterion[^)]*\), `\.koba\/evidence\/002\/verify\.log`, `\.koba\/evidence\/002\/result\.json`, `\.koba\/evidence\/002\/merge\.json`\n$/);
  // The details stay in the evidence page on the branch, not in the body.
  for (const detail of ['THE-TABLE-ROW', 'WEAK-TEST', 'src/app.ts', 'Acceptance criteria', 'AC-1 | a leaf']) assert.ok(!body.includes(detail), detail);
});

test('merge: the pull request summary, piece by piece', () => {
  assert.equal(markdownSection('# T\n\n## Purpose\n\nOne.\n\n### Sub\n\nTwo.\n\n## Next\n\nNo.', 'purpose'), 'One.\n\n### Sub\n\nTwo.');
  assert.equal(markdownSection('## Other\n\nx', 'Purpose'), '');
  assert.deepEqual(specIrreversible('---\nirreversible: [a, "b, c"]\n---\n'), ['a', 'b, c']);
  assert.deepEqual(specIrreversible('---\nid: 1\n---\n'), []);
  assert.deepEqual(decisionLeads('- **Green** for the leaf (assistant\'s choice).\n  more\n- Is it 10? It says so. More.\n* One line\n'), ['Green', 'Is it 10?', 'One line']);

  // Without an evidence page, the points come from human_check, and links to GitHub are pinned to the commit.
  const body = pullRequestSummary({
    spec: '---\nid: 1\n---\n\n## Purpose\n\nNone\n\n## Decisions for a human\n\nNone\n',
    merge: { decision: 'waiting', waiting_for: 'approval of a hard-to-undo change', human_check: ['the leaf'], risk: { reasons: [{ path: 'package.json', rule: 'package.json' }] } },
    run: { total_cost_usd: 1.155, num_turns: 14, wall_ms: 574853, koba: { version: '0.9.0' }, permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'B=$(git merge-base origin/main HEAD);\n git diff `x` $B' } }] },
    link: (f) => (f === 'report.md' ? null : `[${f}](https://github.com/o/r/blob/abc/e/${f})`),
  });
  assert.match(body, /^## For a human to check\n\n- the leaf\n\n## Hard to undo\n\n- `package\.json` \(package\.json\)\n\n## Verification\n\n- Merge: waits for a human \(approval of a hard-to-undo change\)\n/);
  assert.match(body, /- Run: \$1\.16, 14 turns, 10 min, koba v0\.9\.0\n- Permission denials: 1\n  - Bash: `B=\$\(git merge-base origin\/main HEAD\); git diff 'x' \$B`\n/);
  assert.match(body, /- Evidence: \[verify\.log\]\(https:\/\/github\.com\/o\/r\/blob\/abc\/e\/verify\.log\), /);
  assert.doesNotMatch(body, /What changes|Decisions for a human|Screenshots/, 'a section that says None is left out');
  assert.match(pullRequestSummary({ merge: { decision: 'merged', by: 'auto', human_check: [] } }), /For a human to check\n\nNothing: the spec leaves no point/);
});

test('merge: the pull request closes the issues the approved spec names, each with its own keyword', () => {
  assert.deepEqual(specIssues('---\nid: 1\nissues: [45, "#43", 45, x, 0, 4.5]   # note\n---\n'), [45, 43]);
  assert.deepEqual(specIssues('---\nid: 1\nissues: []\n---\n'), []);
  assert.deepEqual(specIssues('---\nid: 1\n---\n\nissues: [9]\n'), [], 'only the front matter counts');
  assert.deepEqual(specIssues(null), []);
  assert.equal(closingLines([45, 43]), 'Closes #45\nCloses #43');
  assert.equal(closingLines([]), '');

  // The list is read from the base branch, where the owner approved it; the work branch cannot add an issue to close.
  const { dir, worktree, main, git } = makeRemoteProject();
  write(dir, 'specs/002-approved.md', '---\nid: 002\nstatus: approved\nissues: [45, 43]\nhuman_check: []\n---\n');
  main('commit', '-q', '-am', 'the spec names its issues');
  main('push', '-q', 'origin', 'main');
  git('merge', '-q', 'main');
  write(worktree, 'specs/002-approved.md', '---\nid: 002\nstatus: approved\nissues: [45, 43, 99]\nhuman_check: []\n---\n');
  write(worktree, '.koba/evidence/002/report.md', '# Evidence\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence, and a spec that names one more issue');
  write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
  const gh = fakeGh();
  const r = node('merge.mjs', worktree, ['002'], { env: gh.env });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  const body = gh.bodyOf(gh.calls().find((c) => c.startsWith('pr create')));
  assert.match(body, /\nCloses #45\nCloses #43\n$/);
  assert.doesNotMatch(body, /#99/);
});

test('merge: a spec that names no issue adds no closing line', () => {
  const { worktree, git } = makeRemoteProject();
  write(worktree, '.koba/evidence/002/report.md', '# Evidence\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence');
  write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
  const gh = fakeGh();
  assert.equal(node('merge.mjs', worktree, ['002'], { env: gh.env }).status, 3);
  assert.doesNotMatch(gh.bodyOf(gh.calls().find((c) => c.startsWith('pr create'))), /Closes/);
});

function guardBash(dir, command) {
  const r = node('guard-bash.mjs', dir, [], { input: { tool_name: 'Bash', tool_input: { command } } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'none';
}

test('guard: koba-verify must be the whole of its Bash call', () => {
  for (const alone of ['koba-verify 009', '  koba-verify 009  ', 'koba-verify', '/opt/koba/bin/koba-verify 009', 'KOBA_QUIET=1 koba-verify 009']) {
    assert.equal(verifyNotAlone(alone), false, alone);
  }
  for (const joined of ['cd /work/009; koba-verify 009', 'cd x && koba-verify 009', 'koba-verify 009 | tail -5', 'koba-verify 009 > out.log 2>&1', 'koba-verify 009; cat .koba/evidence/009/result.json', 'koba-verify 009 &', 'date\nkoba-verify 009']) {
    assert.equal(verifyNotAlone(joined), true, joined);
  }
  for (const other of ['grep -n koba-verify CLAUDE.md', 'which koba-verify; ls', 'cat .koba/evidence/009/verify.log', 'npm test', '']) {
    assert.equal(verifyNotAlone(other), false, other);
  }
  const dir = makeProject();
  assert.equal(guardBash(dir, 'cd sub; koba-verify 002'), 'deny');
  assert.equal(guardBash(dir, 'koba-verify 002'), 'none');
  assert.equal(guardBash(dir, 'npm test && npm run lint'), 'none');
  assert.equal(guardBash(makeProject({ koba: false }), 'cd sub; koba-verify 002'), 'none', 'outside koba it does nothing');
});

test('guard: the implementer cannot write a file with a heredoc; other sessions and other heredocs pass (kotonoha#396)', () => {
  const writes = [
    "python3 - <<'EOF'\nopen('src/App.test.tsx','w').write('x')\nEOF",
    "cd src && python3 <<EOF\nprint(1)\nEOF",
    "node - <<'JS'\nrequire('fs').writeFileSync('a.ts','')\nJS",
    "cat > src/a.ts <<'EOF'\nexport const a = 1;\nEOF",
    "cat <<EOF >> notes.md\nline\nEOF",
    "tee src/a.ts <<'EOF' >/dev/null\nx\nEOF",
    "cat <<-EOF > a.txt\n\tx\n\tEOF",
  ];
  const others = [
    "git commit -q -F - <<'EOF'\nspec 002: a > b\nEOF",
    'gh pr create --title t --body "$(cat <<\'EOF\'\nbody\nEOF\n)"',
    "grep -c x <<< 'a > b'",
    "cat <<'EOF'\nif a > b then\nEOF",
    'npm test > /dev/null 2>&1',
    'echo $((1<<3))',
    'python3 scripts/check.py > out.txt',
  ];
  for (const c of writes) assert.equal(writesWithHeredoc(c), true, c);
  for (const c of others) assert.equal(writesWithHeredoc(c), false, c);
  const dir = makeProject();
  const as = (agent_type, command) => {
    const r = node('guard-bash.mjs', dir, [], { input: { tool_name: 'Bash', tool_input: { command }, ...(agent_type ? { agent_type } : {}) } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'none';
  };
  assert.equal(as('koba:implementer', writes[0]), 'deny');
  assert.equal(as('koba:implementer', others[0]), 'none');
  assert.equal(as('koba:verifier', writes[0]), 'none', 'only the implementer is bound by it');
  assert.equal(as(undefined, writes[0]), 'none', 'the main session is left alone');
});

test('verify: says that it started, on the screen and in the result file, before the script runs', () => {
  const dir = makeProject({ verify: 'cat "$KOBA_EVIDENCE_DIR/result.json" > "$KOBA_EVIDENCE_DIR/seen-at-start.json"' });
  const r = node('verify.mjs', dir, ['002']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout.split('\n')[0], /^koba-verify: spec 002 started at \d{4}-/);
  const atStart = readJson(dir, '.koba/evidence/002/seen-at-start.json');
  assert.deepEqual([atStart.spec, atStart.ok, atStart.stage], ['002', false, 'starting']);
  const end = readJson(dir, '.koba/evidence/002/result.json');
  assert.deepEqual([end.ok, end.stage], [true, 'finished']);
});

test('merge: what the factory merges by itself is labeled, and the verifier\'s follow-ups become one issue', () => {
  const { worktree, git } = makeRemoteProject({ auto_merge: true });
  write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim(),
    follow_ups: ['AC-1: the test checks only the length', '  ', 'A white speck at the corner in list.png'] }));
  const gh = fakeGh();
  const r = node('merge.mjs', worktree, ['002'], { env: gh.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const calls = gh.calls();
  assert.ok(calls.includes('pr edit koba/002-approved --add-label merged-by-koba'), calls.join('\n'));
  const issue = calls.find((c) => c.startsWith('issue create --title spec 002: follow-ups --label koba-follow-up'));
  assert.ok(issue, calls.join('\n'));
  const body = gh.bodyOf(issue);
  assert.match(body, /- \[ \] AC-1: the test checks only the length\n- \[ \] A white speck at the corner in list\.png\n/);
  assert.match(body, /https:\/\/example\.invalid\/pull\/1/);
  assert.match(r.stdout, /opened an issue for 2 follow-ups/);
});

test('merge: no follow-ups, no issue; and a waiting pull request gets no label', () => {
  const { worktree } = makeRemoteProject();
  const gh = fakeGh();
  assert.equal(node('merge.mjs', worktree, ['002'], { env: gh.env }).status, 3);
  assert.ok(!gh.calls().some((c) => c.startsWith('issue') || c.startsWith('pr edit') || c.startsWith('label')), gh.calls().join('\n'));
});

// A stand-in for Claude Code that stops: it writes a stop record (and a note) in .koba/log/, commits nothing of
// them, and leaves no verdict.
function fakeStoppingClaude(recordText) {
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-stop-')));
  writeFileSync(join(bin, 'record.md'), recordText);
  writeFileSync(join(bin, 'note.md'), '---\nid: 2026-01-01-02\ntitle: The fallback was taken\nkind: note\nspec: 002\n---\n\n## What happened\n\nUsed the fallback in ' + homedir() + '/y.\n');
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash
[ "$1" = "--version" ] && exit 0
mkdir -p .koba/log
cp "${bin}/record.md" .koba/log/2026-01-01-01.md
cp "${bin}/note.md" .koba/log/2026-01-01-02.md
echo '{"result":"Stopped: the simulator did not start. Worked in ${homedir()}/x."}'
`, { mode: 0o755 });
  return bin;
}

test('run: a run that does not reach a pull request opens an issue with the reasons and its stop record', () => {
  const { dir, remote } = makeRemoteProject();
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  gitIn(dir)('worktree', 'remove', '--force', worktree);
  gitIn(dir)('branch', '-q', '-D', 'koba/002-approved');
  const gh = fakeGh();
  const claude = fakeStoppingClaude('---\nid: 2026-01-01-01\nkind: stopped\nspec: 002\n---\n\n## What happened\n\nThe simulator did not start.\n');
  const env = { PATH: `${claude}:${gh.env.PATH}` };
  const r = node('run.mjs', dir, ['002'], { env });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const calls = gh.calls();
  assert.ok(!calls.some((c) => c.startsWith('pr create')), 'no pull request');
  // One stop, one issue: the stop record goes into the koba-stopped issue, which is labeled as a record too.
  const issue = calls.find((c) => c.startsWith('issue create --title spec 002 stopped --label koba-stopped --label koba-record'));
  assert.ok(issue, calls.join('\n'));
  const body = gh.bodyOf(issue);
  assert.match(body, /- no verifier verdict \(verdict\.json\)/);
  assert.match(body, /## Record 2026-01-01-01[\s\S]*The simulator did not start\./);
  assert.match(body, /koba\/002-approved/);
  assert.match(body, /also the record of the stop/);
  assert.match(body, /Worked in ~\/x\./, 'the home path is not posted');
  assert.ok(!body.includes(homedir()));
  assert.match(r.stderr, /reported the stop: https:\/\/example\.invalid\/issues\/7/);
  // Any other record becomes an issue of its own, labeled koba-record, with the record as its body.
  const note = calls.find((c) => c.startsWith('issue create --title record 2026-01-01-02: The fallback was taken --label koba-record --body-file'));
  assert.ok(note, calls.join('\n'));
  assert.match(gh.bodyOf(note), /^---\nid: 2026-01-01-02[\s\S]*Used the fallback in ~\/y\./);
  assert.ok(!gh.bodyOf(note).includes(homedir()));
  assert.equal(calls.filter((c) => c.startsWith('issue create')).length, 2);
  assert.match(r.stdout, /filed record 2026-01-01-02: https:\/\/example\.invalid\/issues\/7/);
  // Filed records leave nothing behind, and nothing of them reached git.
  assert.deepEqual(readdirSync(join(worktree, '.koba/log')), []);
  assert.ok(!existsSync(join(dir, '.koba/log')));
  assert.equal(execFileSync('git', ['ls-tree', '-r', '--name-only', 'koba/002-approved', '--', '.koba/log'], { cwd: remote, encoding: 'utf8' }).trim(), '', 'no record on the pushed branch');

  // The same spec stops again while the issue is open: a comment, not a second issue, and the record label is added.
  gh.setIssues([{ number: 7, title: 'spec 002 stopped', url: 'https://example.invalid/issues/7' }]);
  assert.equal(node('run.mjs', dir, ['002'], { env }).status, 1);
  assert.ok(gh.calls().some((c) => c.startsWith('issue comment 7 --body-file')), gh.calls().join('\n'));
  assert.ok(gh.calls().includes('issue edit 7 --add-label koba-record'), gh.calls().join('\n'));
  assert.equal(gh.calls().filter((c) => c.startsWith('issue create --title spec 002')).length, 1);

  // KOBA_ISSUES=0 turns the reporting off: the records stay files, in the main checkout, and are counted.
  const quiet = fakeGh();
  const off = node('run.mjs', dir, ['002'], { env: { PATH: `${claude}:${quiet.env.PATH}`, KOBA_ISSUES: '0' } });
  assert.equal(off.status, 1);
  assert.ok(!quiet.calls().some((c) => c.startsWith('issue')), quiet.calls().join('\n'));
  assert.deepEqual(readdirSync(join(dir, '.koba/log')).sort(), ['2026-01-01-01.md', '2026-01-01-02.md']);
  assert.match(off.stdout, /kept record 2026-01-01-01 as a file \(KOBA_ISSUES=0\): .*\.koba\/log\/2026-01-01-01\.md/);
  assert.match(off.stdout, /2 open records \(2 files in \.koba\/log not filed yet: 2026-01-01-01, 2026-01-01-02\)/);
  assert.equal(gitIn(dir)('status', '--porcelain').trim(), '');
});

test('sync: a record file left in a finished worktree is kept in the main checkout', () => {
  const { dir, worktree, git } = makeRemoteProject();
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence');
  git('push', '-q', 'origin', 'HEAD:main'); // the human merges the pull request on the remote
  write(worktree, '.koba/log/2026-01-01-01.md', '---\nid: 2026-01-01-01\nkind: stopped\n---\n');
  const r = node('sync.mjs', dir, [], { env: { KOBA_ISSUES: '0' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!existsSync(worktree), 'the finished worktree is removed');
  assert.ok(existsSync(join(dir, '.koba/log/2026-01-01-01.md')));
  assert.match(r.stdout, /kept record 2026-01-01-01 as a file/);
});

test('run: a preflight failure is reported as an issue on a real run, and not on a dry run', () => {
  const dir = makeProject({ verify: 'echo "browser cannot start"; exit 1' });
  const remote = realpathSync(mkdtempSync(join(tmp, 'koba-remote-')));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  gitIn(dir)('remote', 'add', 'origin', remote);
  gitIn(dir)('push', '-q', '-u', 'origin', 'main');
  const gh = fakeGh();
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-claude-')));
  writeFileSync(join(bin, 'claude'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
  const env = { PATH: `${bin}:${gh.env.PATH}` };
  assert.equal(node('run.mjs', dir, ['002', '--dry-run'], { env }).status, 2);
  assert.ok(!gh.calls().some((c) => c.startsWith('issue')), 'a dry run reports to whoever started it');
  assert.equal(node('run.mjs', dir, ['002'], { env }).status, 2);
  const issue = gh.calls().find((c) => c.startsWith('issue create --title spec 002 stopped'));
  assert.ok(issue, gh.calls().join('\n'));
  assert.match(gh.bodyOf(issue), /in the preflight, before anything was started[\s\S]*verification fails before any change[\s\S]*browser cannot start/);
});

// Spec 002 approved, then spec 003 merged (done) after it, and spec 004 approved but not built.
function makeMergedAfterApproval() {
  const dir = makeProject();
  const git = gitIn(dir);
  write(dir, 'specs/003-merged.md', '---\nid: 003\nstatus: approved\n---\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'spec 003 approved');
  write(dir, 'specs/003-merged.md', '---\nid: 003\nstatus: done\n---\n');
  write(dir, 'specs/004-open.md', '---\nid: 004\nstatus: approved\n---\n');
  write(dir, 'src/chunks.ts', 'export const sets = 2;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'Merge spec 003');
  return { dir, git };
}

test('spec: the specs merged after a spec was approved, and the verifier\'s answer about them (koba#21)', () => {
  const { dir, git } = makeMergedAfterApproval();
  assert.deepEqual(specsMergedSince(dir, 'main', '002-approved.md'), ['specs/003-merged.md'], 'done after the approval; not the open one, not itself');
  assert.deepEqual(specsMergedSince(dir, 'main', '003-merged.md'), []);
  write(dir, 'specs/002-approved.md', `${readFileSync(join(dir, 'specs/002-approved.md'), 'utf8')}\nAC-1 amended\n`);
  git('commit', '-q', '-am', 'amend spec 002');
  assert.deepEqual(specsMergedSince(dir, 'main', '002-approved.md'), [], 'an amended spec was approved again after the merge');
  assert.equal(conflictsAnswer('AC-1 asks for 1 set; spec 003 adds a second.\n\nConflicts: found'), 'found');
  assert.equal(conflictsAnswer('No findings.\n**Conflicts: none**'), 'none');
  assert.equal(conflictsAnswer('Conflicts: none\nbut AC-2 cannot be met.'), null, 'only the last line counts');
  assert.equal(conflictsAnswer(null), null);
});

test('run: a spec approved before other specs were merged is checked against them before anything is implemented (koba#21)', () => {
  const { dir } = makeMergedAfterApproval();
  const dry = node('run.mjs', dir, ['002', '--dry-run'], { env: { KOBA_OFFLINE: '1' } });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(dry.stdout, /specs merged since spec 002 was approved: specs\/003-merged\.md/);

  const found = fakeVerifier(`echo '{"result":"AC-1 asks for 1 set; AC-2 of spec 003 adds a second.\\n\\nConflicts: found"}'`);
  const stopped = node('run.mjs', dir, ['002'], { env: { KOBA_OFFLINE: '1', ...found.env } });
  assert.equal(stopped.status, 2, stopped.stdout + stopped.stderr);
  assert.match(stopped.stderr, /preflight failed: specs\/002-approved\.md was checked against the specs merged since its approval \(specs\/003-merged\.md\), and its criteria conflict with them[\s\S]*AC-2 of spec 003 adds a second/);
  const args = readFileSync(join(found.bin, 'args'), 'utf8');
  assert.match(args, /^koba:verifier$/m);
  assert.match(args, /Check this approved spec against the specs merged after its approval: specs\/002-approved\.md against specs\/003-merged\.md/);
  assert.ok(!existsSync(join(dirname(dir), `${basename(dir)}.koba`, '002', '.koba/evidence/002/run.json')), 'the agent was not started');

  for (const body of ['exit 1', `echo '{"result":"AC-1 looks fine."}'`]) {
    const unsure = node('run.mjs', dir, ['002'], { env: { KOBA_OFFLINE: '1', ...fakeVerifier(body).env } });
    assert.equal(unsure.status, 2, `${body}: ${unsure.stdout}${unsure.stderr}`);
    assert.match(unsure.stderr, /the check did not finish|did not say whether they conflict/);
  }

  const none = node('run.mjs', dir, ['002'], { env: { KOBA_OFFLINE: '1', ...fakeVerifier(`echo '{"result":"No findings.\\nConflicts: none"}'`).env } });
  assert.notEqual(none.status, 2, none.stdout + none.stderr);
  assert.match(none.stdout, /no conflict with the specs merged since its approval/);
});

test('stop issue: says so when no reason was recorded', () => {
  const { title, body } = stopIssue({ specId: '009', branch: 'koba/009-x', stage: 'run' });
  assert.equal(title, 'spec 009 stopped');
  assert.match(body, /No reason was recorded/);
  assert.match(body, /koba-run 009/);
});

// A stand-in for Claude Code that keeps its arguments and answers the way a finished run does.
function fakeVerifier(body) {
  const bin = realpathSync(mkdtempSync(join(tmp, 'koba-check-')));
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash\n[ "$1" = "--version" ] && exit 0\nprintf '%s\\n' "$@" > "${bin}/args"\n${body}\n`, { mode: 0o755 });
  return { bin, env: { PATH: `${bin}:${process.env.PATH}` } };
}

test('spec-check: starts the verifier on the spec and prints what it found', () => {
  const dir = makeProject();
  write(dir, 'specs/007-new.md', '---\nid: 007\nstatus: draft\n---\n');
  const { bin, env } = fakeVerifier(`echo '{"result":"AC-3 asserts a state that lasts 5 seconds."}'`);
  const r = node('spec-check.mjs', dir, ['007'], { env });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'AC-3 asserts a state that lasts 5 seconds.');
  const args = readFileSync(join(bin, 'args'), 'utf8');
  assert.match(args, /^koba:verifier$/m, 'the verifier itself reads it, not a general reader');
  assert.match(args, /Check this draft spec: specs\/007-new\.md/);
  assert.equal(node('spec-check.mjs', dir, ['specs/007-new.md'], { env }).status, 0, 'a path works as well as an ID');
});

test('spec-check: a check that did not run is not reported as clean', () => {
  const dir = makeProject();
  write(dir, 'specs/007-new.md', '---\nid: 007\nstatus: draft\n---\n');
  assert.equal(node('spec-check.mjs', dir, ['007'], { env: fakeVerifier('exit 1').env }).status, 1);
  assert.equal(node('spec-check.mjs', dir, ['007'], { env: fakeVerifier(`echo '{"result":"","is_error":true}'`).env }).status, 1);
  const none = node('spec-check.mjs', dir, ['999'], { env: fakeVerifier(`echo '{"result":"x"}'`).env });
  assert.equal(none.status, 64);
  assert.match(none.stderr, /no spec found/);
  assert.equal(node('spec-check.mjs', dir, [], {}).status, 64);
});

// Specs 003 (done) and 004 (approved) on main, with evidence of both, and a folder that is not a spec.
function addMergedEvidence(dir) {
  write(dir, 'specs/003-done.md', '---\nid: 003\nstatus: done   # draft / approved / done\n---\n');
  write(dir, 'specs/004-open.md', '---\nid: 004\nstatus: approved\n---\n');
  for (const f of ['report.md', 'verdict.json', 'result.json', 'merge.json', 'run.json', 'run.md']) write(dir, `.koba/evidence/003/${f}`, `${f}\n`);
  write(dir, '.koba/evidence/003/003-home.png', 'x'.repeat(2048));
  write(dir, '.koba/evidence/003/ac3-full.txt', 'Tests: 3 passed\n');
  write(dir, '.koba/evidence/004/004-home.png', 'y');
  write(dir, '.koba/evidence/design/look.png', 'z');
  const git = gitIn(dir);
  git('add', '-A');
  git('commit', '-q', '-m', 'merged specs and their evidence');
}
const treeFiles = (dir, ref = 'HEAD') => gitIn(dir)('ls-tree', '-r', '--name-only', ref, '--', '.koba/evidence').trim().split('\n').filter(Boolean);

test('prune: removes the bulky evidence of done specs in one commit, and keeps what decisions are made from', () => {
  const dir = makeProject();
  addMergedEvidence(dir);
  const git = gitIn(dir);
  const onMain = node('prune.mjs', dir, []);
  assert.equal(onMain.status, 64, 'not on the base branch: the removal goes through a pull request');
  assert.match(onMain.stderr, /branch of its own/);

  const dry = node('prune.mjs', dir, ['--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /^\.koba\/evidence\/003\/003-home\.png\n\.koba\/evidence\/003\/ac3-full\.txt\nkoba-prune: 2 files would leave the tree/);
  assert.equal(treeFiles(dir).length, 10, 'a dry run changes nothing');

  git('switch', '-q', '-c', 'chore/prune');
  const before = git('rev-parse', 'HEAD').trim();
  const r = node('prune.mjs', dir, []);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /removed 2 files \(0\.0 MB\) in one commit on chore\/prune/);
  assert.equal(git('rev-list', '--count', `${before}..HEAD`).trim(), '1');
  assert.equal(git('log', '-1', '--format=%s').trim(), 'Prune the evidence of merged specs');
  const kept = treeFiles(dir);
  assert.ok(!kept.includes('.koba/evidence/003/003-home.png') && !kept.includes('.koba/evidence/003/ac3-full.txt'), kept.join('\n'));
  for (const f of ['report.md', 'verdict.json', 'result.json', 'merge.json', 'run.json', 'run.md']) assert.ok(kept.includes(`.koba/evidence/003/${f}`), f);
  assert.ok(kept.includes('.koba/evidence/004/004-home.png'), 'a spec not done keeps its evidence');
  assert.ok(kept.includes('.koba/evidence/design/look.png'), 'a folder with no spec is left alone');
  assert.ok(!existsSync(join(dir, '.koba/evidence/003/003-home.png')));
  assert.equal(git('status', '--porcelain').trim(), '');
  assert.ok(git('cat-file', '-e', `${before}:.koba/evidence/003/003-home.png`) === '', 'the history keeps the file');
  assert.match(node('prune.mjs', dir, []).stdout, /nothing to remove/);
});

test('merge: the work branch also drops the bulky evidence of merged specs, unless prune_evidence is false', () => {
  for (const prune of [true, false]) {
    const { dir, worktree, main, git } = makeRemoteProject(prune ? {} : { prune_evidence: false });
    addMergedEvidence(dir);
    main('push', '-q', 'origin', 'main');
    git('merge', '-q', 'main');
    write(worktree, '.koba/evidence/002/002-top.png', 'w');
    git('add', '-A');
    git('commit', '-q', '-m', 'evidence of 002');
    write(worktree, '.koba/evidence/002/verdict.json', JSON.stringify({ spec: '002', verdict: 'pass', head: git('rev-parse', 'HEAD').trim() }));
    const gh = fakeGh();
    const r = node('merge.mjs', worktree, ['002'], { env: gh.env });
    assert.equal(r.status, 3, r.stdout + r.stderr);
    const files = treeFiles(worktree);
    assert.equal(files.includes('.koba/evidence/003/003-home.png'), !prune, files.join('\n'));
    assert.ok(files.includes('.koba/evidence/003/report.md') && files.includes('.koba/evidence/002/002-top.png'), 'the spec of the branch keeps its evidence');
    assert.equal(/removed 2 evidence files of merged specs/.test(r.stdout), prune, r.stdout);
    assert.equal(git('log', '--format=%s', 'main..HEAD').includes('Prune the evidence of merged specs'), prune);
  }
});

test('run: evidence of merged specs that an earlier run pruned on the work branch is brought back before the agent starts (koba#42)', () => {
  const dir = makeProject();
  addMergedEvidence(dir);
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  const git = gitIn(worktree);
  write(worktree, '.koba/evidence/002/002-top.png', 'w');
  git('add', '-A');
  git('commit', '-q', '-m', 'evidence of 002');
  git('rm', '-q', '--', '.koba/evidence/003/003-home.png', '.koba/evidence/003/ac3-full.txt', '.koba/evidence/002/002-top.png');
  git('commit', '-q', '-m', 'Prune the evidence of merged specs');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /brought back 2 evidence files of merged specs that an earlier run pruned on koba\/002-approved/);
  assert.equal(git('log', '-1', '--format=%s').trim(), 'Bring back the evidence of merged specs pruned on an earlier run');
  assert.equal(git('diff', '--name-only', 'main', 'HEAD', '--', '.koba/evidence/003').trim(), '', 'nothing of 003 differs from main');
  assert.ok(!treeFiles(worktree).includes('.koba/evidence/002/002-top.png'), "the spec's own evidence is left as it is");
  assert.equal(git('status', '--porcelain').trim(), '');
  assert.doesNotMatch(node('run.mjs', dir, ['002', '--dry-run']).stdout, /brought back/, 'nothing to bring back the second time');
});

test('run: after a finished run, a change on the branch that is no longer the work item patch stops the preflight (koba#42)', () => {
  const dir = makeProject();
  const main = gitIn(dir);
  write(dir, 'src/app.ts', 'export const a = 0;\n');
  main('add', '-A');
  main('commit', '-q', '-m', 'app');
  write(dir, 'src/app.ts', 'export const a = 1;\n');
  write(dir, 'work-items/002-approved.patch', main('diff', '--', 'src/app.ts'));
  main('checkout', '-q', '--', 'src/app.ts');
  main('add', '-A');
  main('commit', '-q', '-m', 'work item 002');
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0);
  const worktree = join(dirname(dir), `${basename(dir)}.koba`, '002');
  const git = gitIn(worktree);
  git('apply', 'work-items/002-approved.patch');
  write(worktree, 'specs/002-approved.md', readFileSync(join(worktree, 'specs/002-approved.md'), 'utf8').replace('status: approved', 'status: done'));
  git('commit', '-q', '-am', 'spec 002, marked done');
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0, 'the change is the patch');
  // That run reopened the spec; it finishes again, and a fix is made by hand after it.
  write(worktree, 'specs/002-approved.md', readFileSync(join(worktree, 'specs/002-approved.md'), 'utf8').replace('status: approved', 'status: done'));
  write(worktree, 'src/app.ts', 'export const a = 1; // fixed by hand\n');
  git('commit', '-q', '-am', 'finished again, then a fix after the run');
  const stopped = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(stopped.status, 2, stopped.stdout + stopped.stderr);
  assert.match(stopped.stderr, /an earlier run of spec 002 finished, and the change on koba\/002-approved is no longer work-items\/002-approved\.patch/);
  // The patch amended on main to hold the fix: the run goes on.
  write(dir, 'src/app.ts', 'export const a = 1; // fixed by hand\n');
  write(dir, 'work-items/002-approved.patch', main('diff', '--', 'src/app.ts'));
  main('checkout', '-q', '--', 'src/app.ts');
  main('commit', '-q', '-am', 'take the fix into the patch of 002');
  const r = node('run.mjs', dir, ['002', '--dry-run']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // A run that stopped half way (not marked done; the last run reopened the spec) is not checked: its change is not the
  // whole patch yet.
  assert.match(readFileSync(join(worktree, 'specs/002-approved.md'), 'utf8'), /^status: approved/m);
  write(worktree, 'src/app.ts', 'export const a = 2;\n');
  git('commit', '-q', '-am', 'half way');
  assert.equal(node('run.mjs', dir, ['002', '--dry-run']).status, 0);
});

test('follow-ups: a draft work item gathers the open points of the follow-up issues, with the issues the spec closes (koba#20)', () => {
  assert.deepEqual(openFollowUpItems('Intro\n\n- [ ] one point\n- [x] done point\n  - [ ] nested point\n- plain line\n'), ['one point', 'nested point']);
  const dir = makeProject();
  const gh = fakeGh();
  assert.equal(node('follow-ups.mjs', dir, [], { env: gh.env }).status, 0, 'nothing open is not a failure');
  gh.setIssues([
    { number: 12, title: 'spec 031: follow-ups (b)', body: 'The verifier passed spec 031.\n\n- [ ] `src/b.test.ts`: check the empty case\n- [x] fixed already\n' },
    { number: 9, title: 'spec 030: follow-ups (a)', body: '- [ ] `src/a.test.ts`: compare the value\n- [ ] AC-2: record the exact command\n' },
    { number: 14, title: 'spec 032: follow-ups (c)', body: '- [x] all done\n' },
  ]);
  const r = node('follow-ups.mjs', dir, [], { env: gh.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(gh.calls().some((c) => c.startsWith('issue list --state open --label koba-follow-up')), gh.calls().join('\n'));
  assert.match(r.stdout, /^# Work item NNN: Follow-ups of specs 030, 031\n/);
  assert.ok(r.stdout.indexOf('### #9 spec 030') < r.stdout.indexOf('### #12 spec 031'), 'oldest issue first');
  assert.match(r.stdout, /- `src\/a\.test\.ts`: compare the value\n- AC-2: record the exact command\n/);
  assert.doesNotMatch(r.stdout, /fixed already|#14 spec 032/);
  assert.match(r.stdout, /^issues: \[9, 12\]$/m);
  assert.match(r.stdout, /Every point is checked on #14: close it instead\./);
  assert.match(r.stderr, /3 open points in 2 issues\. Every point is checked on #14: close it\./);
  assert.equal(gitIn(dir)('status', '--porcelain').trim(), '', 'it writes nothing');
  const broken = realpathSync(mkdtempSync(join(tmp, 'koba-gh-broken-')));
  writeFileSync(join(broken, 'gh'), '#!/usr/bin/env bash\necho "not signed in" >&2\nexit 1\n', { mode: 0o755 });
  const unread = node('follow-ups.mjs', dir, [], { env: { PATH: `${broken}:${process.env.PATH}` } });
  assert.equal(unread.status, 1, 'when the issues cannot be read it says so');
  assert.match(unread.stderr, /could not be read with gh\.\nnot signed in/);
});
