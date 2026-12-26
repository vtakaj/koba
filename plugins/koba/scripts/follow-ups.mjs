// koba-follow-ups
// Prints a draft work item that gathers the open follow-up issues (label koba-follow-up) of the app: the points not
// yet checked, issue by issue, and the `issues` line for the spec, so that merging the spec's pull request closes them.
// `koba-merge` opens one such issue per spec and nothing gathered them: the owner's operator wrote the same work item
// by hand three times (koba#20). It reads only; it writes no file and changes no issue. Send the output to a file in
// work-items/ and write the spec from it with /koba:spec.
//
// Exit codes  0: printed (or nothing open)   1: the issues could not be read   64: usage error
import { spawnSync } from 'node:child_process';
import { followUpsWorkItem, tryGit } from './lib.mjs';

function fail(code, message) {
  console.error(`koba-follow-ups: ${message}`);
  process.exit(code);
}

if (process.argv.length > 2) fail(64, 'usage: koba-follow-ups');
const dir = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
if (!dir) fail(64, 'run this inside a git repository.');

const listed = spawnSync('gh', ['issue', 'list', '--state', 'open', '--label', 'koba-follow-up', '--limit', '200', '--json', 'number,title,body'], { cwd: dir, encoding: 'utf8', timeout: 60000 });
let issues;
try {
  issues = listed.status === 0 ? JSON.parse(listed.stdout || '[]') : null;
} catch {
  issues = null;
}
if (!Array.isArray(issues)) fail(1, `the open koba-follow-up issues could not be read with gh.${listed.stderr ? `\n${listed.stderr.trim()}` : ''}`);
if (issues.length === 0) {
  console.error('koba-follow-ups: no open koba-follow-up issue.');
  process.exit(0);
}
issues.sort((a, b) => a.number - b.number);
const draft = followUpsWorkItem(issues);
if (draft.issues > 0) process.stdout.write(draft.text);
console.error(`koba-follow-ups: ${draft.items} open point${draft.items === 1 ? '' : 's'} in ${draft.issues} issue${draft.issues === 1 ? '' : 's'}.${draft.done.length ? ` Every point is checked on ${draft.done.map((n) => `#${n}`).join(', ')}: close ${draft.done.length === 1 ? 'it' : 'them'}.` : ''}`);
process.exit(0);
