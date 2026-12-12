// Code shared by the koba hooks and commands.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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

// The records in .koba/log/ that are still `status: open`: what a retro has not yet turned into a change to koba or
// rejected. Read from a git ref when one is given (the base branch, whatever is checked out), else from the files.
// Nothing starts a retro by itself, so the commands a human runs anyway report these (record 2026-12-09-04's retro).
export function openRecords(dir, ref = null) {
  const logDir = join('.koba', 'log');
  const names = ref
    ? (tryGit(dir, ['ls-tree', '--name-only', `${ref}:${logDir}`]) ?? '').split('\n')
    : existsSync(join(dir, logDir)) ? readdirSync(join(dir, logDir)) : [];
  const records = [];
  for (const name of names.filter((n) => n.endsWith('.md') && !n.startsWith('_')).sort()) {
    const text = ref ? tryGit(dir, ['show', `${ref}:${logDir}/${name}`]) : readFileSync(join(dir, logDir, name), 'utf8');
    const head = /^---\n([\s\S]*?)\n---/.exec(text ?? '')?.[1] ?? '';
    if (!/^status:\s*open\b/m.test(head)) continue;
    const field = (key) => new RegExp(`^${key}:\\s*(\\S+)`, 'm').exec(head)?.[1] ?? '';
    records.push({ id: field('id') || name.replace(/\.md$/, ''), kind: field('kind'), spec: field('spec') });
  }
  return records;
}

// One line for the human: how many records wait for a retro, and what to run. Empty when there are none.
export function openRecordsNotice(records) {
  if (records.length === 0) return '';
  const ids = records.map((r) => r.id).join(', ');
  return `${records.length} open record${records.length === 1 ? '' : 's'} in .koba/log (${ids}). Run /koba:retro to turn ${records.length === 1 ? 'it' : 'them'} into proposed changes to koba.`;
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
