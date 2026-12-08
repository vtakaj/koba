// koba-merge <仕様の ID> [--approve | --reject <理由>]
// マージの関門。条件を機械で確かめ、満たしたものだけを基準のブランチにマージする。
//
// 終了コード  0: マージした（または差し戻しを記録した）
//             1: 条件を満たさない（検証の不合格、検証役の判定なし、など）
//             3: 条件は満たしたが、人の承認を待っている
//            64: 使い方の誤り
//
// --approve と --reject は人が使う。エージェントには許可しない（.claude/settings.json の deny）。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { branchChanges, classifyRisk, git, kobaVersion, loadConfig, matchesAny, pendingChanges, readJson, tryGit, writeJson } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.cwd();
const [specId, flag, ...rest] = process.argv.slice(2);
const config = loadConfig(dir);

function fail(code, message) {
  console.error(`koba-merge: ${message}`);
  process.exit(code);
}

if (!config) fail(64, '.koba/config.json がありません。');
if (!specId || (flag && !['--approve', '--reject'].includes(flag))) {
  fail(64, '使い方: koba-merge <仕様の ID> [--approve | --reject <理由>]');
}

const branch = tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
if (!branch || !branch.startsWith(`koba/${specId}`)) {
  fail(64, `作業ブランチ koba/${specId}-… の上で実行してください（今のブランチ: ${branch}）。`);
}

const evidenceDir = join(dir, '.koba', 'evidence', specId);
const evidenceRel = join('.koba', 'evidence', specId);

function commitEvidence(message) {
  git(dir, ['add', '--', evidenceRel]);
  if (tryGit(dir, ['diff', '--cached', '--quiet', '--', evidenceRel]) === null) {
    git(dir, ['commit', '-q', '-m', message, '--', evidenceRel]);
  }
}

function record(decision) {
  writeJson(join(evidenceDir, 'merge.json'), { spec: specId, branch, at: new Date().toISOString(), koba: kobaVersion(), ...decision });
}

if (flag === '--reject') {
  const reason = rest.join(' ').trim();
  if (!reason) fail(64, '差し戻しの理由を書いてください。');
  record({ decision: 'rejected', by: 'human', reason });
  commitEvidence(`差し戻し: 仕様 ${specId}`);
  console.log(`koba-merge: 仕様 ${specId} を差し戻しました。理由は /koba:record でも記録してください。`);
  process.exit(0);
}

// 1. 未コミットの変更が残っていないこと
const pending = pendingChanges(dir, config);
if (pending.length > 0) fail(1, `コミットされていない変更があります: ${pending.slice(0, 5).join(', ')}`);

// 2. 今の状態で、検証がもう一度通ること（前の結果は信じない）
const verify = spawnSync('node', [join(here, 'verify.mjs'), specId], { cwd: dir, encoding: 'utf8', env: { ...process.env, KOBA_QUIET: '1' } });
const blockers = [];
if (verify.status !== 0) blockers.push('検証が不合格');

// 3. 検証役が通していて、その後に検証の対象になる変更がないこと
const verdict = readJson(join(evidenceDir, 'verdict.json'), null);
if (!verdict) {
  blockers.push('検証役の判定（verdict.json）がない');
} else if (verdict.verdict !== 'pass') {
  blockers.push('検証役が差し戻している');
} else {
  const after = tryGit(dir, ['diff', '--name-only', '-z', verdict.head, 'HEAD']);
  if (after === null) {
    blockers.push('検証役が見たコミットが、このブランチにない');
  } else {
    const changed = after.split('\0').filter(Boolean).filter((p) => !matchesAny(p, config.verify_exempt));
    if (changed.length > 0) blockers.push(`検証役が見た後に変更がある: ${changed.slice(0, 5).join(', ')}`);
  }
}

// 4. 人の承認が要る変更かどうか
const files = branchChanges(dir, config).filter((p) => !p.startsWith('.koba/evidence/'));
const risk = classifyRisk(files, config);
const eligible = blockers.length === 0;
const wouldAuto = eligible && !risk.human_review;

let decision;
if (!eligible) decision = { decision: 'blocked', blockers };
else if (flag === '--approve') decision = { decision: 'merged', by: 'human' };
else if (wouldAuto && config.auto_merge) decision = { decision: 'merged', by: 'auto' };
else decision = { decision: 'waiting', waiting_for: risk.human_review ? '元に戻しにくい変更の承認' : '自動マージが切られている' };

// would_auto は「自動マージを入れていたら通っていたか」。入れる時期を決める材料にする。
record({ ...decision, eligible, would_auto: wouldAuto, risk });
commitEvidence(`証拠: 仕様 ${specId}`);

if (decision.decision === 'blocked') {
  console.error(`koba-merge: マージできません。\n- ${blockers.join('\n- ')}`);
  process.exit(1);
}
if (decision.decision === 'waiting') {
  console.log(`koba-merge: 条件は満たしました。人の承認を待ちます（${decision.waiting_for}）。`);
  for (const r of risk.reasons) console.log(`- ${r.path}（${r.rule}）`);
  console.log(`証拠: ${evidenceRel}/report.md\n承認: koba-merge ${specId} --approve\n差し戻し: koba-merge ${specId} --reject <理由>`);
  process.exit(3);
}

// 基準のブランチをチェックアウトしている場所でマージする（worktree で作業しているときは元のフォルダ）。
function baseCheckout() {
  const list = git(dir, ['worktree', 'list', '--porcelain']).split('\n\n');
  for (const entry of list) {
    const path = /^worktree (.+)$/m.exec(entry)?.[1];
    if (path && new RegExp(`^branch refs/heads/${config.base_branch}$`, 'm').test(entry)) return path;
  }
  return null;
}

let target = baseCheckout();
if (!target) {
  git(dir, ['switch', '-q', config.base_branch]);
  target = dir;
}
if (!existsSync(target) || pendingChanges(target, config).length > 0) {
  fail(1, `${config.base_branch} のフォルダ（${target}）にコミットされていない変更があるので、マージできません。`);
}
const merged = spawnSync('git', ['merge', '--no-ff', '-q', '-m', `仕様 ${specId} をマージ（${decision.by === 'auto' ? '自動' : '人の承認'}）`, branch], { cwd: target, encoding: 'utf8' });
if (merged.status !== 0) fail(1, `マージに失敗しました。\n${merged.stdout}${merged.stderr}`);
console.log(`koba-merge: 仕様 ${specId} を ${config.base_branch} にマージしました（${decision.by === 'auto' ? '自動' : '人の承認'}）。`);
