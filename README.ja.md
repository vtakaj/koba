[English](README.md) | 日本語

# koba

ソフトウェアファクトリの基盤。AI が実装と検証を回し、人はループの外から監督する。

## 考え方

- **人に確認を求めない。** 人はその場にいない。選択肢は「やってよい」「できない」「記録して止まる」の 3 つ
- **線は、戻せるかどうかで引く。** 作業ブランチの中はすべて戻せるので、自由にさせる。戻せなくなるのは main に入る時点なので、そこに関門を置く
- **監督は、確認ではなく記録と関門で行う。** 事前に仕様を承認し、関門の条件は機械が確かめ、すべての作業に証拠が残る
- **囲った場所で、広く許可する。** 作業項目ごとの worktree とサンドボックスの中で動かす

## 1 周の流れ

| 段 | 担うもの | 残るもの | 人がすること |
|---|---|---|---|
| 仕様と受け入れ基準 | `/koba:spec` | `specs/NNN-*.md` | 承認する（まとめてでよい） |
| 実行 | `koba-run NNN` | 事前点検のあと、worktree とブランチ `koba/NNN-*`。エージェントの終了後に、マージの関門、作業ブランチの push、PR の作成 | なし |
| 実装 | 実装役 | テスト、コード | なし |
| 機械の検証 | `koba-verify` → `.koba/verify.sh` | `verify.log`、`result.json`（リスクの分類を含む） | なし |
| 照合と証拠 | 検証役 | `report.md`、`verdict.json` | なし |
| マージの関門 | `koba-merge` | `merge.json`。マージしたら、仕様を `done` にし、main を push し、worktree と作業ブランチを片付ける | 待ちになったものだけ、証拠を見て承認か差し戻し |
| 記録 | `/koba:record` | `.koba/log/*.md` | 手を入れたら 1 件書く |
| 基盤の改善 | `/koba:retro` | koba への変更案 | 承認する |

### 事前点検

`koba-run` は、Claude Code を起動する前に、マージの関門まで進める状態かを確かめる。進めなければ終了コード 2 で止まる。

- git がコミットの名義を決められる
- `.koba/verify.sh` があり、`claude` コマンドが PATH にある
- リモート `origin` があれば、届く（`KOBA_OFFLINE=1` で、この確認と push を省く）
- 手を付けていない作業ブランチで、`.koba/verify.sh` がすでに合格する

`koba-run NNN --dry-run` は、事前点検と準備だけを行う。

マージの関門、push、PR の作成は、エージェントではなく `koba-run` 自身が実行する。ブラウザ、キーチェーン、SSH の鍵が要り、エージェントのサンドボックスにはそれがないため。信頼の確認をしていないフォルダでは、Claude Code はリポジトリの `.claude/settings.json` の `permissions.allow` を無視する。そのため、エージェントに必要な許可（`koba-verify`）は `koba-run` がコマンドラインで渡す。

## マージの関門

`koba-merge NNN` は次を確かめる。

1. コミットされていない変更がない
2. 今の状態で、検証がもう一度通る
3. 検証役が通していて、その後に検証の対象になる変更がない
4. 元に戻しにくい変更（`.koba/config.json` の `human_review_paths`）を含まない

1〜3 を満たさなければマージしない。4 に当たるもの、または自動マージが切られているときは、人の承認を待つ。

```bash
koba-merge 001 --approve
```

```bash
koba-merge 001 --reject "理由"
```

自動マージ（`auto_merge`）は最初は切ってある。`merge.json` の `would_auto` に「入れていたら通っていたか」が残るので、人が差し戻した件数と比べて、入れる時期を決める。

## 仕組みで守っていること

| 守るもの | 方法 |
|---|---|
| 承認済みの仕様、検証の設定、権限の設定 | 編集前の hook が禁止する |
| 未検証のままの終了 | 終了前の hook が止める（3 回まで） |
| main | `git merge`、main への push、強制 push を権限のルールで禁止し、`koba-merge` だけを通す |
| 作業フォルダの外 | サンドボックス。外に出る抜け道（サンドボックスなしの再実行）は閉じてある |

## 知っている弱点

- コマンドの文字列に対する禁止ルールは、書き方を変えるとすり抜ける。main を確実に守るには、リモートのブランチ保護が要る
- 編集前の hook が見ているのは Edit と Write だけ。シェルでの書き換えは止められない
- `verdict.json` は、検証役の返事を親のエージェントが書き写す。書き換えを防ぐ仕組みはまだない
- hook とコマンドは Node で動く

## アプリのリポジトリで使う

初回だけ、アプリのリポジトリの最上位で雛形を置く。

```bash
~/projects/koba/plugins/koba/bin/koba-init
```

そのあと、`.koba/verify.sh` に検証を、`.koba/setup.sh` に worktree の準備を書き、`.koba/config.json` の `human_review_paths` を見直す。

仕様を書くとき：

```bash
claude --plugin-dir ~/projects/koba/plugins/koba
```

承認した仕様を流すとき：

```bash
~/projects/koba/plugins/koba/bin/koba-run 001
```

検証の設定など、保護されたファイルを人が直すとき：

```bash
KOBA_MAINTENANCE=1 claude --plugin-dir ~/projects/koba/plugins/koba
```

## koba を変えたとき

```bash
scripts/check.sh
```
