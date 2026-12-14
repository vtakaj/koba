// Stop hook. Blocks an attempt to finish while unverified changes remain.
// Finishing is allowed in any of these cases.
// - There are no changes subject to verification
// - The current changes have the same content as when verification passed
// - A record of why work stopped (.koba/log/) was written after the last change. A `kind: note` record does not
//   count: it says the work went on, so it is no reason to finish without verification
//   The record is found by the time it was written, not through git: .koba/log/ is ignored by git (ADR 0002)
// - The same session has been blocked the maximum number of times (a safety valve against blocking forever)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fingerprint, loadConfig, newestMtime, pendingChanges, projectDir, readJson, readStdinJson, writeJson } from './lib.mjs';

const input = readStdinJson();
const dir = projectDir(input);
const config = loadConfig(dir);
if (!config) process.exit(0);

const runDir = join(dir, '.koba', 'run');
const blocksFile = join(runDir, 'stop-blocks.json');
const session = input.session_id || 'unknown';

const files = pendingChanges(dir, config);
if (files.length === 0) process.exit(0);

const verified = readJson(join(runDir, 'verified.json'), null);
if (verified?.ok && verified.fingerprint === fingerprint(dir, files)) process.exit(0);

const logDir = join(dir, '.koba', 'log');
if (existsSync(logDir)) {
  const isNote = (f) => /^kind:\s*note\b/m.test(readFileSync(join(logDir, f), 'utf8').slice(0, 600));
  const logs = readdirSync(logDir).filter((f) => f.endsWith('.md') && !f.startsWith('_') && !isNote(f));
  const newestLog = Math.max(0, ...logs.map((f) => statSync(join(logDir, f)).mtimeMs));
  if (newestLog > newestMtime(dir, files)) process.exit(0);
}

const blocks = readJson(blocksFile, {});
const count = (blocks[session] || 0) + 1;
if (count > config.max_stop_blocks) process.exit(0);
writeJson(blocksFile, { ...blocks, [session]: count });

process.stderr.write(
  [
    `koba: there are unverified changes (${files.length} file(s), e.g. ${files.slice(0, 3).join(', ')}).`,
    'Run `koba-verify` and make it pass.',
    'If it still does not pass after fixes, or a human decision is needed, record why you stopped with /koba:record and then finish.',
    `(block ${count} of ${config.max_stop_blocks})`,
  ].join('\n') + '\n',
);
process.exit(2);
