// koba-gate
// The remote half of the merge gate. Runs in CI on a pull request, as a required check on the base branch.
// It does not trust anything the work branch says about itself beyond the evidence: the rules (.koba/config.json)
// and the approval of the spec are read from the base branch.
//
// Environment  KOBA_HEAD_REF: the branch of the pull request (empty on a push)
//              KOBA_BASE_REF: the base to compare with (default: origin/main)
// Exit codes   0: passes   1: conditions not met
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_CONFIG, changedAfterVerdict, classifyRisk, matchesAny, readJson, trackedRecords, tryGit } from './lib.mjs';

const dir = process.cwd();
const head = process.env.KOBA_HEAD_REF || '';
const base = process.env.KOBA_BASE_REF || 'origin/main';
const lines = [];
const out = (line) => {
  lines.push(line);
  console.log(line);
};
function finish(code) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### koba gate\n\n${lines.join('\n')}\n`);
  process.exit(code);
}

const specId = /^koba\/([^-/]+)-/.exec(head)?.[1];
if (!specId) {
  out(`Not a koba work branch (${head || 'no pull request'}). A human is responsible for this change; the gate has nothing to check.`);
  finish(0);
}

const blockers = [];
const baseConfigText = tryGit(dir, ['show', `${base}:.koba/config.json`]);
const config = { ...DEFAULT_CONFIG, ...(baseConfigText ? JSON.parse(baseConfigText) : {}) };

// 1. The spec was approved by a human on the base branch
const specName = existsSync(join(dir, 'specs')) ? readdirSync(join(dir, 'specs')).find((f) => f.startsWith(`${specId}-`) && f.endsWith('.md')) : null;
const baseSpec = specName ? tryGit(dir, ['show', `${base}:specs/${specName}`]) : null;
if (!baseSpec) blockers.push(`the spec ${specId} is not on ${base}`);
else if (!/^status:\s*approved\b/m.test(/^---\n([\s\S]*?)\n---/.exec(baseSpec)?.[1] ?? '')) blockers.push(`the spec ${specId} is not approved on ${base}`);

// 2. The verifier passed it, and no change subject to verification was made after that
const evidence = join(dir, '.koba', 'evidence', specId);
const verdict = readJson(join(evidence, 'verdict.json'), null);
if (!verdict) {
  blockers.push('no verifier verdict (verdict.json)');
} else if (verdict.verdict !== 'pass') {
  blockers.push('the verifier rejected it');
} else {
  // What a merge of the base branch brought in is not a change after the check (koba#25).
  const changed = changedAfterVerdict(dir, base, verdict.head, config.verify_exempt);
  if (changed === null) {
    blockers.push('the commit the verifier checked is not on this branch');
  } else if (changed.length > 0) {
    blockers.push(`changes after the verifier's check: ${changed.slice(0, 5).join(', ')}`);
  }
}

// 3. The local verification passed (CI verifies again in its own job)
const result = readJson(join(evidence, 'result.json'), null);
if (!result?.ok) blockers.push('no passing local verification (result.json)');

// 4. A work branch does not change the files that decide pass/fail
const mergeBase = tryGit(dir, ['merge-base', base, 'HEAD']);
const changed = mergeBase ? (tryGit(dir, ['diff', '--name-only', '-z', mergeBase, 'HEAD']) ?? '').split('\0').filter(Boolean) : [];
if (!mergeBase) blockers.push(`cannot find the common ancestor with ${base}`);
const touched = changed.filter((p) => matchesAny(p, config.protected_paths));
if (touched.length > 0) blockers.push(`a work branch changed protected files: ${touched.join(', ')}`);

// 5. A work branch puts no record into git: records are issues (ADR 0002)
const records = trackedRecords(dir, base);
if (records.length > 0) blockers.push(`a work branch commits records, which belong in issues: ${records.slice(0, 5).join(', ')}`);

const risk = classifyRisk(changed.filter((p) => !p.startsWith('.koba/evidence/')), config);
out(`Spec ${specId}, branch \`${head}\`, compared with \`${base}\`.`);
out('');
if (risk.human_review) {
  out('**Hard-to-undo changes: a human should look at these before merging.**');
  for (const r of risk.reasons) out(`- \`${r.path}\` (${r.rule})`);
} else {
  out('No hard-to-undo changes.');
}
out('');
if (blockers.length > 0) {
  out('**The gate does not pass.**');
  for (const b of blockers) out(`- ${b}`);
  finish(1);
}
out('The gate passes: the spec is approved on the base branch, the verifier passed it, and nothing changed after the verdict.');
finish(0);
