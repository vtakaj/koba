[English](README.md) | 日本語

# koba

ソフトウェアファクトリの基盤。AI が実装と検証を回し、人はループの外から監督する。

## 考え方

- **人に確認を求めない。** 人はその場にいない。選択肢は「やってよい」「できない」「記録して止まる」の 3 つ
- **線は、戻せるかどうかで引く。** 作業ブランチの中はすべて戻せるので、自由にさせる。戻せなくなるのは main に入る時点なので、そこに関門を置く
- **監督は、確認ではなく記録と関門で行う。** 事前に仕様を承認し、関門の条件は機械が確かめ、すべての作業に証拠が残る
- **囲った場所で、広く許可する。** 作業項目ごとの worktree とサンドボックスの中で動かす

## 人とファクトリの関係

人はループの外にいる。1 回の実行に関わるのは、仕様とマージの 2 か所だけ。ファクトリの改善は、記録をもとに行う。作業の様子は、ターミナルではなくリモートで追う。所有者の判断が要るものは、PR か issue として届く（[ADR 0001](docs/adr/0001-the-owner-follows-the-work-on-the-remote.md)）。

```mermaid
flowchart LR
  human(["人<br/>ループの外"])
  koba["koba<br/>skill、役、hook、コマンド"]
  subgraph app["アプリのリポジトリ"]
    run["ファクトリの実行<br/>実装、検証、証拠、関門"]
    main[("main")]
  end
  log["記録<br/>ラベル koba-record の issue"]
  human -- "仕様を承認" --> run
  run -- "証拠と PR" --> human
  human -- "PR をマージ" --> main
  run -. "自動マージ<br/>低リスクで、入のとき" .-> main
  run -- "止まった、人が直した、<br/>すり抜けた" --> log
  log -- "/koba:retro<br/>変更案" --> human
  human -- "変更を承認" --> koba
  koba -- "プラグイン" --> run
  classDef person fill:#fde8d8,stroke:#c2571a,color:#4a1f05
  class human person
```

## 1 周の流れ

オレンジが人のすること。それ以外は、人なしで進む。

```mermaid
flowchart TD
  draft["仕様の下書き<br/>/koba:spec"] --> approve["仕様を承認"]
  approve --> pre
  subgraph factory["ファクトリ：koba-run（worktree とサンドボックスの中）"]
    pre["事前点検<br/>関門まで進めるか"] --> impl["実装役<br/>テストを先に、次にコード"]
    impl --> ver["koba-verify<br/>lint、テスト、E2E"]
    ver -- "不合格<br/>直すのは 3 回まで" --> impl
    ver -- "合格" --> chk["検証役<br/>基準と証拠を照合"]
    chk -- "差し戻し" --> impl
    chk -- "合格" --> gate{"マージの関門<br/>koba-merge、次に必須のチェック"}
  end
  pre -. "実行できない" .-> halt["始める前に止まる<br/>終了コード 2"]
  impl -. "進められない" .-> stop["記録して止まる<br/>/koba:record"]
  gate -- "低リスクで<br/>自動マージが入" --> main[("リモートの main<br/>仕様は done")]
  gate -- "それ以外" --> pr["PR<br/>証拠、チェックは verify と gate"]
  pr --> dec["PR をマージ、<br/>または差し戻し"]
  dec -- "承認" --> main
  dec -- "差し戻し" --> stop
  classDef person fill:#fde8d8,stroke:#c2571a,color:#4a1f05
  class approve,dec person
```

| 段 | 担うもの | 残るもの | 人がすること |
|---|---|---|---|
| 仕様と受け入れ基準 | `/koba:spec` | `specs/NNN-*.md` | 承認する（まとめてでよい） |
| 実行 | `koba-run NNN` | 事前点検のあと、worktree とブランチ `koba/NNN-*`。エージェントの終了後に、マージの関門、作業ブランチの push、PR の作成 | なし |
| 実装 | 実装役 | テスト、コード | なし |
| 機械の検証 | `koba-verify` → `.koba/verify.sh` | `verify.log`、`result.json`（リスクの分類を含む） | なし |
| 照合と証拠 | 検証役 | `report.md`、`verdict.json` | なし |
| マージの関門 | `koba-merge` | `merge.json` と PR。必須のチェック `koba / verify` と `koba / gate` が通ると、リモートがマージする | 待ちになったものだけ、PR を見てマージか差し戻し |
| 記録 | `/koba:record` | ラベル `koba-record` の issue（実行中は `.koba/log/` のファイル。git は無視し、実行の終わりに `koba-run` が issue にする） | 手を入れたら 1 件書く |
| 基盤の改善 | `/koba:retro` | koba への変更案 | 承認する |

### 事前点検

`koba-run` は、Claude Code を起動する前に、マージの関門まで進める状態かを確かめる。進めなければ終了コード 2 で止まる。

- git がコミットの名義を決められる
- `.koba/verify.sh` があり、`claude` コマンドが PATH にある
- リモート `origin` があれば、届く（`KOBA_OFFLINE=1` で、この確認と push を省く）
- 手を付けていない作業ブランチで、`.koba/verify.sh` がすでに合格する

`koba-run NNN --dry-run` は、事前点検と準備だけを行う。

**複数の仕様を続けて流す。** `koba-run 007 008 009` は、仕様を順に1つずつ流す。始める前に、すべての仕様がベースブランチで承認済みでなければならない。1つでも未承認なら何も始めない。1つ流すたびに、その仕様のPRがリモートでマージされるまで待つので、次の仕様は前の成果の上に作られる。マージは今までどおり人の承認である（`auto_merge` をオンにしたプロジェクトでは、リモートの自動マージ）。この機能自体は何もマージしない。実行がPRまで届かなかったとき、PRが閉じられたとき、12時間（`KOBA_QUEUE_WAIT_MS`）待ってもマージされないときは止まり、流さなかった仕様を表示する。マージの確認は1分ごと（`KOBA_QUEUE_POLL_MS`）。2つの仕様を同時に流すことはない。

作業ブランチがすでにあり、そのあとベースブランチが進んだとき（実行が止まったあとに、仕様やそれが使うファイルを直した場合）、`koba-run` は始める前にベースブランチを作業ブランチに取り込む。エージェントが直したものを読み、合流の関門と同じ仕様を読むようにするためである。作業ツリーに未コミットの変更（止まった実行が残したもの）があるとき、または取り込みが衝突するときは、事前点検で止まる。また、エージェントを始める前に、前の実行のまとめ（`run.json`、`run.md`）をブランチから消す。新しい実行が自分のまとめを書く。

マージの関門、push、PR の作成は、エージェントではなく `koba-run` 自身が実行する。ブラウザ、キーチェーン、SSH の鍵が要り、エージェントのサンドボックスにはそれがないため。信頼の確認をしていないフォルダでは、Claude Code はリポジトリの `.claude/settings.json` の `permissions.allow` を無視する。そのため、エージェントに必要な許可（`koba-verify`）は `koba-run` がコマンドラインで渡す。

1 回の実行は、人がいない状態で数十分かかる。macOS では、実行中のアイドルスリープを `koba-run` が防ぐ（`caffeinate`。`KOBA_KEEP_AWAKE=0` で止められる）。ふたを閉じた場合のスリープは防げず、実行はエラーを出さずに止まり、起きるまで進まない。ふたを開け、電源につないでおく。キューがマージを待っている間は、スリープを防がない。

`koba-verify` は、始まったときに 1 行を出力し、`result.json` を `stage: "starting"` で書く。終わると `stage: "finished"` で結果を書く。始まらなかった実行と、長くかかっている実行を見分けられる。

PR の本文には、人がマージを決めるために読むものだけを載せる。何が変わるか（仕様の Purpose の最初の段落と、仕様へのリンク）、人が確かめる点（証拠ページから。先頭は仕様の `human_check`）、仕様がオーナーに残した判断（1件1行）、元に戻しにくいもの（仕様の `irreversible` と、承認が要るパス）、スクリーンショット、そして「Verification」の節である。この節には、検証の結果、マージの方法、費用、ターン数、時間、権限拒否の件数とそのコマンド、後回しにした指摘の件数を載せる。受け入れ基準ごとの照合、触ったファイル、検証役の指摘は証拠ページ（`report.md`）に残し、本文からは push したコミットを指すリンクで参照する。ほかの証拠ファイルも同じようにリンクする。スクリーンショットは幅 240 で横に並べ、コミットを指す URL で表示する。リポジトリの中のファイルの大きさは変えない。

**所有者に届くものと、その場所。**

| 起きたこと | 現れる場所 |
|---|---|
| 仕様が承認を待っている | `status: approved` にする PR |
| 実行が終わった | 判断する点と実行の数字を載せ、証拠ページにリンクした PR |
| 実行が PR の前で止まった（事前点検を含む） | ラベル `koba-stopped` の issue。理由、実行が書いた停止の記録、続け方を載せる。停止の記録を載せたときは `koba-record` のラベルも付ける。1 回の停止は 1 件の issue になる。同じ仕様がもう一度止まったら、開いている issue にコメントを足す |
| 実行や運用者が記録を書いた | ラベル `koba-record` の issue。本文は記録そのもの。振り返りで、取り入れた koba の版か、取り入れない理由をコメントして閉じる |
| 検証役が、マージを止めない点を挙げた | ラベル `koba-follow-up` の issue を仕様ごとに 1 件。PR と同時に作る |
| ファクトリが自分で PR をマージした | PR のラベル `merged-by-koba` |

`KOBA_ISSUES=0` で issue を止められる。このとき記録はメインのチェックアウトの `.koba/log/` にファイルのまま残る。issue を開けなかった記録も同じ。複数の仕様を続けて流すとき（`koba-run 007 008`）は、仕様ごとの実行が報告する。マシンが眠っている間と、リモートに届かないときは、何も報告できない。

**フォローアップをまとめる。** `koba-follow-ups` は、開いている `koba-follow-up` の issue からチェックの付いていない点を issue ごとに集め、仕様に書く `issues: [...]` の行と合わせて、作業項目の下書きとして出力する。`work-items/` のファイルに書き出し、やらない点は落として（理由はその issue に書く）、`/koba:spec` で仕様にする。仕様の PR をマージすると、issue は閉じる（仕様の `issues` から `Closes #N` が付く）。このコマンドは読むだけで、ファイルも issue も変えない。

## マージの関門

関門は 2 段ある。

**ローカル：`koba-merge NNN`**（エージェントの終了後に `koba-run` が実行する）は次を確かめる。

1. コミットされていない変更がない
2. いまの状態で、検証がもう一度合格する
3. 検証役が通していて、その後に検証の対象になる変更がない
4. ブランチの変更に、ローカルのホームのパスが入っていない（ユーザー名を含み、リモートは公開かもしれない）
5. ブランチが記録をコミットしていない（`.koba/log/` の下にファイルを足したり変えたりしていない）。記録は issue に置く
6. 元に戻しにくい変更を含まない（`.koba/config.json` の `human_review_paths`）
7. 仕様が、人の目で見る点を残していない（仕様の front matter の `human_check` が空のリスト。ベースブランチから読む）

1〜5 を満たさなければ、そこで止まる。満たせば、マージ済みの仕様の大きな証拠を木から消し（下の「証拠の大きさ」）、作業ブランチの上で仕様を `done` にし、ブランチを push し、判断する点を本文に載せ、証拠のページにリンクした PR を作る。6 か 7 に当たるか、自動マージが切ってあれば、PR は人を待つ。そうでなければ、チェックが通りしだい自動でマージするようリモートに頼み、PR にラベル `merged-by-koba` を付ける。

`human_check` は、テストでは判断できないもの（画面の見た目、文言）が変更に含まれることを、ファクトリが知るための欄である。仕様を書く側がその点を並べ、所有者は仕様と一緒にその一覧を承認する。空のリストは「機械の確認で足りる」という意味で、欄のない仕様は人を待つ。

仕様の front matter の `issues` には、その仕様で解決する issue の番号を並べる（`issues: [45]`）。プルリクエストの本文の末尾に、番号ごとに `Closes #45` が入る（ベースブランチの仕様から読む）。マージすると、その issue が閉じる。

**リモート：main の必須チェック。** チェックが通った PR を通る以外に、main に入る道はない。

- `koba / verify`：まっさらな実行環境で `.koba/verify.sh` を実行する
- `koba / gate`：`koba/*` のブランチについて、仕様が main で承認されていること（ブランチの上だけでなく）、検証役が通していて、ブランチ自身の変更がそのときと同じであること（main を取り込んで入った変更は数えない。[ADR 0003](docs/adr/0003-merging-the-base-after-the-check.md)）、合否を決めるファイルをブランチが変えていないこと、記録をコミットしていないことを確かめる。規則は main から読む

PR ごとに止めるには遅すぎる、または不安定すぎる検査（macOS の実行環境で動かす iOS シミュレータなど）は、マージの後に回せる。アプリのワークフローで `after-merge-runs-on` を指定すると、main への push のたびに、`koba / after-merge` がその実行環境で `.koba/verify.sh` をもう一度実行する（`KOBA_STAGE=after-merge` がつく）。これは必須チェックではない。main が壊れたことを知らせるもので、壊れるのを防ぐものではない。

人は、GitHub で PR をマージすることで承認する。コマンドラインからは次のとおり。

```bash
koba-merge 001 --approve
```

```bash
koba-merge 001 --reject "理由"
```

`--approve` は PR をマージして、ローカルを片付ける。`--reject` は PR を閉じて、ブランチの上で仕様を承認済みに戻す。GitHub で PR をマージしたあとは、`koba-sync` でローカルを追随させる。ローカルの main を進め、マージ済みの worktree とローカルの `koba/*` ブランチを消す。次の `koba-run` も、始める前に同じことを行う。`koba-sync` と `koba-run` は、最後に、まだ振り返っていない記録（開いている `koba-record` の issue と、まだ issue にしていない記録のファイル）の件数を表示する。振り返りを自動で始める仕組みはないので、この表示が `/koba:retro` を回す合図になる。

```bash
koba-sync
```

リモートがないとき（または `KOBA_OFFLINE=1`）は、`koba-merge` が唯一の関門で、ローカルでマージする。

main への変更は、人のものも含めて、すべて PR を通る。仕様の承認は、`status: approved` にする PR をマージすること。

仕様は、承認に出す前に検証役が読む。調べるのは、プロジェクトのテストの決まりに反する受け入れ基準、機械で合否を決められない基準、どの基準にも入っていない決定。`/koba:spec` は手順の1つとしてこれを行う。`koba-spec-check` は同じ点検をどのシェルからでも行う。プラグインを読み込んでいないセッションで書いた仕様や、PR で承認を待っている仕様に使う。検証役の一覧を表示するだけで、合否は決めない。

```bash
koba-spec-check 015
```

自動マージ（`auto_merge`）は最初は切ってある。`merge.json` の `would_auto` に「入れていたら通っていたか」が残るので、人が差し戻した件数と比べて、入れる時期を決める。入れるには `.koba/config.json` を変える。この変更は人だけが行う。

**証拠の大きさ**（[設計 0002](docs/design/0002-evidence-size.md)）。仕様の証拠は git に残す。リモートの関門がブランチから読むためである。仕様がベースブランチで `done` になったら、木に残すのは判断に使うファイルだけにする。`report.md`、`verdict.json`、`result.json`、`merge.json`、`run.json`、`run.md` である。それ以外（スクリーンショット、テストの出力）は、次の作業ブランチで `koba-merge` が専用のコミット（`Prune the evidence of merged specs`）で消す。`.koba/config.json` で `prune_evidence: false` にすると消さない。履歴にはファイルが残るので、古い PR のスクリーンショットは見え続ける。その代わり、clone の大きさは減らない。すでに溜まった証拠は、専用のブランチで `koba-prune` を実行し、PR を作って消す（`--dry-run` で対象のファイルを表示する）。

```bash
git switch -c chore/prune-evidence origin/main
koba-prune
```

## 仕組みで守っていること

| 守るもの | 方法 |
|---|---|
| 承認済みの仕様、検証の設定、権限の設定 | 編集前の hook が禁止する |
| `koba-verify` を誤ってサンドボックスの中で動かすこと | コマンド実行前の hook が、`koba-verify` を他のコマンド、パイプ、リダイレクトとつなげた Bash の呼び出しを止める |
| 実装役がシェルでファイルを書くこと | コマンド実行前の hook が、実装役のセッションで、スクリプトの処理系に渡すヒアドキュメントと、ファイルに書き出すヒアドキュメントを止める |
| 公開リポジトリに出るユーザー名 | `koba-run` が、実行の証拠と自分が作る issue の中のホームのパスを置き換える。`koba-merge` は、変更にホームのパスが入ったブランチを通さない |
| koba の記録によるアプリの履歴の変化 | `.koba/log/` は git が無視する。`koba-merge` と `koba / gate` は、記録をコミットした作業ブランチを通さない |
| 未検証のままの終了 | 終了前の hook が止める（3 回まで） |
| main | リモートでは、ルールセットが PR とチェック `koba / verify`・`koba / gate` を必須にし、強制 push と削除を禁止する。ローカルでは、`git merge`、main への push、強制 push を権限のルールで禁止する |
| 作業フォルダの外 | サンドボックス。外に出る抜け道（サンドボックスなしの再実行）は閉じてある |

## 知っている弱点

- コマンドの文字列に対する禁止ルールは、書き方を変えるとすり抜ける。main を守っているのはリモートのルールセット。ルールセットが使えないプラン（GitHub Free の非公開リポジトリ）では、main はローカルでしか守られない
- 人は、自分の PR を自分でマージすることで承認する。PR の作成者と承認者が同じアカウントの間は、レビューの必須化は使えない
- 編集前の hook が見ているのは Edit と Write だけ。シェルでの書き換えは止められない
- `verdict.json` は、検証役の返事を親のエージェントが書き写す。書き換えを防ぐ仕組みはまだない
- hook とコマンドは Node で動く

## アプリのリポジトリで使う

初回だけ、アプリのリポジトリの最上位で雛形を置く。

```bash
~/projects/koba/plugins/koba/bin/koba-init
```

`koba-init` はアプリの `CLAUDE.md` に何も書かない。koba の作業ルールは、プラグインの `SessionStart` フックからセッションに届き、実装者と検証者には各定義に書いてある（[ADR 0002](docs/adr/0002-koba-things-stay-out-of-the-app-history.md)）。`.gitignore` には `.koba/run/` と `.koba/log/` を足す。前の版で導入したアプリでもう一度実行すると、以前 `CLAUDE.md` に書いた `<!-- koba -->` の節を取り除く。

そのあと、検証を `.koba/verify.sh` に、worktree の準備を `.koba/setup.sh` に、CI の準備を `.koba/ci-setup.sh` に書き、`.koba/config.json` の `human_review_paths` を見直す。`koba-init` は `.github/workflows/koba.yml` も置く。導入した版の koba の関門を呼び出す、数行のファイル。

そのワークフローが GitHub のリポジトリの既定のブランチに入ったら、関門のリモート側を設定する（`gh` が要る。管理者としてログインしていること）。

```bash
~/projects/koba/plugins/koba/bin/koba-init --github
```

既定のブランチで PR とチェック `koba / verify`・`koba / gate` を必須にし、強制 push と削除を禁止し、自動マージを許可し、マージ済みのブランチを削除する設定になる。手で登録するものはない。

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

## 決定と設計の記録

誰が決めるか、関門が何を通すかを変える決定は、ADR（architecture decision record）として [docs/adr/](docs/adr/README.md) に残す。作る前に部品の説明が要る変更は、先に Design Doc を [docs/design/](docs/design/README.md) に書く。日々の履歴は今までどおり `CHANGELOG.md` に書く。

## koba を変えたとき

```bash
scripts/check.sh
```
