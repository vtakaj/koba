# koba — 作業の決まり

koba はソフトウェアファクトリの基盤。Claude Code のプラグインとして作り、アプリのリポジトリ（最初は kotonoha）から読み込んで使う。

## 何をここに置くか

- どのアプリにも通じる仕組みだけを置く（1 周の流れ、hook、証拠の形式、記録の書式）
- アプリ固有のもの（仕様、検証の中身、lint の設定、止まった理由の記録）は、アプリのリポジトリに置く

## 設計の原則

- 人に確認を求める仕組みを入れない。hook が返すのは禁止だけ。選択肢は「やってよい」「できない」「記録して止まる」
- 線は、操作の種類ではなく、戻せるかどうかで引く。作業ブランチの中は自由、main に入る時点に関門
- 利用者の個人の設定（グローバルの CLAUDE.md など）を前提にしない。ファクトリとしてどうあるべきかで決める
- 合否と関門の判定は、エージェントの報告ではなく、コマンドの終了コードと記録されたファイルで行う

## 変更の決まり

- 変更の理由は、アプリ側の記録（`.koba/log/`）に基づく。推測で仕組みを足さない
- 変更したら `scripts/check.sh` を通す
- `CHANGELOG.md` に、元になった記録の ID を書く
- 判定を緩める変更と、その判定を受ける側の変更を、同じコミットに入れない
- 直す方法は、hook や lint で止める → 検証の手順を足す → skill の文を直す、の順で選ぶ
- 版は `plugins/koba/.claude-plugin/plugin.json` の `version` と git のタグ（`v0.1.0`）をそろえる

## 構成

| 場所 | 中身 |
|---|---|
| `plugins/koba/skills/` | spec、implement、verify、record、retro |
| `plugins/koba/agents/` | implementer（実装役）、verifier（検証役） |
| `plugins/koba/hooks/hooks.json` | 編集の前の禁止（guard）、終了の前の確認（stop-gate） |
| `plugins/koba/scripts/` | hook とコマンドの本体（Node） |
| `plugins/koba/bin/` | `koba-run`、`koba-verify`、`koba-merge`、`koba-init` |
| `plugins/koba/templates/` | アプリ側に置く雛形 |
| `tests/` | hook とコマンドのテスト |

## 知っている制約

- hook が見ているのは Edit と Write だけ。シェルでの書き換えは止められない
- hook とコマンドは Node で動く
- Claude Code の仕様は公式ドキュメント（https://code.claude.com/docs/en/plugins-reference ほか）で確かめてから書く
