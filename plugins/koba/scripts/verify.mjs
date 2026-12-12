// koba-verify [spec ID]
// Runs the project's .koba/verify.sh and keeps the result and evidence. Pass/fail is decided by the exit code alone.
// It also classifies, from the files changed on this branch, whether human approval is required before the merge.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { branchChanges, classifyRisk, fingerprint, kobaVersion, loadConfig, pendingChanges, tryGit, uncommitted, writeJson } from './lib.mjs';

const dir = process.cwd();
const config = loadConfig(dir);
if (!config) {
  console.error('koba-verify: .koba/config.json not found. Run this at the top of the project, or run koba-init first.');
  process.exit(64);
}
const script = join(dir, '.koba', 'verify.sh');
if (!existsSync(script)) {
  console.error('koba-verify: .koba/verify.sh not found.');
  process.exit(64);
}

const specId = process.argv[2] || 'adhoc';
const evidenceDir = join(dir, '.koba', 'evidence', specId);
mkdirSync(evidenceDir, { recursive: true });

const startedAt = new Date();
// Say that it started, on the screen and in the result file, before the long part. A run that never starts and a
// long E2E look the same otherwise: no output, and the result file of the run before (kotonoha record 2026-12-12-01).
if (!process.env.KOBA_QUIET) console.log(`koba-verify: spec ${specId} started at ${startedAt.toISOString()}`);
writeJson(join(evidenceDir, 'result.json'), { spec: specId, ok: false, stage: 'starting', started_at: startedAt.toISOString(), koba: kobaVersion() });
const run = spawnSync('bash', [script], {
  cwd: dir,
  encoding: 'utf8',
  env: { ...process.env, KOBA_EVIDENCE_DIR: evidenceDir, KOBA_SPEC_ID: specId },
  maxBuffer: 64 * 1024 * 1024,
});
const output = (run.stdout || '') + (run.stderr || '');
const ok = run.status === 0;
writeFileSync(join(evidenceDir, 'verify.log'), output);

const changed = branchChanges(dir, config).filter((p) => !p.startsWith('.koba/evidence/'));
const risk = classifyRisk(changed, config);
const result = {
  spec: specId,
  ok,
  stage: 'finished',
  exit_code: run.status,
  started_at: startedAt.toISOString(),
  duration_ms: Date.now() - startedAt.getTime(),
  koba: kobaVersion(),
  branch: tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
  // What was verified is the working tree: `head` plus `uncommitted`. When `uncommitted` is empty, `head` alone
  // names it. `head` can never be the commit that stores this file (record 2026-12-08-11).
  head: tryGit(dir, ['rev-parse', 'HEAD']),
  uncommitted: uncommitted(dir).filter((p) => !p.startsWith('.koba/evidence/')),
  changed_files: changed,
  risk,
};
writeJson(join(evidenceDir, 'result.json'), result);

// Take the fingerprint after verification (files that verification writes are excluded).
const pending = pendingChanges(dir, config);
writeJson(join(dir, '.koba', 'run', 'verified.json'), { ok, fingerprint: fingerprint(dir, pending), at: startedAt.toISOString(), spec: specId });
if (ok) rmSync(join(dir, '.koba', 'run', 'stop-blocks.json'), { force: true });

if (!process.env.KOBA_QUIET) {
  console.log(output.trimEnd().split('\n').slice(-40).join('\n'));
  console.log(`\nkoba-verify: ${ok ? 'passed' : 'failed'} (exit code ${run.status}, koba ${result.koba.rev})`);
  console.log(`Human approval: ${risk.human_review ? 'required (' + risk.reasons.map((r) => r.path).join(', ') + ')' : 'not required'}`);
  console.log(`Evidence: ${join('.koba', 'evidence', specId)}/`);
}
process.exit(ok ? 0 : 1);
