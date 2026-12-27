// Code shared by the koba hooks and commands.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_CONFIG = {
  base_branch: 'main',
  spec_glob: 'specs/*.md',
  // Files that decide pass/fail. Agents cannot change them.
  protected_paths: ['.koba/config.json', '.koba/verify.sh', '.claude/settings.json'],
  implementer_denied_paths: ['specs/**'],
  // Hard-to-undo changes. Free inside the branch; they wait for human approval before the merge.
  human_review_paths: [],
  verify_exempt: ['**/*.md', '.koba/log/**', '.koba/evidence/**'],
  max_stop_blocks: 3,
  auto_merge: false,
  // Whether koba-merge removes from the tree the bulky evidence of merged specs (design 0002).
  prune_evidence: true,
};

export function readStdinJson() {
  try {
    const text = readFileSync(0, 'utf8');
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

export function projectDir(input = {}) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}

// A project without .koba/config.json is outside koba's scope (returns null).
export function loadConfig(dir) {
  const file = join(dir, '.koba', 'config.json');
  if (!existsSync(file)) return null;
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(file, 'utf8')) };
}

// `**` crosses directory levels; `*` matches within one level only.
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else {
          re += '.*';
        }
      } else {
        re += '[^/]*';
      }
    } else if ('\\^$+?.()|{}[]'.includes(c)) {
      re += '\\' + c;
    } else {
      re += c;
    }
  }
  return new RegExp('^' + re + '$');
}

export function matchesAny(path, globs = []) {
  return globs.some((g) => globToRegExp(g).test(path));
}

// The files the work branch changed after the verifier's check (`verified`, the commit in verdict.json), outside the
// exempt paths; null when that commit is not here. A file counts when the work branch's own change to it, compared with
// the base branch, is not what it was at the check: its change against the common ancestor with the base, at the check
// and now, differs (by `git patch-id` of a diff with no context lines). So the files a merge of the base branch brings
// in, untouched by the work branch, do not count, nor does a file both changed whose own lines the merge left as they
// were. A merge that changed the work branch's own lines (a conflict resolved by hand) counts. Until v0.15.0 every file
// that differed from the checked commit counted, and merging main after the check failed the gate (koba#25,
// kotonoha#416). Verification itself runs again on the merged state (koba-merge, and `koba / verify`). ADR 0003.
export function changedAfterVerdict(dir, base, verified, exempt = []) {
  const after = tryGit(dir, ['diff', '--name-only', '--no-renames', '-z', verified, 'HEAD']);
  if (after === null) return null;
  const then = tryGit(dir, ['merge-base', base, verified]);
  const now = tryGit(dir, ['merge-base', base, 'HEAD']);
  const own = (from, to, path) => {
    const diff = spawnSync('git', ['diff', '-U0', '--no-color', '--no-renames', '--no-ext-diff', from, to, '--', path], { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout || '';
    if (!diff) return '';
    return (spawnSync('git', ['patch-id', '--stable'], { cwd: dir, input: diff, encoding: 'utf8' }).stdout || '').split(' ')[0] || diff;
  };
  return after
    .split('\0')
    .filter(Boolean)
    .filter((p) => !matchesAny(p, exempt))
    .filter((p) => !then || !now || own(then, verified, p) !== own(now, 'HEAD', p));
}

// Paths outside the project give null.
export function toRelative(dir, filePath) {
  const rel = relative(dir, resolve(dir, filePath));
  if (rel.startsWith('..') || rel === '') return null;
  return rel.split(sep).join('/');
}

export function git(dir, args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

export function tryGit(dir, args) {
  try {
    return git(dir, args).trim();
  } catch {
    return null;
  }
}

// The verifier started on its own (`claude -p --agent koba:verifier`) in dir, with a request: its reply, or null when
// the run did not end the way a finished one does. koba-spec-check and koba-run's check of a spec against the specs
// merged after its approval use it.
export function askVerifier(dir, request) {
  const run = spawnSync(
    'claude',
    ['-p', request, '--plugin-dir', PLUGIN_ROOT, '--agent', 'koba:verifier', '--permission-prompts', 'none', '--output-format', 'json'],
    { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  let said = null;
  try {
    said = JSON.parse(run.stdout);
  } catch {
    // Not JSON: the run did not end the way a finished one does.
  }
  if (run.status !== 0 || !said || said.is_error || typeof said.result !== 'string' || !said.result.trim()) return null;
  return said.result.trim();
}

// The specs that are done on the base branch and whose file changed there after the last commit that changed this
// spec (its approval, or a later amendment): work merged after the spec was approved, which the spec was never checked
// against. Spec 033 of kotonoha ran again after spec 034 was merged, no code could meet both, and only the verifier
// found it, after a whole run (koba#21). Paths from the top of the repository, oldest change first.
export function specsMergedSince(dir, base, specFile) {
  const approval = tryGit(dir, ['log', '-1', '--format=%H', base, '--', `specs/${specFile}`]);
  if (!approval) return [];
  const changed = tryGit(dir, ['log', '--reverse', '--format=', '--name-only', `${approval}..${base}`, '--', 'specs/']) ?? '';
  const files = [...new Set(changed.split('\n').map((f) => f.trim()).filter((f) => /^specs\/[^/]+\.md$/.test(f)))];
  return files.filter((f) => f !== `specs/${specFile}` && !f.endsWith('/_template.md')
    && /^status:\s*done\b/m.test(/^---\n([\s\S]*?)\n---/.exec(tryGit(dir, ['show', `${base}:${f}`]) ?? '')?.[1] ?? ''));
}

// The verifier's answer to that check: the last line `Conflicts: none` or `Conflicts: found`, or null when it gives
// neither. koba-run stops on anything but "none"; a "none" only lets the run start, and the run's own verification and
// the verifier's cross-check of the evidence still decide the merge.
export function conflictsAnswer(reply) {
  const lines = String(reply || '').trim().split('\n');
  return /^\**Conflicts:\s*(none|found)\**\.?\s*$/i.exec(lines.at(-1).trim())?.[1].toLowerCase() ?? null;
}

// Lock files a setup installs from, and the manifests that go with them. A patch that changes a lock file has its
// dependency files applied before the setup runs again (koba#36); a manifest alone does not count.
const LOCK_FILES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'];
const MANIFEST_FILES = ['package.json'];

// The work item patch of a spec (work-items/<id>-*.patch or work-items/<id>.patch, the first by name) and the
// dependency files it changes, when one of them is a lock file. Paths are relative to dir. null when there is none.
export function patchDependencyFiles(dir, specId) {
  const items = join(dir, 'work-items');
  if (!existsSync(items)) return null;
  const name = readdirSync(items).sort().find((f) => f === `${specId}.patch` || (f.startsWith(`${specId}-`) && f.endsWith('.patch')));
  if (!name) return null;
  const patch = `work-items/${name}`;
  const r = spawnSync('git', ['apply', '--numstat', '-z', patch], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) return null;
  // Each entry is "added<TAB>deleted<TAB>path"; a rename has an empty path, then the old and the new path.
  const parts = r.stdout.split('\0');
  const paths = [];
  for (let i = 0; i < parts.length; i++) {
    const m = /^[-\d]+\t[-\d]+\t(.*)$/s.exec(parts[i]);
    if (!m) continue;
    if (m[1] === '') i += 2;
    else paths.push(m[1]);
  }
  const files = paths.filter((p) => LOCK_FILES.includes(basename(p)) || MANIFEST_FILES.includes(basename(p)));
  return files.some((p) => LOCK_FILES.includes(basename(p))) ? { patch, files } : null;
}

// After a run finished (the spec is marked done on the work branch), the branch's change to the files of the work item
// patch, against what the patch holds: a fix made by hand after the run (a test's time limit raised for the CI runner,
// kotonoha#721) makes them differ, and a spec that asks for "the change is the patch" can no longer be met by a second
// run, which then stops only after the verifier (koba#42). Compared by `git patch-id --stable` of `git diff` from the
// common ancestor with the base, as the specs of kotonoha check it. null when they agree, when the run did not finish,
// or when there is no patch; otherwise { patch, branch, expected }.
export function finishedChangeDiffers(dir, base, specId, specFile) {
  const spec = join(dir, 'specs', specFile);
  if (!existsSync(spec) || !/^status:\s*done\b/m.test(/^---\n([\s\S]*?)\n---/.exec(readFileSync(spec, 'utf8'))?.[1] ?? '')) return null;
  const items = join(dir, 'work-items');
  if (!existsSync(items)) return null;
  const name = readdirSync(items).sort().find((f) => f === `${specId}.patch` || (f.startsWith(`${specId}-`) && f.endsWith('.patch')));
  if (!name) return null;
  const patch = `work-items/${name}`;
  const numstat = spawnSync('git', ['apply', '--numstat', '-z', patch], { cwd: dir, encoding: 'utf8' });
  if (numstat.status !== 0) return null;
  const parts = numstat.stdout.split('\0');
  const paths = [];
  for (let i = 0; i < parts.length; i++) {
    const m = /^[-\d]+\t[-\d]+\t(.*)$/s.exec(parts[i]);
    if (!m) continue;
    if (m[1] === '') { paths.push(parts[i + 1], parts[i + 2]); i += 2; } else paths.push(m[1]);
  }
  const from = tryGit(dir, ['merge-base', base, 'HEAD']);
  if (from === null || paths.length === 0) return null;
  const id = (input) => (spawnSync('git', ['patch-id', '--stable'], { cwd: dir, input, encoding: 'utf8' }).stdout || '').split(' ')[0];
  const diff = spawnSync('git', ['diff', '--no-color', '--no-ext-diff', from, 'HEAD', '--', ...paths], { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout || '';
  const branch = id(diff);
  const expected = id(readFileSync(join(dir, patch), 'utf8'));
  return branch && expected && branch !== expected ? { patch, branch, expected } : null;
}

// Uncommitted files (excluding .koba/run/).
function uncommittedFiles(dir) {
  // Do not use tryGit: it trims surrounding whitespace (when the leading status column is a space, the first character of the path is lost).
  let out;
  try {
    out = git(dir, ['status', '--porcelain=v1', '-uall', '-z']);
  } catch {
    return [];
  }
  const files = [];
  const parts = out.split('\0').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const status = parts[i].slice(0, 2);
    const path = parts[i].slice(3);
    if (status[0] === 'R' || status[0] === 'C') i++; // the rename source path follows
    if (!path.startsWith('.koba/run/')) files.push(path);
  }
  return files;
}

// Uncommitted files, as a list (excluding .koba/run/).
export function uncommitted(dir) {
  return uncommittedFiles(dir).sort();
}

// Among uncommitted changes, the files subject to verification.
export function pendingChanges(dir, config) {
  return uncommittedFiles(dir)
    .filter((p) => !matchesAny(p, config.verify_exempt))
    .sort();
}

// Files changed on this branch relative to the base branch (both committed and uncommitted).
export function branchChanges(dir, config) {
  const base = tryGit(dir, ['merge-base', 'HEAD', config.base_branch]);
  const committed = base ? git(dir, ['diff', '--name-only', '-z', base, 'HEAD']).split('\0').filter(Boolean) : [];
  return [...new Set([...committed, ...uncommittedFiles(dir)])].sort();
}

// Decides from the changed files whether human approval is required before the merge.
export function classifyRisk(files, config) {
  const reasons = [];
  for (const path of files) {
    const rule = config.human_review_paths.find((g) => globToRegExp(g).test(path));
    if (rule) reasons.push({ path, rule });
  }
  return { human_review: reasons.length > 0, reasons };
}

// A fingerprint made from the content of the changes. Used to compare the state at verification time with the current state.
export function fingerprint(dir, files) {
  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(f + '\0');
    const full = join(dir, f);
    if (existsSync(full) && statSync(full).isFile()) hash.update(readFileSync(full));
    else hash.update('<deleted>');
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function newestMtime(dir, files) {
  let newest = 0;
  for (const f of files) {
    const full = join(dir, f);
    if (existsSync(full)) newest = Math.max(newest, statSync(full).mtimeMs);
  }
  return newest;
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

// The koba version in use. The tag if there is one, otherwise the commit. -dirty is appended when there are uncommitted changes.
export function kobaVersion() {
  const manifest = readJson(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), {});
  let rev = 'unknown';
  try {
    rev = git(PLUGIN_ROOT, ['describe', '--tags', '--always', '--dirty']).trim();
  } catch {
    // when placed outside git, return only the manifest version
  }
  return { version: manifest.version || 'unknown', rev };
}

// Brings the local base branch up to date with the remote, and removes what is finished: worktrees and local
// koba/ branches whose work is already in the base branch on the remote. Merges happen on the remote (a human
// presses Merge on the pull request), so nothing local knows about them until this runs.
// Throws an Error with a message for the human when the local state cannot follow the remote.
export function syncWithRemote(top, config, log = () => {}) {
  const fetched = spawnSync('git', ['fetch', '-q', '--prune', 'origin'], { cwd: top, encoding: 'utf8', timeout: 60000 });
  if (fetched.status !== 0) {
    throw new Error(`cannot reach the remote "origin". Set KOBA_OFFLINE=1 to run without it.\n${(fetched.stderr || '').trim()}`);
  }
  const remoteBase = `origin/${config.base_branch}`;
  if (tryGit(top, ['rev-parse', '--verify', '--quiet', remoteBase]) === null) return { removed: [] };
  if (tryGit(top, ['rev-parse', '--abbrev-ref', 'HEAD']) === config.base_branch) {
    if (tryGit(top, ['merge-base', '--is-ancestor', 'HEAD', remoteBase]) === null) {
      throw new Error(`the local ${config.base_branch} has commits that are not on ${remoteBase}. Changes reach ${config.base_branch} through pull requests: move them to a branch.`);
    }
    const ff = spawnSync('git', ['merge', '-q', '--ff-only', remoteBase], { cwd: top, encoding: 'utf8' });
    if (ff.status !== 0) throw new Error(`could not bring the local ${config.base_branch} up to date with ${remoteBase}.\n${(ff.stderr || '').trim()}`);
  }
  const merged = (branch) => tryGit(top, ['merge-base', '--is-ancestor', branch, remoteBase]) !== null
    && tryGit(top, ['rev-list', '--count', `${remoteBase}..${branch}`]) === '0';
  const removed = [];
  // Worktrees whose work is already in the base branch are finished: remove them and their local branches.
  const root = join(dirname(top), `${basename(top)}.koba`);
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    const wt = join(root, name);
    const branch = tryGit(wt, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (!branch || !branch.startsWith('koba/') || tryGit(wt, ['status', '--porcelain']) !== '' || !merged(branch)) continue;
    // A record file is ignored by git, and would go with the worktree: keep it in the main checkout (ADR 0002).
    for (const record of localRecords(wt)) log(`kept record ${record.id} as a file: ${keepRecord(record.file, join(top, '.koba', 'log'))}`);
    if (spawnSync('git', ['worktree', 'remove', wt], { cwd: top }).status === 0) {
      spawnSync('git', ['branch', '-q', '-D', branch], { cwd: top });
      removed.push(branch);
      log(`removed the finished worktree ${wt} (${branch} is merged).`);
    }
  }
  // Work branches left without a worktree, once merged, are finished too.
  const current = tryGit(top, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const checkedOut = (tryGit(top, ['worktree', 'list', '--porcelain']) ?? '').split('\n').filter((l) => l.startsWith('branch refs/heads/')).map((l) => l.slice('branch refs/heads/'.length));
  for (const branch of (tryGit(top, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/koba/']) ?? '').split('\n').filter(Boolean)) {
    if (branch === current || checkedOut.includes(branch) || !merged(branch)) continue;
    if (spawnSync('git', ['branch', '-q', '-D', branch], { cwd: top }).status === 0) {
      removed.push(branch);
      log(`removed the merged branch ${branch}.`);
    }
  }
  return { removed };
}

// Records: what a run or an operator writes when work stopped, a human fixed something, or a defect slipped past
// verification. They live as issues labeled `koba-record` in the app's repository, not in its git history
// (ADR 0002). During a run the agent writes the record as a file in .koba/log/, which git ignores: the stop-gate
// reads it there, and koba-run files it as an issue when the run ends.
export const RECORD_LABEL = 'koba-record';
export const RECORD_DESCRIPTION = 'A stop, a human fix, or an escaped defect, waiting for a koba retro';

// The fields of a record, from its text. The title is the `title:` field, else the first line under "What happened".
export function parseRecord(text, fallbackId = '') {
  const head = /^---\n([\s\S]*?)\n---/.exec(String(text))?.[1] ?? '';
  const word = (key) => new RegExp(`^${key}:[ \\t]*([^\\s#]\\S*)`, 'm').exec(head)?.[1] ?? '';
  const line = (key) => (new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(head)?.[1] ?? '').replace(/\s+#\s.*$/, '').trim();
  const happened = /^## What happened[ \t]*\n+([^\n#][^\n]*)/m.exec(String(text))?.[1]?.trim() ?? '';
  let title = line('title') || happened;
  if (title.length > 100) title = `${title.slice(0, 97)}...`;
  return { id: word('id') || fallbackId, kind: word('kind'), spec: word('spec'), title, text: String(text) };
}

// The record files in .koba/log/ under dir (the template, if one is left there, is not a record).
export function localRecords(dir) {
  const logDir = join(dir, '.koba', 'log');
  if (!existsSync(logDir)) return [];
  return readdirSync(logDir).filter((n) => n.endsWith('.md') && !n.startsWith('_')).sort().map((name) => {
    const file = join(logDir, name);
    return { ...parseRecord(readFileSync(file, 'utf8'), name.replace(/\.md$/, '')), file };
  });
}

// The fields of the record template (skills/record/SKILL.md) that a record leaves out or empty. The template was a
// file in the plugin's folder, which a run's session cannot read: the read is outside its working directory and is
// denied with no one to ask (koba#23). It is in the skill now; this says when a record was written without it.
const RECORD_FIELDS = ['id', 'title', 'kind', 'factory_version', 'where', 'category'];
export function missingRecordFields(text) {
  const head = /^---\n([\s\S]*?)\n---/.exec(String(text))?.[1] ?? '';
  const missing = RECORD_FIELDS.filter((key) => !new RegExp(`^${key}:[ \\t]*[^\\s#]`, 'm').test(head));
  if (!/^## What happened[ \t]*$/m.test(String(text))) missing.push('## What happened');
  return missing;
}
// The record as it is posted: the record itself, with a line at the end when fields of the template are missing.
function recordText(record) {
  const missing = missingRecordFields(record.text);
  return missing.length === 0 ? record.text
    : `${record.text.trimEnd()}\n\n> koba: this record leaves out fields of the record template (${missing.join(', ')}). Fill them in when the retro reads it.\n`;
}

// The issue a record becomes: the record itself is the body.
export function recordIssue(record) {
  const what = [record.kind, record.spec && `spec ${record.spec}`].filter(Boolean).join(', ');
  return { title: `record ${record.id}: ${record.title || what || 'no title'}`, body: recordText(record) };
}

// Files each record as an issue on the remote and removes its file. A record whose issue cannot be opened (no remote,
// no `gh`, KOBA_ISSUES=0, an error) stays a file, moved to keepDir when it is elsewhere: a worktree is removed once
// its branch is merged, and git does not keep an ignored file. Returns one line per record, for the human.
export function fileRecords(records, { dir, keepDir, home, online = true }) {
  const lines = [];
  for (const record of records) {
    const url = online ? openIssue(dir, { ...recordIssue(record), body: redactHome(recordText(record), home), label: RECORD_LABEL, description: RECORD_DESCRIPTION }) : null;
    if (url) {
      rmSync(record.file, { force: true });
      lines.push(`filed record ${record.id}: ${url}`);
    } else {
      const kept = keepRecord(record.file, keepDir);
      const why = !online ? 'no remote' : process.env.KOBA_ISSUES === '0' ? 'KOBA_ISSUES=0' : 'the issue could not be opened';
      lines.push(`kept record ${record.id} as a file (${why}): ${kept}. File it with /koba:record, then delete the file.`);
    }
  }
  return lines;
}

function keepRecord(file, keepDir) {
  if (resolve(dirname(file)) === resolve(keepDir)) return file;
  mkdirSync(keepDir, { recursive: true });
  const name = basename(file, '.md');
  let target = join(keepDir, `${name}.md`);
  for (let n = 2; existsSync(target); n++) target = join(keepDir, `${name}-${n}.md`);
  writeFileSync(target, readFileSync(file));
  rmSync(file, { force: true });
  return target;
}

// Record files a branch adds or changes in git since it left `base` (removing them is fine). Records are issues and
// .koba/log/ is ignored by git, so such a file was added on purpose (`git add -f`) and would put a record in the app's
// history (ADR 0002).
export function trackedRecords(dir, base) {
  const mergeBase = tryGit(dir, ['merge-base', base, 'HEAD']);
  if (!mergeBase) return [];
  return (tryGit(dir, ['diff', '--name-only', '--diff-filter=d', '-z', mergeBase, 'HEAD', '--', '.koba/log']) ?? '').split('\0').filter(Boolean);
}

// The open `koba-record` issues, or null when they cannot be read (no `gh`, not signed in, no GitHub remote,
// KOBA_ISSUES=0). Reading them never fails a command.
export function openRecordIssues(dir) {
  if (process.env.KOBA_ISSUES === '0') return null;
  const listed = spawnSync('gh', ['issue', 'list', '--state', 'open', '--label', RECORD_LABEL, '--limit', '200', '--json', 'number,title'], { cwd: dir, encoding: 'utf8', timeout: 60000 });
  if (listed.status !== 0) return null;
  try {
    const issues = JSON.parse(listed.stdout || '[]');
    return Array.isArray(issues) ? issues : null;
  } catch {
    return null;
  }
}

// One line for the human: how many records wait for a retro, and what to run. Empty when there are none known.
// Nothing starts a retro by itself, so the commands a human runs anyway report these (record 2026-12-09-04's retro).
export function openRecordsNotice({ issues, files }) {
  const parts = [];
  if (issues?.length) parts.push(`${issues.length} issue${issues.length === 1 ? '' : 's'} labeled ${RECORD_LABEL}: ${issues.map((i) => `#${i.number}`).join(', ')}`);
  if (files.length) parts.push(`${files.length} file${files.length === 1 ? '' : 's'} in .koba/log not filed yet: ${files.map((r) => r.id).join(', ')}`);
  const total = (issues?.length ?? 0) + files.length;
  if (total === 0) return '';
  const unread = issues === null ? ' The open issues could not be read.' : '';
  return `${total} open record${total === 1 ? '' : 's'} (${parts.join('; ')}). Run /koba:retro to turn ${total === 1 ? 'it' : 'them'} into proposed changes to koba.${unread}`;
}

// The web address of a GitHub remote, or null for any other remote (a local path, another host).
export function githubRepoUrl(remoteUrl) {
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(String(remoteUrl || '').trim());
  return m ? `https://github.com/${m[1]}` : null;
}

// The evidence page as the body of a pull request. In the repository the page names its screenshots by file name,
// which a pull request body does not resolve; and a phone screenshot at full width makes the page very long.
// Each image on a line of its own becomes one pinned to the commit, 240 wide, so that they sit side by side.
// The files themselves are not touched.
export function pullRequestBody(report, { repoUrl, sha, evidenceRel }) {
  if (!repoUrl || !sha) return report;
  const attr = (text) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  return report.replace(/^!\[([^\]]*)\]\(([\w.-]+\.(?:png|jpe?g|gif|webp))\)[ \t]*$/gim, (_, alt, file) =>
    `<img src="${repoUrl}/blob/${sha}/${evidenceRel}/${encodeURIComponent(file)}?raw=true" width="240" alt="${attr(alt)}" title="${attr(alt)}">`);
}

// The command line of a Bash call that runs koba-verify together with something else, or with its output sent
// elsewhere. Such a call runs inside the sandbox as a whole, where a simulator or a browser cannot be reached
// (kotonoha record 2026-12-12-01). Naming koba-verify as an argument (`grep koba-verify file`) is not running it.
export function verifyNotAlone(command) {
  const text = String(command || '').trim();
  const parts = text.split(/&&|\|\||[;|\n&]/).map((part) => part.trim()).filter(Boolean);
  const runsVerify = (part) => /^(?:\w+=\S*\s+)*(?:\S*\/)?koba-verify(?:\s|$)/.test(part);
  if (!parts.some(runsVerify)) return false;
  return parts.length > 1 || /[<>&]/.test(text) || !runsVerify(text);
}

// A Bash call that writes a file from a heredoc: the heredoc feeds a script interpreter (`python3 - <<'EOF'`), or its
// output goes to a file (`cat > src/a.ts <<'EOF'`, `cat <<EOF >> f`, `tee f <<EOF`). The implementer is told to write
// files with the Edit and Write tools only (kotonoha record 2026-12-11-01), and changed a test with a Python heredoc
// anyway (kotonoha#396). Only the lines that open a heredoc are read: the body may hold `>` of its own. A heredoc given
// to a command as its input (`git commit -F - <<'EOF'`, `gh pr create --body "$(cat <<'EOF'`) writes no file.
export function writesWithHeredoc(command) {
  const opens = /<<-?\s*["']?[A-Za-z_]\w*["']?/;
  return String(command || '')
    .split('\n')
    .filter((line) => opens.test(line.replace(/<<</g, '')))
    .some((line) =>
      /(?:^|[;&|(]\s*|\b(?:then|do|exec)\s+)(?:\w+=\S*\s+)*(?:\S*\/)?(?:python[\d.]*|node|ruby|perl|bash|sh|zsh|deno|bun)(?=\s|$)/.test(line.trim())
      || /(?:^|[^\d&<>])>>?\s*(?!&|\/dev\/)[^\s&|;]/.test(line)
      || /(?:^|[;&|(]\s*)tee\s/.test(line.trim()));
}

// What the spec leaves for a human to look at before the merge (`human_check` in its front matter): the look of a
// screen, wording, anything no test can pass or fail. An empty list means the machine checks are enough, and the owner
// agreed to that by approving the spec. null means the spec does not say, which is read as "a human looks".
export function specHumanChecks(specText) {
  const head = /^---\n([\s\S]*?)\n---/.exec(String(specText || ''))?.[1] ?? '';
  const list = frontMatterList(head, 'human_check');
  if (list === null) return null;
  return list.map(unquote).filter(Boolean);
}
// An item written in quotation marks, without them. A mark at one end only is part of the words: `the table "The
// chunks"` lost its last mark (kotonoha#69).
function unquote(item) {
  return item.replace(/^(["'])(.*)\1$/, '$2');
}
// The items of a list in the front matter, or null when the field is not there or holds no list. Three forms are read:
// on one line (`name: [a, b]   # note`), a flow list spread over lines (`name: [` … `]`), and a block list (`name:`,
// then `- item` on a line of its own for each item; a more indented line under an item continues it). Until koba#22
// only the first was read, and a spec that wrote `human_check` as a block list was reported as not saying.
// A block list whose items are all empty is null, not empty: an empty `human_check` lets the factory merge unseen.
function frontMatterList(head, name) {
  const lines = head.split('\n');
  const at = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (at === -1) return null;
  const value = lines[at].slice(name.length + 1);
  if (/^[ \t]*\[/.test(value)) {
    const first = value.slice(value.indexOf('[') + 1);
    const oneLine = closedList(first);
    if (oneLine !== null) return splitList(oneLine);
    const next = lines.slice(at + 1);
    const end = next.findIndex((line) => FRONT_MATTER_KEY.test(line));
    const spread = closedList([first, ...(end === -1 ? next : next.slice(0, end))].map(withoutNote).join(' '));
    return spread === null ? null : splitList(spread);
  }
  if (withoutNote(value).trim() !== '') return null;
  const items = [];
  for (const line of lines.slice(at + 1)) {
    if (withoutNote(line).trim() === '') continue;
    const item = /^[ \t]*-(?:[ \t]+(.*))?$/.exec(line);
    if (item) items.push(withoutNote(item[1] ?? '').trim());
    else if (/^[ \t]/.test(line) && items.length > 0) items[items.length - 1] = `${items.at(-1)} ${withoutNote(line).trim()}`.trim();
    else break;
  }
  return items.some(Boolean) ? items : null;
}
const FRONT_MATTER_KEY = /^[A-Za-z_][\w-]*:/;
// The text of a list up to the `]` that closes it, so that an item may hold brackets of its own and the note after
// the list may too; null when it is not closed.
function closedList(rest) {
  let depth = 0;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '[') depth += 1;
    else if (rest[i] === ']') {
      if (depth === 0) return rest.slice(0, i);
      depth -= 1;
    }
  }
  return null;
}
// A line without its note (` # ...`). A `#` not followed by a space stays, as in `#45`.
function withoutNote(line) {
  return line.replace(/(?:^|[ \t])#(?:[ \t].*)?$/, '');
}
// The items of a flow list. A comma inside brackets or quotation marks belongs to its item: "the answer in x.png
// (shown words, the faint word)" is one point, and was shown to the owner as three (kotonoha#65).
function splitList(list) {
  const items = [];
  let item = '';
  let depth = 0;
  let quote = null;
  for (const ch of list) {
    if (quote) quote = ch === quote ? null : quote;
    else if (ch === '"' || (ch === "'" && item.trim() === '')) quote = ch;
    else if ('([{（「'.includes(ch)) depth += 1;
    else if (')]}）」'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0 && !quote) {
      items.push(item.trim());
      item = '';
    } else item += ch;
  }
  items.push(item.trim());
  return items;
}

// The issues a spec resolves (`issues` in its front matter, as numbers with or without `#`). The pull request names
// each with a closing keyword, so that merging it closes them: without that the owner closed each by hand after a
// merge (kotonoha#46 after kotonoha#51). Anything that is not a positive whole number is dropped.
export function specIssues(specText) {
  const head = /^---\n([\s\S]*?)\n---/.exec(String(specText || ''))?.[1] ?? '';
  const numbers = (frontMatterList(head, 'issues') ?? []).map((item) => /^#?([1-9]\d*)$/.exec(unquote(item))?.[1]).filter(Boolean).map(Number);
  return [...new Set(numbers)];
}
// GitHub closes an issue only when each number has its own keyword ("Closes #1, #2" closes the first alone).
export function closingLines(issues) {
  return issues.map((n) => `Closes #${n}`).join('\n');
}

// The local home path (it contains the user name), in the two forms it appears in: as it is, and with its slashes
// turned into dashes, in the folders Claude Code names after the project (/private/tmp/claude-NNN/-Users-name-…).
// Whatever is committed or posted may be published.
export function homeForms(home) {
  return [home, home.replaceAll('/', '-')];
}
export function redactHome(text, home) {
  return homeForms(home).reduce((kept, form) => kept.split(form).join('~'), String(text));
}

// The text under a `## heading` of a Markdown page, up to the next heading of that level or higher, trimmed; '' when
// the page has no such heading. The heading is matched without regard to case.
export function markdownSection(text, heading) {
  const lines = String(text || '').split('\n');
  const want = heading.trim().toLowerCase();
  const start = lines.findIndex((line) => /^##\s/.test(line) && line.replace(/^##\s+/, '').trim().toLowerCase() === want);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

// A section that says there is nothing in it ("None", "- None.", "None (the spec asks for no screenshot)").
function saysNone(section) {
  return /^(?:[-*]\s*)?(?:none|n\/a|nothing)\b[^\n]*$/i.test(section.trim()) || section.trim() === '';
}

// What a spec lists as hard to undo (`irreversible` in its front matter).
export function specIrreversible(specText) {
  const head = /^---\n([\s\S]*?)\n---/.exec(String(specText || ''))?.[1] ?? '';
  return (frontMatterList(head, 'irreversible') ?? []).map(unquote).filter(Boolean);
}

// The body of the pull request of a spec: only what a human has to read to decide the merge (koba#27). The evidence
// page used to be the whole body, and the points for the owner were lost under the cross-check table and the
// verifier's findings. Those stay in the evidence files on the branch, and the body links to them. Nothing is dropped:
// each part here is copied from a file, and each file not copied is linked.
//   report  the evidence page (report.md)         spec    the approved spec, from the base branch
//   result  result.json, verdict  verdict.json, run  run.json, merge  merge.json
//   link    (file) => a link to a file in the evidence folder at the pushed commit, or null when there is none
//   specLink  a link to the approved spec        images  (text) => the text with its screenshots made visible
export function pullRequestSummary({ report = '', spec = '', result = null, verdict = null, run = null, merge = null, link = (f) => `\`${f}\``, specLink = null, images = (t) => t, followUps = 0 }) {
  const out = [];
  // The first paragraph of the spec's purpose; the spec itself is linked. The owner read all of it at approval.
  const purpose = markdownSection(spec, 'Purpose').split(/\n\s*\n/)[0].trim();
  if ((purpose && !saysNone(purpose)) || specLink) out.push('## What changes', '', ...(purpose && !saysNone(purpose) ? [purpose, ''] : []), ...(specLink ? [`Spec: ${specLink}`, ''] : []));

  // The points for a human's eye. The evidence page starts them with the spec's human_check; without a page, the list.
  const look = markdownSection(report, 'Things for a human to check');
  const checks = merge?.human_check ?? [];
  out.push('## For a human to check', '');
  if (look && !saysNone(look)) out.push(images(look), '');
  else if (checks.length > 0) out.push(...checks.map((c) => `- ${c}`), '');
  else out.push('Nothing: the spec leaves no point for a human to look at.', '');

  // The decisions the spec leaves to the owner, one line each (its lead: the words in bold, or its first sentence).
  // The owner read them in full at the approval; the spec is linked for the reasons.
  const decisions = markdownSection(spec, 'Decisions for a human');
  if (decisions && !saysNone(decisions)) {
    const leads = decisionLeads(decisions);
    out.push('## Decisions for a human', '', ...(leads.length > 0 ? leads.map((l) => `- ${l}`) : [decisions]), '',
      ...(specLink && leads.length > 0 ? [`In full, with the reasons: "Decisions for a human" in ${specLink}.`, ''] : []));
  }
  const hard = [...specIrreversible(spec).map((i) => `- ${i}`), ...(merge?.risk?.reasons ?? []).map((r) => `- \`${r.path}\` (${r.rule})`)];
  if (hard.length > 0) out.push('## Hard to undo', '', ...hard, '');

  const shots = markdownSection(report, 'Screenshots');
  if (shots && !saysNone(shots) && /!\[[^\]]*\]\(/.test(shots)) out.push('## Screenshots', '', images(shots), '');

  // The verification, as figures and links. The cross-check of each criterion, the files touched and the verifier's
  // findings are on the evidence page.
  out.push('## Verification', '');
  const verified = result ? (result.ok ? 'passed' : 'failed') : null;
  const said = verdict?.verdict ?? null;
  if (verified || said) out.push(`- ${[verified && `Machine verification: ${verified}`, said && `verifier: ${said}`].filter(Boolean).join('; ')}`);
  if (merge) {
    const how = merge.decision === 'merged' && merge.by === 'auto' ? 'by the factory, once the required checks pass (no hard-to-undo change, and the spec leaves nothing for a human to look at)'
      : merge.decision === 'waiting' ? `waits for a human (${merge.waiting_for})`
      : merge.decision;
    out.push(`- Merge: ${how}`);
  }
  out.push(...runLines(run));
  if (followUps > 0) out.push(`- Follow-ups: ${followUps}, opened as an issue (they do not block the merge)`);
  const page = link('report.md');
  const others = ['verify.log', 'result.json', 'run.json', 'merge.json'].map(link).filter(Boolean);
  if (page || others.length > 0) {
    out.push(`- Evidence: ${[page && `${page} (the cross-check of each criterion, the files touched, the verifier's findings)`, ...others].filter(Boolean).join(', ')}`);
  }
  return `${out.join('\n').trimEnd()}\n`;
}

// The lead of each top-level item of a list: the words in bold at its start, or else its first sentence, cut at 200
// characters.
export function decisionLeads(section) {
  return String(section).split('\n').filter((line) => /^[-*]\s+/.test(line)).map((line) => {
    const text = line.replace(/^[-*]\s+/, '').trim();
    const bold = /^\*\*(.+?)\*\*/.exec(text)?.[1];
    const lead = bold ?? (/^(.+?[.?!。？！])(?:\s|$)/.exec(text)?.[1] ?? text);
    return lead.length > 200 ? `${lead.slice(0, 199)}…` : lead;
  });
}

function runLines(run) {
  if (!run) return [];
  const lines = [];
  const parts = [];
  if (typeof run.total_cost_usd === 'number') parts.push(`$${run.total_cost_usd.toFixed(2)}`);
  if (typeof run.num_turns === 'number') parts.push(`${run.num_turns} turns`);
  if (typeof run.wall_ms === 'number') parts.push(`${Math.max(1, Math.round(run.wall_ms / 60000))} min`);
  if (run.koba?.version) parts.push(`koba v${run.koba.version}`);
  if (parts.length > 0) lines.push(`- Run: ${parts.join(', ')}`);
  const denials = Array.isArray(run.permission_denials) ? run.permission_denials : [];
  lines.push(`- Permission denials: ${denials.length}`);
  for (const d of denials.slice(0, 10)) {
    const what = String(d.tool_input?.command ?? d.tool_input?.file_path ?? d.command ?? '').replace(/\s+/g, ' ').replaceAll('`', "'").slice(0, 160);
    lines.push(`  - ${d.tool_name ?? 'tool'}${what ? `: \`${what}\`` : ''}`);
  }
  return lines;
}

// The files of a spec's evidence that decisions are made from, and that the pull request and the retro read. They
// stay in the tree for good; the rest of a merged spec's evidence is pruned (koba#26, design 0002). baseline.txt is
// at most BASELINE_TAIL lines plus a few summary lines, so keeping it does not make the evidence grow (koba#38).
export const EVIDENCE_KEPT = ['report.md', 'verdict.json', 'result.json', 'merge.json', 'run.json', 'run.md', 'baseline.txt'];

// The summary of the baseline verification kept as `.koba/evidence/<id>/baseline.txt`, so that the verifier can
// compare a test count after the change with the count before it (koba#38, kotonoha#654). The test summary lines
// (jest's `Tests:` and `Test Suites:`, vitest's `Test Files`) wherever they are in the output, then its last lines.
export const BASELINE_TAIL = 20;
export function baselineSummary(output, { base = '', sha = '', status = 0 } = {}) {
  const lines = String(output || '').replace(/\x1b\[[0-9;]*m/g, '').trimEnd().split('\n');
  const tail = lines.slice(-BASELINE_TAIL);
  const counts = lines.slice(0, -BASELINE_TAIL).filter((l) => /^\s*(Tests|Test Suites|Test Files)\s*:?\s+\d/.test(l));
  return [
    `Baseline verification (.koba/verify.sh) on the untouched work branch, at ${base} ${sha}, exit code ${status}.`,
    ...(counts.length ? ['', 'Test summary lines:', ...counts] : []),
    '',
    `Last ${tail.length} lines of the output:`,
    ...tail,
    '',
  ].join('\n');
}

// The evidence files in HEAD's tree that can leave it: those of the specs that are `done` on the base branch, apart
// from the files in EVIDENCE_KEPT and from the spec `except` (the spec of the branch). A folder with no spec of its
// name is left alone. Which specs are done is read from the base branch, which a work branch cannot change.
export function prunableEvidence(dir, base, except = null) {
  const specs = (tryGit(dir, ['ls-tree', '--name-only', `${base}:specs`]) ?? '').split('\n').filter((f) => f.endsWith('.md'));
  const done = new Set();
  for (const name of specs) {
    const id = /^([^-]+)-/.exec(name)?.[1];
    if (!id || id === except) continue;
    const head = /^---\n([\s\S]*?)\n---/.exec(tryGit(dir, ['show', `${base}:specs/${name}`]) ?? '')?.[1] ?? '';
    if (/^status:\s*done\b/m.test(head)) done.add(id);
  }
  if (done.size === 0) return [];
  const files = (tryGit(dir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', '.koba/evidence']) ?? '').split('\0').filter(Boolean);
  return files.filter((path) => {
    const m = /^\.koba\/evidence\/([^/]+)\/(.+)$/.exec(path);
    return m && done.has(m[1]) && !EVIDENCE_KEPT.includes(m[2]);
  });
}

// Removes those files from the tree in one commit. Returns { files, bytes }, or null when nothing was removed or the
// commit failed (the index is then put back). It never pushes.
export function pruneEvidence(dir, base, except = null, message = 'Prune the evidence of merged specs') {
  const files = prunableEvidence(dir, base, except);
  if (files.length === 0) return null;
  const sizes = new Map((tryGit(dir, ['ls-tree', '-r', '-l', '-z', 'HEAD', '--', '.koba/evidence']) ?? '').split('\0').filter(Boolean)
    .map((entry) => /^\S+ \S+ \S+ +(\d+|-)\t(.+)$/.exec(entry)).filter(Boolean).map((m) => [m[2], Number(m[1]) || 0]));
  const bytes = files.reduce((sum, file) => sum + (sizes.get(file) ?? 0), 0);
  // In batches, so that a long list does not exceed the length of a command line.
  const batches = [];
  for (let i = 0; i < files.length; i += 200) batches.push(files.slice(i, i + 200));
  const restore = () => {
    for (const batch of batches) {
      tryGit(dir, ['reset', '-q', 'HEAD', '--', ...batch]);
      tryGit(dir, ['checkout', 'HEAD', '--', ...batch]);
    }
  };
  for (const batch of batches) {
    if (tryGit(dir, ['rm', '-q', '--', ...batch]) === null) {
      restore();
      return null;
    }
  }
  // Only what is under .koba/evidence goes into this commit, whatever else is staged.
  if (tryGit(dir, ['commit', '-q', '-m', message, '--', '.koba/evidence']) === null) {
    restore();
    return null;
  }
  return { files, bytes };
}

// The evidence of other specs that this work branch deleted, compared with the base branch: what a clean-up of merged
// evidence (`pruneEvidence`, run by koba-merge on the branch) left on it. On a second run of the spec, after a human fix
// or an amended spec, the verifier counts those deletions as changes outside the spec (kotonoha#728, koba#42), so the
// run brings them back in one commit before the agent starts; koba-merge prunes them again at the end. The spec's own
// evidence is not touched. Returns the files brought back, or null when there were none or the commit failed.
export function restorePrunedEvidence(dir, base, specId) {
  const from = tryGit(dir, ['merge-base', base, 'HEAD']);
  if (from === null) return null;
  const deleted = (tryGit(dir, ['diff', '--name-only', '--no-renames', '--diff-filter=D', '-z', from, 'HEAD', '--', '.koba/evidence']) ?? '')
    .split('\0').filter(Boolean)
    .filter((path) => { const m = /^\.koba\/evidence\/([^/]+)\//.exec(path); return m && m[1] !== specId; })
    .filter((path) => tryGit(dir, ['cat-file', '-e', `${base}:${path}`]) !== null);
  if (deleted.length === 0) return null;
  const batches = [];
  for (let i = 0; i < deleted.length; i += 200) batches.push(deleted.slice(i, i + 200));
  for (const batch of batches) if (tryGit(dir, ['checkout', base, '--', ...batch]) === null) return null;
  if (tryGit(dir, ['commit', '-q', '-m', 'Bring back the evidence of merged specs pruned on an earlier run', '--', ...deleted]) === null) {
    for (const batch of batches) { tryGit(dir, ['reset', '-q', 'HEAD', '--', ...batch]); tryGit(dir, ['checkout', 'HEAD', '--', ...batch]); }
    return null;
  }
  return deleted;
}

export function megabytes(bytes) {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

// The issue that tells the owner a run stopped. A stop used to be visible only in the terminal and in the worktree
// (kotonoha record 2026-12-12-01).
export function stopIssue({ specId, branch, stage, reasons = [], records = [], runText = '', koba }) {
  const lines = [
    `\`koba-run ${specId}\` stopped ${stage === 'preflight' ? 'in the preflight, before anything was started' : 'before a pull request was opened'}.`,
    '',
    '## Why',
    '',
    ...(reasons.length > 0 ? reasons.map((r) => `- ${r}`) : ['- No reason was recorded. See the output of the run.']),
    '',
  ];
  if (stage !== 'preflight') lines.push(`The work so far is on the branch \`${branch}\` (pushed when the remote took it) and in its worktree.`, '');
  for (const record of records) lines.push(`## Record ${record.id}`, '', recordText(record).trim().slice(0, 6000), '');
  if (runText.trim()) lines.push('## What the run reported', '', runText.trim().slice(0, 4000), '');
  lines.push('## To go on', '', `Fix what the reasons name, then run \`koba-run ${specId}\` again: it continues in the same worktree.`, '');
  // An issue that carries the stop record is that record too (label koba-record): a retro closes it, not the pull
  // request, so that one stop is one issue (ADR 0002).
  lines.push(records.length > 0
    ? `This issue is also the record of the stop (label \`koba-record\`). When the spec has its pull request, remove the label \`koba-stopped\`; \`/koba:retro\` closes the issue with its outcome.`
    : 'Close this issue when the spec has its pull request.', '');
  if (koba?.version) lines.push(`koba v${koba.version}`);
  return { title: `spec ${specId} stopped`, body: lines.join('\n') };
}

// The issue that keeps what the verifier found and the merge did not wait for.
export function followUpIssue({ specId, title, items, pullRequestUrl, evidenceRel }) {
  const body = [
    `The verifier passed spec ${specId} and noted these points. None blocked the merge.`,
    '',
    ...items.map((item) => `- [ ] ${String(item).replace(/\s+/g, ' ').trim()}`),
    '',
    `From ${pullRequestUrl || 'the pull request of this spec'}. Evidence: \`${evidenceRel}/report.md\`.`,
    '',
    'Each point becomes a work item, or is closed here with the reason.',
    '',
  ].join('\n');
  return { title: `spec ${specId}: follow-ups${title ? ` (${title})` : ''}`, body };
}

// The points of a follow-up issue not yet done: its unchecked items (`- [ ] …`). A point checked on the issue is done.
export function openFollowUpItems(body) {
  return String(body || '')
    .split('\n')
    .map((line) => /^\s*[-*] \[ \] (.+)$/.exec(line)?.[1].trim())
    .filter(Boolean);
}

// A draft work item that gathers the open follow-up issues, as the owner's operator wrote by hand for kotonoha's
// "test follow-ups" specs (koba#20). Their points, issue by issue, and the `issues` line for the spec: `koba-merge`
// ends the spec's pull request with `Closes #N` for each, so merging it closes them (v0.9.1). An issue with no point
// left is named apart: it only needs closing.
export function followUpsWorkItem(issues) {
  const open = issues.map((i) => ({ ...i, items: openFollowUpItems(i.body) }));
  const withItems = open.filter((i) => i.items.length > 0);
  const done = open.filter((i) => i.items.length === 0);
  const specs = withItems.map((i) => /^spec (\S+):/.exec(i.title)?.[1]).filter(Boolean);
  const lines = [
    `# Work item NNN: Follow-ups${specs.length ? ` of spec${specs.length === 1 ? '' : 's'} ${specs.join(', ')}` : ''}`,
    '',
    '## Request',
    '',
    `The points of the follow-up issues ${withItems.map((i) => `#${i.number}`).join(', ')}, as posted on the issues. Each becomes a criterion, or is dropped with its reason posted on its issue before the spec is approved.`,
    '',
  ];
  for (const i of withItems) {
    lines.push(`### #${i.number} ${i.title}`, '', ...i.items.map((item) => `- ${item}`), '');
  }
  lines.push('## For the spec', '', `issues: [${withItems.map((i) => i.number).join(', ')}]`, '');
  if (done.length) lines.push(`Every point is checked on ${done.map((i) => `#${i.number}`).join(', ')}: close ${done.length === 1 ? 'it' : 'them'} instead.`, '');
  return { text: lines.join('\n'), items: withItems.reduce((n, i) => n + i.items.length, 0), issues: withItems.length, done: done.map((i) => i.number) };
}

// Opens an issue on the remote, or adds a comment to the open issue with the same title. Returns its address, or null
// when it could not be done: reporting is never what fails a run. KOBA_ISSUES=0 turns it off.
// `also` adds more labels ({ label, description }); the open issue is still found by `label` and its title.
export function openIssue(dir, { title, body, label, description, also = [] }) {
  if (process.env.KOBA_ISSUES === '0') return null;
  const gh = (args) => spawnSync('gh', args, { cwd: dir, encoding: 'utf8', timeout: 60000 });
  const folder = mkdtempSync(join(tmpdir(), 'koba-issue-'));
  const file = join(folder, 'body.md');
  try {
    writeFileSync(file, body);
    for (const l of [{ label, description }, ...also]) gh(['label', 'create', l.label, '--force', '--color', 'C2571A', '--description', l.description]);
    const listed = gh(['issue', 'list', '--state', 'open', '--label', label, '--json', 'number,title,url']);
    let existing = null;
    try {
      existing = JSON.parse(listed.stdout || '[]').find((issue) => issue.title === title) ?? null;
    } catch {
      existing = null;
    }
    if (existing) {
      if (gh(['issue', 'comment', String(existing.number), '--body-file', file]).status !== 0) return null;
      for (const l of also) gh(['issue', 'edit', String(existing.number), '--add-label', l.label]);
      return existing.url;
    }
    const created = gh(['issue', 'create', '--title', title, '--label', label, ...also.flatMap((l) => ['--label', l.label]), '--body-file', file]);
    return created.status === 0 ? created.stdout.trim() || 'opened' : null;
  } finally {
    // The body is only needed for the call: do not leave it in the temporary folder.
    rmSync(folder, { recursive: true, force: true });
  }
}
