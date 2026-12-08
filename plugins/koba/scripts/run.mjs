// koba-run <spec ID> [--dry-run]
// Runs one approved spec through an unattended Claude Code, inside its own worktree.
// - Edits stay inside the worktree. What the shell may and may not do is set by the rules in .claude/settings.json
// - Operations that need confirmation are refused without waiting (--permission-prompts none)
// - Permission for koba-verify is passed by the launcher (--allowedTools), because in a folder that has not been
//   trusted, the allow rules in the repository's .claude/settings.json are ignored (record 2026-12-08-05)
// - Before starting, the environment is checked (preflight). If the run cannot reach the end, it stops here,
//   before any tokens are spent (records 2026-12-08-01, 03, 04, 05)
// - After Claude Code finishes, this script itself runs the merge gate, pushes the work branch, and opens a PR.
//   These need the browser, the keychain, and SSH keys, which the agent's sandbox does not have (record 2026-12-08-07)
// --dry-run runs the preflight, creates the worktree, and runs the setup, but does not start Claude Code.
//
// Exit codes  0: merged   3: waiting for human approval   1: conditions not met
//             2: preflight failed (nothing was started)   64: usage error
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, git, kobaVersion, loadConfig, tryGit, writeJson } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const specId = args.find((a) => !a.startsWith('--'));

function fail(message) {
  console.error(`koba-run: ${message}`);
  process.exit(64);
}

const top = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
if (!top) fail('run this inside a git repository.');
const config = loadConfig(top);
if (!config) fail('.koba/config.json not found.');
if (!specId) fail('usage: koba-run <spec ID> [--dry-run]');

const specFile = readdirSync(join(top, 'specs')).find((f) => f.startsWith(`${specId}-`) && f.endsWith('.md'));
if (!specFile) fail(`specs/${specId}-*.md not found.`);

// Approval is checked on the spec committed to the base branch (uncommitted rewrites are not looked at).
const committed = tryGit(top, ['show', `${config.base_branch}:specs/${specFile}`]);
if (committed === null) fail(`specs/${specFile} is not committed to ${config.base_branch}.`);
if (!/^status:\s*approved\b/m.test(/^---\n([\s\S]*?)\n---/.exec(committed)?.[1] ?? '')) {
  fail(`specs/${specFile} is not approved (set status: approved and commit it).`);
}

// Preflight: everything the run needs in order to reach the merge gate. Each failure says how to fix it.
function preflight(message) {
  console.error(`koba-run: preflight failed: ${message}`);
  process.exit(2);
}
const hasOrigin = tryGit(top, ['remote', 'get-url', 'origin']) !== null;
if (tryGit(top, ['var', 'GIT_AUTHOR_IDENT']) === null) {
  preflight('git cannot decide the commit identity here. Set user.name and user.email (or add the remote your git config keys on).');
}
if (!existsSync(join(top, '.koba', 'verify.sh'))) preflight('.koba/verify.sh not found.');
if (!dryRun && spawnSync('claude', ['--version'], { encoding: 'utf8' }).status !== 0) {
  preflight('the `claude` command is not on PATH.');
}
if (hasOrigin && process.env.KOBA_OFFLINE !== '1') {
  const remote = spawnSync('git', ['ls-remote', '--exit-code', 'origin', 'HEAD'], { cwd: top, encoding: 'utf8', timeout: 30000 });
  if (remote.status !== 0) {
    preflight(`cannot reach the remote "origin" (the work branch could not be pushed). Set KOBA_OFFLINE=1 to run without pushing.\n${(remote.stderr || '').trim()}`);
  }
}

const branch = `koba/${specFile.replace(/\.md$/, '')}`;
const worktree = join(dirname(top), `${basename(top)}.koba`, specId);
if (!existsSync(worktree)) {
  mkdirSync(dirname(worktree), { recursive: true });
  const exists = tryGit(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]) !== null;
  git(top, ['worktree', 'add', '-q', ...(exists ? [worktree, branch] : ['-b', branch, worktree, config.base_branch])]);
}
console.log(`koba-run: worktree ${worktree} (branch ${branch})`);

const setup = join(worktree, '.koba', 'setup.sh');
if (existsSync(setup)) {
  const r = spawnSync('bash', [setup], { cwd: worktree, stdio: 'inherit', env: { ...process.env, KOBA_MAIN_DIR: top } });
  if (r.status !== 0) fail('.koba/setup.sh failed.');
}
// Baseline: on an untouched work branch, verification must already pass. If it does not, the environment or the
// base branch is broken, and no implementation could ever pass.
const untouched = tryGit(worktree, ['rev-list', '--count', `${config.base_branch}..HEAD`]) === '0'
  && tryGit(worktree, ['status', '--porcelain']) === '';
if (untouched) {
  console.log('koba-run: preflight: running the baseline verification on the untouched branch…');
  const base = spawnSync('bash', [join(worktree, '.koba', 'verify.sh')], { cwd: worktree, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (base.status !== 0) {
    const tail = `${base.stdout || ''}${base.stderr || ''}`.trim().split('\n').slice(-15).join('\n');
    preflight(`verification fails before any change (exit code ${base.status}). Fix the environment or ${config.base_branch} first.\n${tail}`);
  }
}
if (dryRun) {
  console.log('koba-run: --dry-run, so Claude Code is not started.');
  process.exit(0);
}

const startedAt = Date.now();
const run = spawnSync(
  'claude',
  ['-p', `/koba:implement ${specId}`, '--plugin-dir', PLUGIN_ROOT, '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--allowedTools', 'Bash(koba-verify *)', '--output-format', 'json'],
  { cwd: worktree, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
);

// Keep the time and cost of the run in the evidence (input for measuring improvements to the foundation).
let summary = {};
try {
  summary = JSON.parse(run.stdout);
} catch {
  summary = { raw: run.stdout };
}
const evidenceDir = join(worktree, '.koba', 'evidence', specId);
mkdirSync(evidenceDir, { recursive: true });
const { result: text, ...meta } = summary;
// Evidence is committed and may be published: do not leave the local home path (it contains the user name) in it.
const redact = (value) => JSON.parse(JSON.stringify(value).split(JSON.stringify(homedir()).slice(1, -1)).join('~'));
writeJson(join(evidenceDir, 'run.json'), redact({ spec: specId, exit_code: run.status, wall_ms: Date.now() - startedAt, koba: kobaVersion(), ...meta }));
if (typeof text === 'string') writeFileSync(join(evidenceDir, 'run.md'), redact(text) + '\n');

console.log(typeof text === 'string' ? text : run.stdout);

// The run's own record goes into the branch, so that nothing is left uncommitted for the gate.
const evidenceRel = join('.koba', 'evidence', specId);
git(worktree, ['add', '--', evidenceRel]);
if (tryGit(worktree, ['diff', '--cached', '--quiet', '--', evidenceRel]) === null) {
  git(worktree, ['commit', '-q', '-m', `Evidence: spec ${specId} (run)`, '--', evidenceRel]);
}

// The merge gate runs here, outside the agent's sandbox.
console.log('\nkoba-run: running the merge gate…');
const gate = spawnSync('node', [join(here, 'merge.mjs'), specId], { cwd: worktree, stdio: 'inherit' });
const merge = existsSync(join(evidenceDir, 'merge.json')) ? JSON.parse(readFileSync(join(evidenceDir, 'merge.json'), 'utf8')) : null;

// Push the work branch and open a PR, so that the evidence can be reviewed on the remote. Failures here do not
// change the decision of the gate.
if (hasOrigin && process.env.KOBA_OFFLINE !== '1' && merge?.decision !== 'merged') {
  const pushed = spawnSync('git', ['push', '-q', '-u', 'origin', branch], { cwd: worktree, encoding: 'utf8' });
  if (pushed.status !== 0) {
    console.error(`koba-run: could not push ${branch}.\n${(pushed.stderr || '').trim()}`);
  } else if (spawnSync('gh', ['pr', 'view', branch, '--json', 'url'], { cwd: worktree, encoding: 'utf8' }).status !== 0) {
    const title = /^title:\s*(.+)$/m.exec(committed)?.[1]?.trim() || `spec ${specId}`;
    const report = join(evidenceDir, 'report.md');
    const pr = spawnSync('gh', ['pr', 'create', '--base', config.base_branch, '--head', branch, '--title', `spec ${specId}: ${title}`,
      ...(existsSync(report) ? ['--body-file', report] : ['--body', `Evidence: ${evidenceRel}`])], { cwd: worktree, encoding: 'utf8' });
    console.log(pr.status === 0 ? `koba-run: opened ${pr.stdout.trim()}` : `koba-run: pushed ${branch}, but could not open a PR.\n${(pr.stderr || '').trim()}`);
  }
}

console.log(`\nkoba-run: Claude Code exit code ${run.status}, merge decision ${merge ? merge.decision : 'none'}`);
console.log(`Evidence: ${join(evidenceDir, 'report.md')}`);
process.exit(gate.status ?? 1);
