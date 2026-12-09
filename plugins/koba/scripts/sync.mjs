// koba-sync
// Brings the local side up to date after something happened on the remote, typically a human pressing Merge on a
// pull request: fast-forwards the local base branch, and removes the worktrees and local koba/ branches whose work
// is already in the base branch. koba-run does the same before it starts; this is for when no run follows
// (record 2026-12-08-10).
// It ends by naming the records that still wait for a retro: a merge is the moment a human is here anyway, and
// nothing else starts a retro.
//
// Exit codes  0: up to date   1: the local state cannot follow the remote   64: usage error
import { loadConfig, openRecords, openRecordsNotice, syncWithRemote, tryGit } from './lib.mjs';

function fail(message, code = 64) {
  console.error(`koba-sync: ${message}`);
  process.exit(code);
}

const here = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
if (!here) fail('run this inside a git repository.');
// Inside a work worktree, act on the main checkout: a worktree cannot remove itself.
const common = tryGit(here, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
const top = common && common.endsWith('/.git') ? common.slice(0, -'/.git'.length) : here;
const config = loadConfig(top);
if (!config) fail('.koba/config.json not found.');
if (tryGit(top, ['remote', 'get-url', 'origin']) === null) fail('there is no remote "origin": nothing to follow.');

try {
  const before = tryGit(top, ['rev-parse', config.base_branch]);
  const { removed } = syncWithRemote(top, config, (line) => console.log(`koba-sync: ${line}`));
  const after = tryGit(top, ['rev-parse', config.base_branch]);
  if (tryGit(top, ['rev-parse', '--abbrev-ref', 'HEAD']) !== config.base_branch) {
    console.log(`koba-sync: ${top} is not on ${config.base_branch}, so ${config.base_branch} was not moved.`);
  } else if (before !== after) {
    console.log(`koba-sync: ${config.base_branch} moved ${before.slice(0, 7)}..${after.slice(0, 7)}.`);
  }
  console.log(`koba-sync: up to date (${removed.length} finished branch${removed.length === 1 ? '' : 'es'} removed).`);
  // Read from the base branch as the remote has it, so that the answer does not depend on what is checked out.
  const remoteBase = `origin/${config.base_branch}`;
  const ref = tryGit(top, ['rev-parse', '--verify', '--quiet', remoteBase]) !== null ? remoteBase : config.base_branch;
  const notice = openRecordsNotice(openRecords(top, ref));
  if (notice) console.log(`koba-sync: ${notice}`);
} catch (e) {
  fail(e.message, 1);
}
