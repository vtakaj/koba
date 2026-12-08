// koba-verify [仕様の ID]
// プロジェクトの .koba/verify.sh を実行し、結果と証拠を残す。合否は終了コードだけで決める。
// あわせて、このブランチで変わったファイルから、マージの前に人の承認が要るかを分類する。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { branchChanges, classifyRisk, fingerprint, kobaVersion, loadConfig, pendingChanges, tryGit, writeJson } from './lib.mjs';

const dir = process.cwd();
const config = loadConfig(dir);
if (!config) {
  console.error('koba-verify: .koba/config.json がありません。プロジェクトの最上位で実行するか、koba-init を先に実行してください。');
  process.exit(64);
}
const script = join(dir, '.koba', 'verify.sh');
if (!existsSync(script)) {
  console.error('koba-verify: .koba/verify.sh がありません。');
  process.exit(64);
}

const specId = process.argv[2] || 'adhoc';
const evidenceDir = join(dir, '.koba', 'evidence', specId);
mkdirSync(evidenceDir, { recursive: true });

const startedAt = new Date();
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
  exit_code: run.status,
  started_at: startedAt.toISOString(),
  duration_ms: Date.now() - startedAt.getTime(),
  koba: kobaVersion(),
  branch: tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
  head: tryGit(dir, ['rev-parse', 'HEAD']),
  changed_files: changed,
  risk,
};
writeJson(join(evidenceDir, 'result.json'), result);

// 指紋は検証の後に取る（検証が書き出すファイルは対象外にしてある）。
const pending = pendingChanges(dir, config);
writeJson(join(dir, '.koba', 'run', 'verified.json'), { ok, fingerprint: fingerprint(dir, pending), at: startedAt.toISOString(), spec: specId });
if (ok) rmSync(join(dir, '.koba', 'run', 'stop-blocks.json'), { force: true });

if (!process.env.KOBA_QUIET) {
  console.log(output.trimEnd().split('\n').slice(-40).join('\n'));
  console.log(`\nkoba-verify: ${ok ? '合格' : '不合格'}（終了コード ${run.status}、koba ${result.koba.rev}）`);
  console.log(`人の承認: ${risk.human_review ? '要る（' + risk.reasons.map((r) => r.path).join(', ') + '）' : '要らない'}`);
  console.log(`証拠: ${join('.koba', 'evidence', specId)}/`);
}
process.exit(ok ? 0 : 1);
