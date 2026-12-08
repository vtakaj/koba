// koba-merge <spec ID> [--approve | --reject <reason>]
// The merge gate. Checks the conditions by machine and merges into the base branch only what meets them.
//
// Exit codes  0: merged (or recorded a rejection)
//             1: conditions not met (verification failed, no verifier verdict, and so on)
//             3: conditions met, but waiting for human approval
//            64: usage error
//
// --approve and --reject are for humans. Agents are not allowed to use them (deny in .claude/settings.json).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { branchChanges, classifyRisk, git, kobaVersion, loadConfig, matchesAny, pendingChanges, readJson, tryGit, writeJson } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.cwd();
const [specId, flag, ...rest] = process.argv.slice(2);
const config = loadConfig(dir);

function fail(code, message) {
  console.error(`koba-merge: ${message}`);
  process.exit(code);
}

if (!config) fail(64, '.koba/config.json not found.');
if (!specId || (flag && !['--approve', '--reject'].includes(flag))) {
  fail(64, 'usage: koba-merge <spec ID> [--approve | --reject <reason>]');
}

const branch = tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
if (!branch || !branch.startsWith(`koba/${specId}`)) {
  fail(64, `run this on the work branch koba/${specId}-… (current branch: ${branch}).`);
}

const evidenceDir = join(dir, '.koba', 'evidence', specId);
const evidenceRel = join('.koba', 'evidence', specId);

function commitEvidence(message) {
  git(dir, ['add', '--', evidenceRel]);
  if (tryGit(dir, ['diff', '--cached', '--quiet', '--', evidenceRel]) === null) {
    git(dir, ['commit', '-q', '-m', message, '--', evidenceRel]);
  }
}

function record(decision) {
  writeJson(join(evidenceDir, 'merge.json'), { spec: specId, branch, at: new Date().toISOString(), koba: kobaVersion(), ...decision });
}

if (flag === '--reject') {
  const reason = rest.join(' ').trim();
  if (!reason) fail(64, 'give the reason for the rejection.');
  record({ decision: 'rejected', by: 'human', reason });
  commitEvidence(`Reject: spec ${specId}`);
  console.log(`koba-merge: rejected spec ${specId}. Also record the reason with /koba:record.`);
  process.exit(0);
}

// 1. No uncommitted changes remain
const pending = pendingChanges(dir, config);
if (pending.length > 0) fail(1, `there are uncommitted changes: ${pending.slice(0, 5).join(', ')}`);

// 2. Verification passes again in the current state (the earlier result is not trusted)
const verify = spawnSync('node', [join(here, 'verify.mjs'), specId], { cwd: dir, encoding: 'utf8', env: { ...process.env, KOBA_QUIET: '1' } });
const blockers = [];
if (verify.status !== 0) blockers.push('verification failed');

// 3. The verifier passed it, and no change subject to verification was made after that
const verdict = readJson(join(evidenceDir, 'verdict.json'), null);
if (!verdict) {
  blockers.push('no verifier verdict (verdict.json)');
} else if (verdict.verdict !== 'pass') {
  blockers.push('the verifier rejected it');
} else {
  const after = tryGit(dir, ['diff', '--name-only', '-z', verdict.head, 'HEAD']);
  if (after === null) {
    blockers.push('the commit the verifier checked is not on this branch');
  } else {
    const changed = after.split('\0').filter(Boolean).filter((p) => !matchesAny(p, config.verify_exempt));
    if (changed.length > 0) blockers.push(`changes after the verifier's check: ${changed.slice(0, 5).join(', ')}`);
  }
}

// 4. Whether the change requires human approval
const files = branchChanges(dir, config).filter((p) => !p.startsWith('.koba/evidence/'));
const risk = classifyRisk(files, config);
const eligible = blockers.length === 0;
const wouldAuto = eligible && !risk.human_review;

let decision;
if (!eligible) decision = { decision: 'blocked', blockers };
else if (flag === '--approve') decision = { decision: 'merged', by: 'human' };
else if (wouldAuto && config.auto_merge) decision = { decision: 'merged', by: 'auto' };
else decision = { decision: 'waiting', waiting_for: risk.human_review ? 'approval of a hard-to-undo change' : 'auto-merge is off' };

// would_auto is "would it have passed if auto-merge had been on". It is input for deciding when to turn it on.
record({ ...decision, eligible, would_auto: wouldAuto, risk });
commitEvidence(`Evidence: spec ${specId}`);

if (decision.decision === 'blocked') {
  console.error(`koba-merge: cannot merge.\n- ${blockers.join('\n- ')}`);
  process.exit(1);
}
if (decision.decision === 'waiting') {
  console.log(`koba-merge: conditions met. Waiting for human approval (${decision.waiting_for}).`);
  for (const r of risk.reasons) console.log(`- ${r.path} (${r.rule})`);
  console.log(`Evidence: ${evidenceRel}/report.md\nApprove: koba-merge ${specId} --approve\nReject: koba-merge ${specId} --reject <reason>`);
  process.exit(3);
}

// Merge in the place where the base branch is checked out (the original folder when working in a worktree).
function baseCheckout() {
  const list = git(dir, ['worktree', 'list', '--porcelain']).split('\n\n');
  for (const entry of list) {
    const path = /^worktree (.+)$/m.exec(entry)?.[1];
    if (path && new RegExp(`^branch refs/heads/${config.base_branch}$`, 'm').test(entry)) return path;
  }
  return null;
}

let target = baseCheckout();
if (!target) {
  git(dir, ['switch', '-q', config.base_branch]);
  target = dir;
}
if (!existsSync(target) || pendingChanges(target, config).length > 0) {
  fail(1, `cannot merge: the ${config.base_branch} folder (${target}) has uncommitted changes.`);
}
const online = process.env.KOBA_OFFLINE !== '1' && tryGit(target, ['remote', 'get-url', 'origin']) !== null;
const say = (r, ok, ng) => console.log(r.status === 0 ? `koba-merge: ${ok}` : `koba-merge: ${ng}\n${(r.stderr || '').trim()}`);

// Push the work branch first, so that the PR shows exactly what is merged (the gate's last evidence commit included).
if (online) {
  const r = spawnSync('git', ['push', '-q', '-u', 'origin', branch], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) console.log(`koba-merge: could not push ${branch} before merging.\n${(r.stderr || '').trim()}`);
}

const merged = spawnSync('git', ['merge', '--no-ff', '-q', '-m', `Merge spec ${specId} (${decision.by === 'auto' ? 'auto' : 'human approval'})`, branch], { cwd: target, encoding: 'utf8' });
if (merged.status !== 0) fail(1, `merge failed.\n${merged.stdout}${merged.stderr}`);
console.log(`koba-merge: merged spec ${specId} into ${config.base_branch} (${decision.by === 'auto' ? 'auto' : 'human approval'}).`);

// A merged spec is done: it must not be run again.
const specDir = join(target, 'specs');
const specFile = existsSync(specDir) ? readdirSync(specDir).find((f) => f.startsWith(`${specId}-`) && f.endsWith('.md')) : null;
if (specFile) {
  const specPath = join(specDir, specFile);
  const text = readFileSync(specPath, 'utf8');
  const done = text.replace(/^(status:\s*)approved\b( {0,4})/m, (_, key, pad) => `${key}done${pad}${pad.length === 4 ? '    ' : ''}`);
  if (done !== text) {
    writeFileSync(specPath, done);
    git(target, ['add', '--', join('specs', specFile)]);
    git(target, ['commit', '-q', '-m', `Mark spec ${specId} as done`, '--', join('specs', specFile)]);
    console.log(`koba-merge: marked specs/${specFile} as done.`);
  }
}

// The base branch on the remote moves only here. A failed push does not undo the merge.
if (online) {
  say(spawnSync('git', ['push', '-q', 'origin', config.base_branch], { cwd: target, encoding: 'utf8' }),
    `pushed ${config.base_branch} to origin.`, `merged locally, but could not push ${config.base_branch}.`);
}

// Clean up: the work is in the base branch now. Nothing here undoes the merge if it fails.
if (target !== dir) {
  say(spawnSync('git', ['worktree', 'remove', dir], { cwd: target, encoding: 'utf8' }), `removed the worktree ${dir}.`, 'could not remove the worktree.');
}
say(spawnSync('git', ['branch', '-q', '-D', branch], { cwd: target, encoding: 'utf8' }), `deleted the local branch ${branch}.`, 'could not delete the local branch.');
if (online && tryGit(target, ['ls-remote', '--exit-code', '--heads', 'origin', branch]) !== null) {
  say(spawnSync('git', ['push', '-q', 'origin', '--delete', branch], { cwd: target, encoding: 'utf8' }), `deleted the remote branch ${branch}.`, 'could not delete the remote branch.');
}
