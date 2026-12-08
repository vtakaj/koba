<!-- koba -->
## koba（ソフトウェアファクトリ）での進め方

このリポジトリは koba の上で開発する。人はその場にいない前提で進める。

- 作業の順：仕様（`/koba:spec`）→ 人の承認 → `koba-run NNN`（worktree の中で実装、検証、証拠、マージの関門まで）
- 人に確認を求めない。選択肢は「やってよい」「できない」「記録して止まる」の 3 つ
- 作業ブランチ（`koba/*`）の中では、編集、依存関係の追加、コミット、push、PR の作成を自由に行ってよい
- main に入れるのは `koba-merge` だけ。`git merge`、main への push、強制 push はしない
- 合否は `koba-verify` の終了コードで決める。検証の中身（`.koba/verify.sh`）、`.koba/config.json`、`.claude/settings.json`、承認済みの仕様は変えられない
- 進められないとき、人が直したとき、検証をすり抜けたときは、`/koba:record` で `.koba/log/` に記録する
- 1 度に流す作業項目は 1 件
