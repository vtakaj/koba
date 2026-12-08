// Stop の hook。検証していない変更が残ったまま終わろうとしたら止める。
// 終了を認めるのは次のどれか。
// - 検証の対象になる変更がない
// - 今の変更が、合格した検証のときと同じ内容である
// - 止まった理由の記録（.koba/log/）が、最後の変更より後に書かれている
// - 同じセッションで上限の回数まで止めた（無限に止めないための安全弁）
import { existsSync, readdirSync, statSync } from 'node:fs';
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
  const logs = readdirSync(logDir).filter((f) => f.endsWith('.md') && !f.startsWith('_'));
  const newestLog = Math.max(0, ...logs.map((f) => statSync(join(logDir, f)).mtimeMs));
  if (newestLog > newestMtime(dir, files)) process.exit(0);
}

const blocks = readJson(blocksFile, {});
const count = (blocks[session] || 0) + 1;
if (count > config.max_stop_blocks) process.exit(0);
writeJson(blocksFile, { ...blocks, [session]: count });

process.stderr.write(
  [
    `koba: 検証していない変更があります（${files.length} 件。例: ${files.slice(0, 3).join(', ')}）。`,
    '`koba-verify` を実行して合格させてください。',
    '直しても通らないとき、または人の判断が要るときは、/koba:record で止まった理由を記録してから終了してください。',
    `（${count}/${config.max_stop_blocks} 回目）`,
  ].join('\n') + '\n',
);
process.exit(2);
