// koba-prune [--dry-run]
// Removes from the tree, in one commit on the current branch, the bulky evidence of the specs that are done on the
// base branch: everything in their evidence folders but the files decisions are made from (EVIDENCE_KEPT). For the
// evidence an app gathered before koba-merge did this itself (koba#26, design 0002). It does not push: the commit goes
// to the base branch through a pull request, like any other change. History is not rewritten.
//
// Exit codes  0: removed, or nothing to remove   1: the commit failed   64: usage error
import { EVIDENCE_KEPT, loadConfig, megabytes, prunableEvidence, pruneEvidence, tryGit } from './lib.mjs';

function fail(code, message) {
  console.error(`koba-prune: ${message}`);
  process.exit(code);
}

const args = process.argv.slice(2);
if (args.some((a) => a !== '--dry-run')) fail(64, 'usage: koba-prune [--dry-run]');
const dryRun = args.includes('--dry-run');

const dir = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
if (!dir) fail(64, 'run this inside a git repository.');
const config = loadConfig(dir);
if (!config) fail(64, '.koba/config.json not found.');
const branch = tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
if (!dryRun && (branch === config.base_branch || branch === 'HEAD')) {
  fail(64, `run this on a branch of its own, not on ${branch}: the removal reaches ${config.base_branch} through a pull request.`);
}

// Which specs are done is read from the remote's base branch when there is one: it is what the pull request goes to.
const base = tryGit(dir, ['rev-parse', '--verify', '-q', `origin/${config.base_branch}`]) ? `origin/${config.base_branch}` : config.base_branch;
const except = /^koba\/([^-/]+)-/.exec(branch ?? '')?.[1] ?? null;

if (dryRun) {
  const files = prunableEvidence(dir, base, except);
  for (const file of files) console.log(file);
  console.log(`koba-prune: ${files.length} file${files.length === 1 ? '' : 's'} would leave the tree (the specs done on ${base}; kept: ${EVIDENCE_KEPT.join(', ')}).`);
  process.exit(0);
}

if (prunableEvidence(dir, base, except).length === 0) {
  console.log(`koba-prune: nothing to remove (no evidence of a spec done on ${base} beyond the files decisions are made from).`);
  process.exit(0);
}
const pruned = pruneEvidence(dir, base, except);
if (!pruned) fail(1, 'could not remove the files and commit (are some of them changed and not committed?). Nothing was changed.');
console.log(`koba-prune: removed ${pruned.files.length} file${pruned.files.length === 1 ? '' : 's'} (${megabytes(pruned.bytes)}) in one commit on ${branch}. Kept: ${EVIDENCE_KEPT.join(', ')}.`);
console.log(`Next: push ${branch} and open a pull request. The history keeps the files, so old pull requests still show their screenshots.`);
