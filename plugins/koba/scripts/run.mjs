// koba-run <spec ID> [<spec ID> …] [--dry-run]
// Runs one approved spec through an unattended Claude Code, inside its own worktree.
// With several IDs, runs them one after another: each starts after the pull request of the one before it is merged
// on the remote (by a human, or by auto-merge), so that it builds on that work. See "The queue" below.
// - Edits stay inside the worktree. What the shell may and may not do is set by the rules in .claude/settings.json
// - Operations that need confirmation are refused without waiting (--permission-prompts none)
// - Permission for koba-verify is passed by the launcher (--allowedTools), because in a folder that has not been
//   trusted, the allow rules in the repository's .claude/settings.json are ignored (record 2026-12-08-05)
// - Before starting, the environment is checked (preflight). If the run cannot reach the end, it stops here,
//   before any tokens are spent (records 2026-12-08-01, 03, 04, 05)
// - After Claude Code finishes, this script itself runs the local half of the merge gate (koba-merge), which pushes
//   the work branch and opens a pull request. These need the browser, the keychain, and SSH keys, which the agent's
//   sandbox does not have (record 2026-12-08-07). The merge itself happens on the remote
// - With a remote, the base branch moves on the remote. Before starting, the local one is brought up to date and
//   worktrees whose work is already merged are removed (the same thing koba-sync does on its own)
// - The records the agent wrote in .koba/log/ (ignored by git) become issues labeled koba-record when the run ends,
//   and their files are removed. A record whose issue cannot be opened stays a file in the main checkout (ADR 0002)
// --dry-run runs the preflight, creates the worktree, and runs the setup, but does not start Claude Code.
//
// Exit codes  0: merged   3: waiting for human approval   1: conditions not met
//             2: preflight failed (nothing was started)   64: usage error
//             (0 also covers "auto-merge requested": the remote merges when its required checks pass)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, finishedChangeDiffers, restorePrunedEvidence, RECORD_DESCRIPTION, RECORD_LABEL, askVerifier, baselineSummary, conflictsAnswer, fileRecords, git, kobaVersion, loadConfig, localRecords, openIssue, openRecordIssues, openRecordsNotice, patchDependencyFiles, redactHome, specsMergedSince, stopIssue, syncWithRemote, tryGit, writeJson } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const specIds = args.filter((a) => !a.startsWith('--'));
const specId = specIds[0];

function fail(message) {
  console.error(`koba-run: ${message}`);
  process.exit(64);
}

const top = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
if (!top) fail('run this inside a git repository.');
const config = loadConfig(top);
if (!config) fail('.koba/config.json not found.');
if (!specId) fail('usage: koba-run <spec ID> [<spec ID> …] [--dry-run]');

// With a remote, approvals and merges arrive through it: bring the local base branch up to date first.
const online = process.env.KOBA_OFFLINE !== '1' && tryGit(top, ['remote', 'get-url', 'origin']) !== null;
// A stop is told to the owner where the owner looks: as an issue on the remote. The terminal may have nobody at it
// (kotonoha record 2026-12-12-01). Only for a real run of one spec: a dry run reports to whoever started it.
// An issue that carries the run's stop records is also labeled koba-record: it is those records (ADR 0002).
function reportStop(details) {
  if (!online || dryRun || specIds.length > 1) return null;
  const { title, body } = stopIssue({ specId, koba: kobaVersion(), ...details });
  const also = details.records?.length ? [{ label: RECORD_LABEL, description: RECORD_DESCRIPTION }] : [];
  const url = openIssue(top, { title, body: redactHome(body, homedir()), label: 'koba-stopped', description: 'A factory run that stopped before its pull request', also });
  if (url) console.error(`koba-run: reported the stop: ${url}`);
  return url;
}
function preflight(message, { report = true } = {}) {
  console.error(`koba-run: preflight failed: ${message}`);
  if (report) reportStop({ stage: 'preflight', reasons: [message] });
  process.exit(2);
}
if (online) {
  try {
    syncWithRemote(top, config, (line) => console.log(`koba-run: ${line}`));
  } catch (e) {
    // The remote cannot be reached, so there is nowhere to report to.
    preflight(e.message, { report: false });
  }
}

const specFileOf = (id) => readdirSync(join(top, 'specs')).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
const approvedOnBase = (file) => {
  const text = tryGit(top, ['show', `${config.base_branch}:specs/${file}`]);
  return text !== null && /^status:\s*approved\b/m.test(/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '');
};

// The queue: several specs, one after another. The specs are all approved before the queue starts; what the queue
// waits for between two of them is the merge of the pull request, which stays the human's approval of the work
// (or the remote's auto-merge, where the project turned it on). Nothing here merges anything.
// It stops at the first spec that does not reach a pull request, or whose pull request is closed, and names the rest.
if (specIds.length > 1) {
  for (const id of specIds) {
    const file = specFileOf(id);
    if (!file) fail(`specs/${id}-*.md not found. Nothing was started.`);
    if (!approvedOnBase(file)) fail(`specs/${file} is not approved on ${config.base_branch}. Nothing was started: the queue runs only specs approved beforehand.`);
  }
  const pollMs = Number(process.env.KOBA_QUEUE_POLL_MS ?? 60000);
  const waitMs = Number(process.env.KOBA_QUEUE_WAIT_MS ?? 12 * 60 * 60 * 1000);
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const stop = (code, done, message) => {
    const rest = specIds.slice(done);
    console.error(`koba-run: queue stopped: ${message}${rest.length ? `\nNot run: ${rest.join(', ')}. Run them with: koba-run ${rest.join(' ')}` : ''}`);
    process.exit(code);
  };
  specIds.forEach((id, i) => {
    console.log(`\nkoba-run: queue ${i + 1}/${specIds.length}: spec ${id}`);
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), id, ...(dryRun ? ['--dry-run'] : [])], { cwd: top, stdio: 'inherit' });
    if (r.status !== 0 && r.status !== 3) stop(r.status ?? 1, i + 1, `spec ${id} did not reach a pull request (exit code ${r.status}).`);
    if (dryRun || i === specIds.length - 1) {
      if (i === specIds.length - 1) process.exit(r.status);
      return;
    }
    if (!online) {
      // Without a remote, exit code 0 means the work is already merged locally; 3 means a human has to approve here.
      if (r.status === 3) stop(3, i + 1, `spec ${id} waits for approval (koba-merge ${id} --approve).`);
      return;
    }
    const branch = `koba/${specFileOf(id).replace(/\.md$/, '')}`;
    console.log(`koba-run: queue: waiting for the pull request of spec ${id} to be merged on the remote…`);
    const deadline = Date.now() + waitMs;
    for (;;) {
      const state = (spawnSync('gh', ['pr', 'view', branch, '--json', 'state', '--jq', '.state'], { cwd: top, encoding: 'utf8' }).stdout || '').trim();
      if (state === 'MERGED') break;
      if (state === 'CLOSED') stop(1, i + 1, `the pull request of spec ${id} was closed without a merge.`);
      if (Date.now() >= deadline) stop(3, i + 1, `the pull request of spec ${id} was not merged within ${Math.round(waitMs / 60000)} minutes.`);
      sleep(pollMs);
    }
    console.log(`koba-run: queue: spec ${id} is merged.`);
  });
  process.exit(0);
}

const specFile = specFileOf(specId);
if (!specFile) fail(`specs/${specId}-*.md not found.`);

// Approval is checked on the spec committed to the base branch (uncommitted rewrites are not looked at).
const committed = tryGit(top, ['show', `${config.base_branch}:specs/${specFile}`]);
if (committed === null) fail(`specs/${specFile} is not committed to ${config.base_branch}.`);
if (!/^status:\s*approved\b/m.test(/^---\n([\s\S]*?)\n---/.exec(committed)?.[1] ?? '')) {
  fail(`specs/${specFile} is not approved (set status: approved and commit it).`);
}

// Preflight: everything the run needs in order to reach the merge gate. Each failure says how to fix it.
if (tryGit(top, ['var', 'GIT_AUTHOR_IDENT']) === null) {
  preflight('git cannot decide the commit identity here. Set user.name and user.email (or add the remote your git config keys on).');
}
if (!existsSync(join(top, '.koba', 'verify.sh'))) preflight('.koba/verify.sh not found.');
if (!dryRun && spawnSync('claude', ['--version'], { encoding: 'utf8' }).status !== 0) {
  preflight('the `claude` command is not on PATH.');
}
if (online && !dryRun && spawnSync('gh', ['auth', 'status'], { encoding: 'utf8' }).status !== 0) {
  preflight('the `gh` command is not signed in (it opens the pull request). Run `gh auth login`.');
}

const branch = `koba/${specFile.replace(/\.md$/, '')}`;
const worktree = join(dirname(top), `${basename(top)}.koba`, specId);
if (!existsSync(worktree)) {
  mkdirSync(dirname(worktree), { recursive: true });
  const exists = tryGit(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]) !== null;
  git(top, ['worktree', 'add', '-q', ...(exists ? [worktree, branch] : ['-b', branch, worktree, config.base_branch])]);
}
console.log(`koba-run: worktree ${worktree} (branch ${branch})`);

// The base branch moved on after the work branch was cut (a run stopped, and the spec or a file it uses was fixed on
// the base branch): the agent would read the old files in the worktree, while the gate reads the spec on the base
// branch. Bring the base branch into the work branch so that the run reads what was fixed, or stop here if that cannot
// be done. First only for a changed spec (kotonoha record 2026-12-11-02); then any change, after spec 118 ran again on
// the old copy of the patch its spec applies, fixed on main in the meantime, and stopped the same way (kotonoha#493).
const sansStatus = (text) => text.replace(/^status:.*$/m, '').trim();
const staleSpec = join(worktree, 'specs', specFile);
const behind = Number(tryGit(worktree, ['rev-list', '--count', `HEAD..${config.base_branch}`]) ?? 0);
if (behind > 0) {
  const what = existsSync(staleSpec) && sansStatus(readFileSync(staleSpec, 'utf8')) !== sansStatus(committed)
    ? `specs/${specFile} changed on ${config.base_branch}`
    : `${config.base_branch} has ${behind} commit(s) that ${branch} does not have`;
  const dirty = tryGit(worktree, ['status', '--porcelain', '--untracked-files=all']);
  if (dirty !== '') {
    const files = dirty.split('\n').map((l) => l.trim().replace(/^\S{1,2}\s+/, '')).slice(0, 5).join(', ');
    preflight(`${what}, and the worktree ${worktree} has uncommitted changes (${files}), left by an earlier run. Commit or discard them, then run again: the run has to start from what is on ${config.base_branch} now.`);
  }
  const merged = spawnSync('git', ['merge', '-q', '--no-edit', config.base_branch], { cwd: worktree, encoding: 'utf8' });
  if (merged.status !== 0) {
    spawnSync('git', ['merge', '--abort'], { cwd: worktree });
    preflight(`${what}, and ${config.base_branch} does not merge cleanly into ${branch}. Merge it by hand in ${worktree}, then run again.`);
  }
  console.log(`koba-run: ${what}: brought ${config.base_branch} into ${branch}.`);
}

// A clean-up of merged evidence that an earlier run's koba-merge committed on this branch would read, to the verifier of
// this run, as changes outside the spec (koba#42, kotonoha#728). It is brought back first; koba-merge prunes again.
const restored = restorePrunedEvidence(worktree, config.base_branch, specId);
if (restored) console.log(`koba-run: brought back ${restored.length} evidence file${restored.length === 1 ? '' : 's'} of merged specs that an earlier run pruned on ${branch}; koba-merge prunes them again.`);

// A finished run whose change no longer matches the work item patch: a fix made by hand after it. A second run would
// stop only after the verifier, on a criterion that asks for the patch (koba#42, kotonoha#721). Stop here instead.
const differs = finishedChangeDiffers(worktree, config.base_branch, specId, specFile);
if (differs) preflight(`an earlier run of spec ${specId} finished, and the change on ${branch} is no longer ${differs.patch} (patch-id ${differs.branch.slice(0, 12)}, the patch's ${differs.expected.slice(0, 12)}): a change made after that run. Take it into the patch on ${config.base_branch} (amend the spec, and any id it writes for the patch), or take it off ${branch}, then run again.`);

// Specs merged after this one was approved: it was checked as a draft against the base branch of that time, not
// against them. Spec 033 of kotonoha ran again after spec 034 was merged, their criteria could not both be met, and
// that was found only by the verifier at the end of a whole run (koba#21). The verifier reads them together here, in
// the worktree, which now holds the base branch, before anything is implemented. A spec amended or approved again after
// those merges is not checked again. A dry run starts no agent and only names them.
const mergedSince = specsMergedSince(top, config.base_branch, specFile);
if (mergedSince.length) {
  const names = mergedSince.join(', ');
  if (dryRun) console.log(`koba-run: specs merged since spec ${specId} was approved: ${names}. A real run has the verifier check it against them first.`);
  else {
    console.log(`koba-run: preflight: the verifier is checking specs/${specFile} against the specs merged since its approval (${names})…`);
    const reply = askVerifier(worktree, `Check this approved spec against the specs merged after its approval: specs/${specFile} against ${names}. There is no evidence folder.`);
    const answer = conflictsAnswer(reply);
    if (answer !== 'none') {
      const why = reply === null ? 'the check did not finish'
        : answer === 'found' ? 'its criteria conflict with them' : 'the verifier did not say whether they conflict';
      preflight(`specs/${specFile} was checked against the specs merged since its approval (${names}), and ${why}. Amend the spec (the owner approves it again), then run again.${reply ? `\n\n${reply}` : ''}`);
    }
    console.log('koba-run: preflight: no conflict with the specs merged since its approval.');
  }
}

const setup = join(worktree, '.koba', 'setup.sh');
const runSetup = (extra = {}) => spawnSync('bash', [setup], { cwd: worktree, stdio: 'inherit', env: { ...process.env, KOBA_MAIN_DIR: top, ...extra } }).status;
if (existsSync(setup)) {
  if (runSetup() !== 0) fail('.koba/setup.sh failed.');
  // A spec whose patch adds a dependency: the setup above installed from the base branch's lock file, and the
  // implementer may not reinstall inside its sandbox (kotonoha#483), so it stopped (kotonoha#635). Apply only the
  // patch's dependency files, run the setup again with their paths in KOBA_DEPS_FROM_PATCH, and put them back, so
  // that the implementer still applies the whole patch cleanly (koba#36).
  const deps = patchDependencyFiles(worktree, specId);
  if (deps) {
    const { patch, files } = deps;
    const include = files.flatMap((f) => ['--include', f]);
    if (spawnSync('git', ['apply', '--check', ...include, patch], { cwd: worktree }).status !== 0) {
      const applied = spawnSync('git', ['apply', '--check', '--reverse', ...include, patch], { cwd: worktree }).status === 0;
      console.log(`koba-run: ${patch} changes ${files.join(', ')}, ${applied ? 'already in the worktree' : 'which does not apply to the worktree'}: the setup is not run again for it.`);
    } else {
      console.log(`koba-run: ${patch} changes ${files.join(', ')}: running the setup again with them applied.`);
      git(worktree, ['apply', ...include, patch]);
      const status = runSetup({ KOBA_DEPS_FROM_PATCH: files.join(' ') });
      const tracked = files.filter((f) => tryGit(worktree, ['cat-file', '-e', `HEAD:${f}`]) !== null);
      if (tracked.length) git(worktree, ['checkout', 'HEAD', '--', ...tracked]);
      for (const f of files.filter((f) => !tracked.includes(f))) rmSync(join(worktree, f), { force: true });
      if (status !== 0) fail(`.koba/setup.sh failed with the dependency files of ${patch} applied.`);
    }
  }
}
// A branch that reached the gate marks its spec done. If it comes back here, it was not merged: reopen it.
const wtSpec = join(worktree, 'specs', specFile);
if (existsSync(wtSpec)) {
  const text = readFileSync(wtSpec, 'utf8');
  const reopened = text.replace(/^(status:\s*)done\b( *)/m, (_, key, pad) => `${key}${pad ? 'approved'.padEnd(Math.max(4 + pad.length, 9)) : 'approved'}`);
  if (reopened !== text) {
    writeFileSync(wtSpec, reopened);
    git(worktree, ['commit', '-q', '-m', `Reopen spec ${specId}`, '--', join('specs', specFile)]);
  }
}

// Baseline: on an untouched work branch, verification must already pass. If it does not, the environment or the
// base branch is broken, and no implementation could ever pass.
const untouched = tryGit(worktree, ['rev-list', '--count', `${config.base_branch}..HEAD`]) === '0'
  && tryGit(worktree, ['status', '--porcelain']) === '';
let baseline = null;
if (untouched) {
  console.log('koba-run: preflight: running the baseline verification on the untouched branch…');
  const base = baseline = spawnSync('bash', [join(worktree, '.koba', 'verify.sh')], { cwd: worktree, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (base.status !== 0) {
    const tail = `${base.stdout || ''}${base.stderr || ''}`.trim().split('\n').slice(-15).join('\n');
    preflight(`verification fails before any change (exit code ${base.status}). Fix the environment or ${config.base_branch} first.\n${tail}`);
  }
}
if (dryRun) {
  console.log('koba-run: --dry-run, so Claude Code is not started.');
  process.exit(0);
}
// Keep the summary of the baseline in the evidence: specs compare the test count after the change with the count on
// the base branch, and the verifier had no record of it (koba#38, kotonoha#654). Not in a dry run, which leaves the
// worktree clean; the file is committed with the rest of the run's evidence when the agent ends.
if (baseline) {
  const dir = join(worktree, '.koba', 'evidence', specId);
  mkdirSync(dir, { recursive: true });
  const text = baselineSummary(`${baseline.stdout || ''}${baseline.stderr || ''}`, { base: config.base_branch, sha: tryGit(worktree, ['rev-parse', '--short', 'HEAD']) ?? '', status: baseline.status });
  writeFileSync(join(dir, 'baseline.txt'), redactHome(text, homedir()));
}

// A run takes tens of minutes with nobody at the keyboard, and a machine that goes to sleep stops it without an
// error (kotonoha record 2026-12-12-01). On macOS, hold off idle sleep until this process ends. A closed lid still
// sleeps: that is the owner's to avoid.
if (process.platform === 'darwin' && process.env.KOBA_KEEP_AWAKE !== '0') {
  try {
    spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // Without caffeinate the run goes on as before.
  }
}

// The summary of an earlier run of this spec (one that stopped) describes that run: the verifier read it as this run's
// evidence and flagged it, and the pull request carried it (kotonoha#483, kotonoha#495). Take it out of the branch before
// the agent starts; this run writes its own when it ends.
const evidenceRel = join('.koba', 'evidence', specId);
const earlier = ['run.json', 'run.md'].map((f) => join(evidenceRel, f)).filter((f) => existsSync(join(worktree, f)));
if (earlier.length) {
  spawnSync('git', ['rm', '-q', '--cached', '--ignore-unmatch', '--', ...earlier], { cwd: worktree });
  for (const f of earlier) rmSync(join(worktree, f), { force: true });
  if (tryGit(worktree, ['diff', '--cached', '--quiet', '--', ...earlier]) === null) {
    git(worktree, ['commit', '-q', '-m', `Evidence: spec ${specId} (remove the summary of the earlier run)`, '--', ...earlier]);
  }
  console.log(`koba-run: removed the summary of the earlier run (${earlier.map((f) => basename(f)).join(', ')}).`);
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
// The home path also appears with its slashes turned into dashes, in the folders Claude Code names after the project
// (/private/tmp/claude-NNN/-Users-name-projects-app/...), which show up in the commands of permission denials.
const redact = (value) => JSON.parse(redactHome(JSON.stringify(value), JSON.stringify(homedir()).slice(1, -1)));
writeJson(join(evidenceDir, 'run.json'), redact({ spec: specId, exit_code: run.status, wall_ms: Date.now() - startedAt, koba: kobaVersion(), ...meta }));
if (typeof text === 'string') writeFileSync(join(evidenceDir, 'run.md'), redact(text) + '\n');

console.log(typeof text === 'string' ? text : run.stdout);

// The run's own record goes into the branch, so that nothing is left uncommitted for the gate.
git(worktree, ['add', '--', evidenceRel]);
if (tryGit(worktree, ['diff', '--cached', '--quiet', '--', evidenceRel]) === null) {
  git(worktree, ['commit', '-q', '-m', `Evidence: spec ${specId} (run)`, '--', evidenceRel]);
}

// The local half of the merge gate runs here, outside the agent's sandbox. It pushes and opens the pull request.
console.log('\nkoba-run: running the merge gate…');
const gate = spawnSync('node', [join(here, 'merge.mjs'), specId], { cwd: worktree, encoding: 'utf8', stdio: ['inherit', 'inherit', 'pipe'] });
if (gate.stderr) process.stderr.write(gate.stderr);
const merge = existsSync(join(evidenceDir, 'merge.json')) ? JSON.parse(readFileSync(join(evidenceDir, 'merge.json'), 'utf8')) : null;

// When the gate did not pass, keep the branch on the remote anyway (no pull request), so the state is not only local.
if (online && merge?.decision === 'blocked') {
  const pushed = spawnSync('git', ['push', '-q', '-u', 'origin', branch], { cwd: worktree, encoding: 'utf8' });
  if (pushed.status !== 0) console.error(`koba-run: could not push ${branch}.\n${(pushed.stderr || '').trim()}`);
}

console.log(`\nkoba-run: Claude Code exit code ${run.status}, merge decision ${merge ? merge.decision : 'none'}`);
console.log(`Evidence: ${join(evidenceDir, 'report.md')}`);
// The records this run wrote are files in the worktree's .koba/log/, which git ignores: they become issues now, and
// never reach the branch (ADR 0002). A stop is one issue: its `kind: stopped` records go into the koba-stopped issue.
let records = localRecords(worktree);
// No pull request: say so on the remote, with the reasons and what the run wrote about its stop.
if ((gate.status ?? 1) !== 0 && gate.status !== 3) {
  const carried = records.filter((r) => r.spec === specId && r.kind === 'stopped');
  const url = reportStop({
    stage: 'run',
    branch,
    reasons: merge?.decision === 'blocked' ? merge.blockers : [(gate.stderr || '').trim().split('\n').filter(Boolean).slice(-3).join(' ') || `the merge gate ended with exit code ${gate.status}`],
    records: carried,
    runText: typeof text === 'string' ? text : '',
  });
  if (url) {
    for (const r of carried) rmSync(r.file, { force: true });
    records = records.filter((r) => !carried.includes(r));
  }
}
for (const line of fileRecords(records, { dir: top, keepDir: join(top, '.koba', 'log'), home: homedir(), online })) console.log(`koba-run: ${line}`);
// The records that wait for a retro, those this run wrote included.
const notice = openRecordsNotice({ issues: online ? openRecordIssues(top) : null, files: localRecords(top) });
if (notice) console.log(`koba-run: ${notice}`);
process.exit(gate.status ?? 1);
