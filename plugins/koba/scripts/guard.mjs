// PreToolUse（Edit / Write）の hook。返すのは「禁止」だけで、人への確認は返さない。
// ファクトリでは人がその場にいないので、選択肢は「やってよい」と「できない」の 2 つにする。
// 1. 承認済みの仕様は書き換えさせない
// 2. 合否を決めるファイルは書き換えさせない
// 3. 実装役には仕様を書き換えさせない
// 元に戻しにくい変更（依存関係など）はここでは止めない。ブランチの中では自由に変えてよく、
// マージの関門（koba-merge）で人の承認を待つ。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { globToRegExp, loadConfig, matchesAny, projectDir, readStdinJson, toRelative } from './lib.mjs';

function deny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }),
  );
  process.exit(0);
}

function isApprovedSpec(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  return !!m && /^status:\s*(approved|done)\b/m.test(m[1]);
}

const input = readStdinJson();
const dir = projectDir(input);
const config = loadConfig(dir);
const filePath = input.tool_input?.file_path || input.tool_input?.notebook_path;
if (!config || !filePath) process.exit(0);

const rel = toRelative(dir, filePath);
if (!rel) process.exit(0);

if (globToRegExp(config.spec_glob).test(rel)) {
  const full = join(dir, rel);
  if (existsSync(full) && isApprovedSpec(readFileSync(full, 'utf8'))) {
    deny(`koba: ${rel} は承認済みの仕様です。変更が必要なら、/koba:record で理由を記録して止まってください。`);
  }
}

// 人が保守のために変えるときは、KOBA_MAINTENANCE=1 を付けて Claude Code を起動する。
if (matchesAny(rel, config.protected_paths) && process.env.KOBA_MAINTENANCE !== '1') {
  deny(`koba: ${rel} は合否を決めるファイルなので変更できません。必要なら、/koba:record で理由を記録して止まってください。`);
}

const agent = String(input.agent_type || '');
if (agent.endsWith('implementer') && matchesAny(rel, config.implementer_denied_paths)) {
  deny(`koba: 実装役は ${rel} を変更できません。仕様が足りないなら、何が足りないかを報告して止まってください。`);
}

process.exit(0);
