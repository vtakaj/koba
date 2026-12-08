// koba-run <spec ID> [--dry-run]
// Runs one approved spec through an unattended Claude Code, inside its own worktree.
// - Edits stay inside the worktree. What the shell may and may not do is set by the rules in .claude/settings.json
// - Operations that need confirmation are refused without waiting (--permission-prompts none)
// - Permission for koba-verify is passed by the launcher (--allowedTools), because in a folder that has not been
//   trusted, the allow rules in the repository's .claude/settings.json are ignored (record 2026-12-08-05)
// --dry-run creates the worktree and runs the setup, but does not start Claude Code.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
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
const merge = existsSync(join(evidenceDir, 'merge.json')) ? JSON.parse(readFileSync(join(evidenceDir, 'merge.json'), 'utf8')) : null;
console.log(`\nkoba-run: exit code ${run.status}, merge decision ${merge ? merge.decision : 'none'}`);
console.log(`Evidence: ${join(evidenceDir, 'report.md')}`);
process.exit(run.status ?? 1);
