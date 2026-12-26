// koba-merge <spec ID> [--approve | --reject <reason>]
// The local half of the merge gate. Checks the conditions by machine, and hands what meets them to the remote.
//
// With a remote (`origin`): pushes the work branch and opens a pull request. The pull request is where a human
// approves (by merging it), and the remote's required checks (`verify`, `gate`) are the final gate. Nothing is
// merged locally.
// Without a remote (or with KOBA_OFFLINE=1): merges into the base branch locally, as the only gate there is.
//
// Exit codes  0: merged, auto-merge requested, or a rejection recorded
//             1: conditions not met (verification failed, no verifier verdict, and so on)
//             3: conditions met, waiting for human approval
//            64: usage error
//
// --approve and --reject are for humans. Agents are not allowed to use them (deny in .claude/settings.json).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackedRecords, branchChanges, classifyRisk, followUpIssue, git, githubRepoUrl, homeForms, kobaVersion, loadConfig, megabytes, pruneEvidence, changedAfterVerdict, openIssue, pendingChanges, pullRequestBody, pullRequestSummary, readJson, specHumanChecks, specIssues, closingLines, tryGit, writeJson } from './lib.mjs';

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

const online = process.env.KOBA_OFFLINE !== '1' && tryGit(dir, ['remote', 'get-url', 'origin']) !== null;
const evidenceDir = join(dir, '.koba', 'evidence', specId);
const evidenceRel = join('.koba', 'evidence', specId);
const run = (cmd, args, cwd = dir) => spawnSync(cmd, args, { cwd, encoding: 'utf8' });
const say = (r, ok, ng) => console.log(r.status === 0 ? `koba-merge: ${ok}` : `koba-merge: ${ng}\n${(r.stderr || '').trim()}`);

function commitEvidence(message) {
  git(dir, ['add', '--', evidenceRel]);
  if (tryGit(dir, ['diff', '--cached', '--quiet', '--', evidenceRel]) === null) {
    git(dir, ['commit', '-q', '-m', message, '--', evidenceRel]);
  }
}

function record(decision) {
  writeJson(join(evidenceDir, 'merge.json'), { spec: specId, branch, at: new Date().toISOString(), koba: kobaVersion(), ...decision });
}

function specFileIn(root) {
  const specDir = join(root, 'specs');
  const name = existsSync(specDir) ? readdirSync(specDir).find((f) => f.startsWith(`${specId}-`) && f.endsWith('.md')) : null;
  return name ? join('specs', name) : null;
}

// The status travels with the branch: "done" reaches the base branch at the moment the work is merged.
function setSpecStatus(root, from, to, message) {
  const rel = specFileIn(root);
  if (!rel) return false;
  const text = readFileSync(join(root, rel), 'utf8');
  const next = text.replace(new RegExp(`^(status:\\s*)${from}\\b( *)`, 'm'), (_, key, pad) => {
    const width = from.length + pad.length;
    return `${key}${pad ? to.padEnd(Math.max(width, to.length + 1)) : to}`;
  });
  if (next === text) return false;
  writeFileSync(join(root, rel), next);
  git(root, ['add', '--', rel]);
  git(root, ['commit', '-q', '-m', message, '--', rel]);
  return true;
}

function specTitle() {
  const rel = specFileIn(dir);
  const text = rel ? readFileSync(join(dir, rel), 'utf8') : '';
  return /^title:\s*(.+)$/m.exec(text)?.[1]?.trim() || '';
}

// The place where the base branch is checked out (the original folder when working in a worktree).
function baseCheckout() {
  const list = git(dir, ['worktree', 'list', '--porcelain']).split('\n\n');
  for (const entry of list) {
    const path = /^worktree (.+)$/m.exec(entry)?.[1];
    if (path && new RegExp(`^branch refs/heads/${config.base_branch}$`, 'm').test(entry)) return path;
  }
  return null;
}

// Removes the worktree and the local branch. Nothing here undoes a merge if it fails.
function cleanUp(target) {
  if (target !== dir) say(run('git', ['worktree', 'remove', dir], target), `removed the worktree ${dir}.`, 'could not remove the worktree.');
  say(run('git', ['branch', '-q', '-D', branch], target), `deleted the local branch ${branch}.`, 'could not delete the local branch.');
}

if (flag === '--reject') {
  const reason = rest.join(' ').trim();
  if (!reason) fail(64, 'give the reason for the rejection.');
  record({ decision: 'rejected', by: 'human', reason });
  commitEvidence(`Reject: spec ${specId}`);
  setSpecStatus(dir, 'done', 'approved', `Reopen spec ${specId}`);
  if (online) {
    run('git', ['push', '-q', '-u', 'origin', branch]);
    say(run('gh', ['pr', 'close', branch, '--comment', `Rejected: ${reason}`]), 'closed the pull request.', 'no pull request was closed.');
  }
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
  // What a merge of the base branch brought in is not a change after the check (koba#25).
  // The work branch may have merged the base branch from the remote, ahead of the local one: then compare with that.
  const remoteBase = `refs/remotes/origin/${config.base_branch}`;
  const remoteAhead = tryGit(dir, ['rev-parse', '-q', '--verify', remoteBase]) !== null && tryGit(dir, ['merge-base', '--is-ancestor', config.base_branch, remoteBase]) !== null;
  const base = remoteAhead ? remoteBase : config.base_branch;
  const changed = changedAfterVerdict(dir, base, verdict.head, config.verify_exempt);
  if (changed === null) {
    blockers.push('the commit the verifier checked is not on this branch');
  } else if (changed.length > 0) {
    blockers.push(`changes after the verifier's check: ${changed.slice(0, 5).join(', ')}`);
  }
}

// 4. What the branch adds does not name the local home path (it contains the user name, and the remote may be public)
// A home folder directly under the root (/root) is too short a text to look for: it would match unrelated lines.
const changedFiles = branchChanges(dir, config);
if (changedFiles.length > 0 && homedir().split('/').filter(Boolean).length >= 2) {
  const leaking = new Set();
  for (const form of homeForms(homedir())) {
    const hit = tryGit(dir, ['grep', '-l', '-I', '-F', '-e', form, 'HEAD', '--', ...changedFiles]);
    for (const line of (hit ?? '').split('\n').filter(Boolean)) leaking.add(line.replace(/^HEAD:/, ''));
  }
  if (leaking.size > 0) blockers.push(`the local home path is in: ${[...leaking].slice(0, 5).join(', ')}`);
}

// 4b. The branch puts no record into git: records are issues (ADR 0002)
const records = trackedRecords(dir, config.base_branch);
if (records.length > 0) blockers.push(`the branch commits records, which belong in issues: ${records.slice(0, 5).join(', ')}`);

// 5. Whether the change requires human approval: a hard-to-undo change, or a point the spec leaves to a human's eye.
// The spec is read from the base branch, where the owner approved it.
const files = changedFiles.filter((p) => !p.startsWith('.koba/evidence/'));
const risk = classifyRisk(files, config);
const specRel = specFileIn(dir);
const approvedSpec = specRel ? tryGit(dir, ['show', `${config.base_branch}:${specRel}`]) : null;
const humanCheck = specHumanChecks(approvedSpec);
const needsEye = humanCheck === null || humanCheck.length > 0;
const eligible = blockers.length === 0;
const wouldAuto = eligible && !risk.human_review && !needsEye;

let decision;
if (!eligible) decision = { decision: 'blocked', blockers };
else if (flag === '--approve') decision = { decision: 'merged', by: 'human' };
else if (wouldAuto && config.auto_merge) decision = { decision: 'merged', by: 'auto' };
else {
  const waitingFor = risk.human_review ? 'approval of a hard-to-undo change'
    : humanCheck === null ? 'the spec does not say whether a human has to look (human_check)'
    : needsEye ? 'the spec leaves a point for a human to look at'
    : 'auto-merge is off';
  decision = { decision: 'waiting', waiting_for: waitingFor };
}

// would_auto is "would it have passed if auto-merge had been on". It is input for deciding when to turn it on.
record({ ...decision, eligible, would_auto: wouldAuto, risk, human_check: humanCheck, via: online ? 'pull request' : 'local' });
commitEvidence(`Evidence: spec ${specId}`);

if (decision.decision === 'blocked') {
  console.error(`koba-merge: cannot merge.\n- ${blockers.join('\n- ')}`);
  process.exit(1);
}

// From here the conditions are met.
// The bulky evidence of the specs already merged leaves the tree, in a commit of its own on this branch: screenshots
// and outputs nobody reads once a pull request is merged (koba#26, design 0002). The files decisions are made from
// stay, and an old pull request's images point at its own commit. The clean-up never stops the merge.
if (config.prune_evidence !== false) {
  try {
    const pruned = pruneEvidence(dir, config.base_branch, specId);
    if (pruned) console.log(`koba-merge: removed ${pruned.files.length} evidence file${pruned.files.length === 1 ? '' : 's'} of merged specs from the tree (${megabytes(pruned.bytes)}); the files decisions are made from stay.`);
  } catch (e) {
    console.log(`koba-merge: could not prune the evidence of merged specs (${e.message}).`);
  }
}

// The spec is done once this branch is merged, so the mark goes into the branch.
setSpecStatus(dir, 'approved', 'done', `Mark spec ${specId} as done`);
const reasons = risk.reasons.map((r) => `- ${r.path} (${r.rule})`).join('\n');

if (online) {
  const pushed = run('git', ['push', '-q', '-u', 'origin', branch]);
  if (pushed.status !== 0) fail(1, `could not push ${branch}.\n${(pushed.stderr || '').trim()}`);

  let url = '';
  const view = run('gh', ['pr', 'view', branch, '--json', 'url,state', '--jq', '.state + " " + .url']);
  if (view.status === 0 && view.stdout.startsWith('OPEN ')) {
    url = view.stdout.trim().slice(5);
  } else {
    const title = specTitle();
    // The body holds what a human has to read to decide the merge: what changes, the points to look at, the
    // decisions and what is hard to undo, and the figures of the run. The evidence page and the rest of the evidence
    // stay on the branch, linked at the pushed commit (koba#27). The issues the approved spec says it resolves are
    // closed by merging it.
    const closing = closingLines(specIssues(approvedSpec));
    const repoUrl = githubRepoUrl(tryGit(dir, ['remote', 'get-url', 'origin']));
    const sha = tryGit(dir, ['rev-parse', 'HEAD']);
    const baseSha = tryGit(dir, ['rev-parse', config.base_branch]);
    const rel = evidenceRel.split('\\').join('/');
    const reportFile = join(evidenceDir, 'report.md');
    const followUps = (verdict?.follow_ups ?? []).filter((item) => typeof item === 'string' && item.trim());
    const summary = pullRequestSummary({
      report: existsSync(reportFile) ? readFileSync(reportFile, 'utf8') : '',
      spec: approvedSpec ?? '',
      result: readJson(join(evidenceDir, 'result.json'), null),
      verdict,
      run: readJson(join(evidenceDir, 'run.json'), null),
      merge: readJson(join(evidenceDir, 'merge.json'), null),
      followUps: followUps.length,
      link: (file) => (!existsSync(join(evidenceDir, file)) ? null
        : repoUrl && sha ? `[${file}](${repoUrl}/blob/${sha}/${rel}/${file})` : `\`${rel}/${file}\``),
      specLink: !specRel ? null : repoUrl && baseSha ? `[${specRel}](${repoUrl}/blob/${baseSha}/${specRel})` : `\`${specRel}\``,
      images: (text) => pullRequestBody(text, { repoUrl, sha, evidenceRel: rel }),
    });
    const bodyFile = join(mkdtempSync(join(tmpdir(), 'koba-pr-')), 'body.md');
    writeFileSync(bodyFile, `${summary}${closing ? `\n${closing}\n` : ''}`);
    const created = run('gh', ['pr', 'create', '--base', config.base_branch, '--head', branch, '--title', `spec ${specId}${title ? `: ${title}` : ''}`, '--body-file', bodyFile]);
    rmSync(dirname(bodyFile), { recursive: true, force: true });
    if (created.status !== 0) fail(1, `pushed ${branch}, but could not open a pull request.\n${(created.stderr || '').trim()}`);
    url = created.stdout.trim();

    // What the verifier noted and the merge does not wait for. Without an issue these stay in a merged pull request.
    if (followUps.length > 0) {
      const issue = openIssue(dir, { ...followUpIssue({ specId, title, items: followUps, pullRequestUrl: url, evidenceRel: evidenceRel.split('\\').join('/') }),
        label: 'koba-follow-up', description: 'Points the verifier noted that did not block the merge' });
      if (issue) console.log(`koba-merge: opened an issue for ${followUps.length} follow-up${followUps.length === 1 ? '' : 's'}: ${issue}`);
    }
  }

  if (decision.decision === 'waiting') {
    console.log(`koba-merge: conditions met. Waiting for human approval (${decision.waiting_for}).`);
    if (reasons) console.log(reasons);
    console.log(`Pull request: ${url}\nApprove: merge the pull request, then run koba-sync (or: koba-merge ${specId} --approve, which does both)\nReject: koba-merge ${specId} --reject <reason>`);
    process.exit(3);
  }

  if (decision.by === 'auto') {
    const auto = run('gh', ['pr', 'merge', branch, '--auto', '--merge']);
    if (auto.status !== 0) fail(1, `could not request auto-merge.\n${(auto.stderr || '').trim()}\nPull request: ${url}`);
    // So that the owner can list afterwards what was merged without them.
    run('gh', ['label', 'create', 'merged-by-koba', '--force', '--color', '1F6F4A', '--description', 'Merged by the factory, without a human looking']);
    run('gh', ['pr', 'edit', branch, '--add-label', 'merged-by-koba']);
    console.log(`koba-merge: auto-merge requested. The remote merges it when the required checks pass.\nPull request: ${url}`);
    process.exit(0);
  }

  const merged = run('gh', ['pr', 'merge', branch, '--merge']);
  if (merged.status !== 0) fail(1, `the remote did not merge the pull request (are the required checks still running?).\n${(merged.stderr || '').trim()}\nPull request: ${url}`);
  console.log(`koba-merge: merged spec ${specId} into ${config.base_branch} on the remote (human approval).`);

  // Bring the local base branch up to date, then clean up. The local branch is deleted only once its work is in the base.
  const target = baseCheckout();
  const head = tryGit(dir, ['rev-parse', 'HEAD']);
  run('git', ['fetch', '-q', 'origin', config.base_branch], target ?? dir);
  if (target && pendingChanges(target, config).length === 0) {
    say(run('git', ['merge', '-q', '--ff-only', `origin/${config.base_branch}`], target), `updated the local ${config.base_branch}.`, `could not fast-forward the local ${config.base_branch}.`);
  }
  if (target && tryGit(target, ['merge-base', '--is-ancestor', head, `origin/${config.base_branch}`]) !== null) cleanUp(target);
  else console.log('koba-merge: left the worktree and the local branch in place (the merge is not visible locally yet).');
  process.exit(0);
}

// No remote: this is the only gate, and the merge happens here.
if (decision.decision === 'waiting') {
  console.log(`koba-merge: conditions met. Waiting for human approval (${decision.waiting_for}).`);
  if (reasons) console.log(reasons);
  console.log(`Evidence: ${evidenceRel}/report.md\nApprove: koba-merge ${specId} --approve\nReject: koba-merge ${specId} --reject <reason>`);
  process.exit(3);
}

let target = baseCheckout();
if (!target) {
  git(dir, ['switch', '-q', config.base_branch]);
  target = dir;
}
if (!existsSync(target) || pendingChanges(target, config).length > 0) {
  fail(1, `cannot merge: the ${config.base_branch} folder (${target}) has uncommitted changes.`);
}
const how = decision.by === 'auto' ? 'auto' : 'human approval';
const merged = run('git', ['merge', '--no-ff', '-q', '-m', `Merge spec ${specId} (${how})`, branch], target);
if (merged.status !== 0) fail(1, `merge failed.\n${merged.stdout}${merged.stderr}`);
console.log(`koba-merge: merged spec ${specId} into ${config.base_branch} (${how}).`);
cleanUp(target);
