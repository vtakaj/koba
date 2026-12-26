# Design 0002: Keep the evidence in the app's tree small

- Status: built in v0.13.0 (parts 1 and 2)
- Date: 2026-12-26
- Decision: none yet (ADR 0002 left `.koba/evidence/` in git; this design keeps that and limits what stays in the tree)

日本語の要約：アプリの`.koba/evidence/`の9割はスクリーンショットで、マージ済みの仕様の分も木に残り続けている。マージの判断に使う小さなファイル（`verdict.json`、`result.json`、`merge.json`、`run.json`、`report.md`、`run.md`）は残し、マージ済みの仕様のそれ以外（スクリーンショット、テストの出力など）は、次の作業ブランチで`koba-merge`が普通のコミットで木から消す。古いPRの画像はコミットに固定したリンクなので見え続ける。すでに溜まった分は`koba-prune`で1回消す。履歴は書き換えないので、cloneの大きさは減らない。

## Context and scope

Asked for by the owner (koba#26): in kotonoha, `.koba` was 56 MB of a 66 MB checkout, in 1,309 files, and every run adds to it.

Measured in kotonoha on 2026-12-26 (main, read only):

| Kind | Files | Size |
|---|---|---|
| Screenshots (`*.png`) | 294 | 49.1 MB |
| Text outputs the specs ask for (`ac2.txt`, `ac3-full.txt`, …) | 144 | 1.9 MB |
| `*.md` (`report.md`, `run.md`, a few notes) | 296 | 1.2 MB |
| `*.json` (`result`, `verdict`, `run`, `merge`) | 591 | 0.8 MB |
| Total under `.koba/evidence/` | 1,325 | 53.0 MB |

- 149 folders: one per spec, and `design/` (6 files, 1.6 MB), which is not a spec. 147 of the 149 specs are `done`.
- The files the gate and the pull request read (`verdict.json`, `result.json`, `merge.json`, `run.json`, `report.md`, `run.md`) are 883 files and 2.0 MB. Everything else is 442 files and 51.0 MB, all but a few hundred kilobytes in screenshots. The median screenshot is 130 KB; three home-screen shots of a whole simulator are 3.2 MB each.
- `verify.log` is not in git: kotonoha's `.gitignore` ignores `*.log`.
- The repository's pack is 82 MB (`git count-objects -vH`): the history already holds every screenshot once.

Who reads what:

- `koba / gate` (CI) reads `verdict.json` and `result.json` of the spec of the branch, from the branch.
- `koba-merge` reads `verdict.json`, `run.json` and `merge.json`, and `report.md` for the pull request's body (v0.12.0). The body shows the screenshots by addresses pinned to the pushed commit (`/blob/<sha>/…?raw=true`).
- The verifier reads the screenshots and text outputs in the run, from the folder in the worktree, before anything is pushed.
- Nothing reads the evidence of a spec once its pull request is merged, except a person following an old pull request's links.

## Goals and non-goals

- Goals
  - The checkout, and CI's checkout, hold the bulky evidence of the specs in flight only, not of every spec ever merged
  - Every decision is still made from recorded files: nothing the gate or `koba-merge` reads leaves the tree
  - The screenshots of an old pull request still show
  - The evidence already in an app can be removed by an ordinary commit, through a pull request
- Non-goals
  - Rewriting history (`git filter-repo`, force-push). The pack stays 82 MB, and a full `git clone` stays that size
  - Making screenshots smaller. How they are taken (a whole simulator screen, its scale) is in the app's `verify.sh`
  - Moving the evidence of a run in flight out of git (see Alternatives)

## The design

**1. Prune what is bulky, once the spec is done.** A spec's evidence folder is in two parts:

- what decisions are made from, and what the pull request and the retro read: `report.md`, `verdict.json`, `result.json`, `merge.json`, `run.json`, `run.md`. These stay in the tree for good (about 14 KB a spec)
- everything else: screenshots, text outputs, notes. They are needed while the verifier reads them and while the pull request is open

When `koba-merge` has passed its conditions on a work branch, it removes from the tree the second part of every spec whose spec file is `status: done` on the base branch, except the spec of the branch, and commits that as its own commit (`Prune the evidence of merged specs`). A folder with no spec (`design/`) is left alone. `prune_evidence: false` in `.koba/config.json` turns it off.

Why this is safe:

- The decision files stay, so the gate, `koba-merge` and the retro read what they read before
- An old pull request's images point at its own commit, which stays in the history, so they still show
- Removing files under `.koba/evidence/` is a change after the verifier's verdict that `verify_exempt` already allows (`.koba/evidence/**` is in the default), and it touches no protected path and nothing that needs approval
- It is an ordinary commit on the work branch, seen in the pull request, merged by a human or by the remote gate. Nothing is removed on main directly

Traded: each pull request also lists the deletions of the specs merged since the last one (a few screenshots each). In exchange nobody has to remember to clean up.

**2. `koba-prune` for what is already there.** The same removal, as a command a person runs on a branch of their own. It refuses to run on the base branch, removes the files, commits, and prints the count and the size. It does not push. For kotonoha, the steps:

1. `git switch -c chore/prune-evidence origin/main` in the main checkout
2. `koba-prune` (`koba-prune --dry-run` on kotonoha's main on 2026-12-26 listed 435 files, 49.3 MB; `design/` and the one spec not done stay)
3. `git push -u origin chore/prune-evidence`, and open a pull request. The branch is not a `koba/` branch, so `koba / gate` passes it as "not a koba work branch" and `verify` runs as on any pull request
4. Merge it. Then pin the workflow to v0.13.0, so that part 1 keeps the tree small from then on

If v0.13.0 is used first without step 2, the first work branch removes the whole backlog in its own pull request. That is correct, only harder to read.

**3. What it does and does not save.** The checkout goes from about 56 MB to about 7 MB of `.koba`, and stays near that (the bulky files of the specs in flight, plus about 14 KB a merged spec). CI's checkout shrinks the same (`actions/checkout` fetches one commit by default, `fetch-depth: 1`: [actions/checkout](https://github.com/actions/checkout)). A full clone does not: the history keeps every file. For a clone that does not need the history, `git clone --filter=blob:none` fetches the old screenshots only when a commit that has them is checked out ([git clone, --filter](https://git-scm.com/docs/git-clone#Documentation/git-clone.txt---filterltfilter-specgt); GitHub supports partial clone, [GitHub blog](https://github.blog/open-source/git/get-up-to-speed-with-partial-clone-and-shallow-clone/), not official documentation).

**4. Not built: the size of what a run adds.** Three screenshots of 3.2 MB were a whole simulator screen. A check on the size of one file would be a new gate condition from three files of one app; the app can take smaller screenshots in its `verify.sh`. Revisit if the pull requests show it again.

## Alternatives considered

- **Keep the evidence out of git, in CI artifacts.** The gate decides from the branch's `verdict.json` and `result.json` (ADR 0002, item 5), and an artifact cannot be shown as an image in a pull request's body. The decision files would have to move first, for 2 MB.
- **Ignore screenshots in git (`.gitignore`).** The pull request's body could not show them, and the human check is mostly looking at them.
- **Screenshots on a separate branch or ref, not merged to main.** The body could point at it, and main would never hold them. But a branch is fetched by every clone, a custom ref needs its own push and clean-up, and it is a second place for one run's evidence. Pruning after the merge gets the checkout as small with no new place.
- **Prune on main from `koba-sync`.** Main takes changes only through pull requests; `koba-sync` does not push.
- **Rewrite the history.** It would make the clone small too, but it rewrites every commit the pull requests point at, breaks their links, and needs a force-push, which is not allowed.

## Cross-cutting concerns

- **Failure.** The prune runs after the conditions are met and before the push. If `git rm` or the commit fails, the files are put back and `koba-merge` goes on: a run never fails because of the clean-up. `koba-prune` says that nothing was changed and exits with 1.
- **Trust.** Which specs are done is read from the base branch, so a work branch cannot mark another spec done to remove its evidence. The removal touches `.koba/evidence/` only.
- **Privacy.** Nothing new is posted.
- **What is not verified.** The prune against kotonoha itself: the tests use a repository made for them. The numbers above are from a count of the files on main, not from a run.
