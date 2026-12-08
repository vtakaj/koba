// koba-init [--github]
// Places the koba templates in the current project. Existing files are not overwritten.
// --github also sets up the remote half of the merge gate on GitHub (needs `gh`, signed in as an admin of the
// repository): pull requests and the checks `koba / verify` and `koba / gate` become required on the default
// branch, force-pushes and deletion are blocked, auto-merge is allowed, and merged branches are deleted.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PLUGIN_ROOT, kobaVersion } from './lib.mjs';

const templates = join(PLUGIN_ROOT, 'templates');
const dir = process.cwd();

function walk(d) {
  return readdirSync(d).flatMap((name) => {
    const full = join(d, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

for (const src of walk(templates)) {
  const rel = relative(templates, src);
  if (rel === 'CLAUDE.fragment.md') continue;
  const dest = join(dir, rel);
  if (existsSync(dest)) {
    console.log(`kept:     ${rel}`);
    continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  // The workflow pins the koba version it takes the gate from.
  writeFileSync(dest, readFileSync(src, 'utf8').replaceAll('__KOBA_VERSION__', `v${kobaVersion().version}`), { mode: statSync(src).mode });
  console.log(`created:  ${rel}`);
}

const marker = '<!-- koba -->';
const claudeMd = join(dir, 'CLAUDE.md');
const current = existsSync(claudeMd) ? readFileSync(claudeMd, 'utf8') : '';
if (!current.includes(marker)) {
  appendFileSync(claudeMd, (current && !current.endsWith('\n\n') ? '\n' : '') + readFileSync(join(templates, 'CLAUDE.fragment.md'), 'utf8'));
  console.log('appended: CLAUDE.md');
}

const gitignore = join(dir, '.gitignore');
const ignored = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
if (!ignored.split('\n').includes('.koba/run/')) {
  appendFileSync(gitignore, (ignored && !ignored.endsWith('\n') ? '\n' : '') + '.koba/run/\n');
  console.log('appended: .gitignore');
}

console.log('\nNext: write this project\'s verification (lint, types, tests, build, E2E) in .koba/verify.sh, the CI setup in .koba/ci-setup.sh, and review human_review_paths in .koba/config.json. Then run `koba-init --github` once the workflow is on the default branch.');

if (process.argv.includes('--github')) {
  const gh = (args, input) => spawnSync('gh', args, { cwd: dir, encoding: 'utf8', input });
  const repo = gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).stdout?.trim();
  if (!repo) {
    console.error('\nkoba-init: --github needs the `gh` command, signed in, in a repository with a GitHub remote.');
    process.exit(1);
  }
  const ruleset = {
    name: 'koba-main',
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      { type: 'pull_request', parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false } },
      { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: 'koba / verify' }, { context: 'koba / gate' }] } },
    ],
  };
  const report = (label, r) => {
    console.log(`${r.status === 0 ? 'set:     ' : 'FAILED:  '} ${label}${r.status === 0 ? '' : `\n${(r.stderr || r.stdout || '').trim()}`}`);
    return r.status === 0;
  };
  console.log(`\nGitHub (${repo}):`);
  let ok = report('allow auto-merge, delete merged branches', gh(['api', '-X', 'PATCH', `repos/${repo}`, '-F', 'allow_auto_merge=true', '-F', 'delete_branch_on_merge=true', '--silent']));
  const existing = gh(['api', `repos/${repo}/rulesets`, '--jq', '.[] | select(.name == "koba-main") | .id']).stdout?.trim();
  ok = report('ruleset koba-main (pull request and checks required on the default branch)',
    gh(['api', '-X', existing ? 'PUT' : 'POST', `repos/${repo}/rulesets${existing ? `/${existing}` : ''}`, '--input', '-', '--silent'], JSON.stringify(ruleset))) && ok;
  if (!ok) process.exit(1);
  console.log('From now on, changes reach the default branch only through pull requests whose checks pass.');
}
