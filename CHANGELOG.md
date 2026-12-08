# 変更の記録

各項目に、元になった記録（アプリ側の `.koba/log/` の ID）を書く。

## v0.2.0（2026-12-08）

人がその場にいない前提に作り直した（kotonoha の記録 2026-12-08-01、2026-12-08-02）。

- 編集前の hook から「人に確認する」をなくした。返すのは禁止だけ
- 元に戻しにくい変更は、編集の時点では止めない。`koba-verify` が「人の承認が要るか」を分類し、マージの関門で待つ
- マージの関門 `koba-merge` を追加。検証のやり直し、検証役の判定、判定の後の変更の有無、リスクの分類を確かめる。自動マージは最初は切ってあり、「入れていたら通っていたか」を証拠に残す
- 1 件を worktree の中で流す `koba-run` を追加。確認が要る操作は、待たずに拒否される
- 雛形に `.claude/settings.json` を追加。サンドボックスを有効にして外に出る抜け道を閉じ、その中ではシェルを広く許可する。`git merge`、main への push、強制 push、`koba-merge --approve` は禁止
- 合否を決めるファイル（検証の設定、`.claude/settings.json`）は、どの役も変えられない

## v0.1.0（2026-12-08）

最初の版（コミットされていない）。

- skill：spec、implement、verify、record、retro
- 役：implementer（実装役）、verifier（検証役）
- hook：guard、stop-gate
- コマンド：`koba-verify`、`koba-init`
