# Design 0001: What reaches the owner, as issues and pull requests

- Status: built in v0.9.0. Part 2 changed in v0.12.0: the body holds the points to decide and links the evidence page (koba#27)
- Date: 2026-12-12
- Decision: [ADR 0001](../adr/0001-the-owner-follows-the-work-on-the-remote.md)

日本語の要約：止まった実行はissueに、実行の数字はPR本文に、検証役が残した点は仕様ごとのissueにする。ファクトリが自分でマージしてよいかは、承認済みの仕様の`human_check`欄（人の目で見る点の一覧）で決める。報告の失敗で実行を失敗させない。

## Context and scope

`koba-run` ends by running `koba-merge`, which pushes the work branch and opens a pull request whose body is the evidence page. Before this change:

- a run that did not reach a pull request ended with an exit code and lines in the terminal
- `run.json` (cost, turns, denials) was committed but shown nowhere
- the verifier's findings were sections of the evidence page, and nothing carried them past the merge
- `auto_merge` existed, off by default, with one condition besides the gate: no path in `human_review_paths`

Scope: `koba-run`, `koba-merge`, the spec template, and the wording of the spec and verify skills and the verifier.

## Goals and non-goals

- Goals
  - A stopped run opens an issue that can be read alone
  - The pull request body is enough to decide a merge
  - Points that do not block a merge outlive it
  - The factory can tell a change with nothing for a human to look at, from files the owner approved
- Non-goals
  - Taking requests from issues, or starting work from a label or a comment
  - Reporting while the machine sleeps or the remote cannot be reached
  - Judging whether a permission denial was harmless
  - A merge gate for koba's own repository

## The design

Four parts. Each is a pure function in `scripts/lib.mjs` that builds text, and a call to `gh` in the command that has the facts.

**1. Stop issue (`koba-run`).** When the merge gate ends with anything but "merged" or "waiting", and when the preflight fails on a real run, `koba-run` opens an issue titled `spec NNN stopped`, labeled `koba-stopped`. The body has the reasons (the gate's blockers from `merge.json`, or the last lines the gate printed, or the preflight message), the text of the open records for that spec on the work branch, the run's own final message, and how to go on. If an open issue with that title exists, it gets a comment instead: one issue per stopped spec, however many times it stops. The gate's error output is now captured by `koba-run` to be quoted; it is still printed.

Traded: a dry run and a queue's parent process do not report (the dry run has a person at it; the queue reports through each spec's own run). A preflight failure because the remote cannot be reached does not try to report.

**2. Run figures (`koba-merge`).** The pull request body is the evidence page followed by a "Run" section built from `run.json` and `merge.json`: cost, turns, wall time, koba's version, the number of permission denials with each command on one line, and how the pull request will be merged, with the paths or the `human_check` items it waits for. `merge.json` is written before the body is built, so the section states the decision actually taken.

**3. Follow-up issue (`koba-merge`).** The verifier's reply gains a "Follow-ups" section; the verify skill copies its lines into `verdict.json` as `follow_ups`. When `koba-merge` opens the pull request and the list is not empty, it opens one issue titled `spec NNN: follow-ups (title)`, labeled `koba-follow-up`, with a checklist and the pull request's address.

Traded: the issue is opened with the pull request, not at the merge, because nothing of koba's runs at the merge when a human presses the button. A rejected pull request leaves its follow-up issue open; the owner closes it.

**4. `human_check` (spec, `koba-merge`).** The spec's front matter gets `human_check: []`: the points only a human eye can judge before the merge. `koba-merge` reads the field from the spec on the base branch. `would_auto` now also requires the list to be empty; a missing field counts as "a human looks". With `auto_merge` on and `would_auto` true, `koba-merge` requests the remote's auto-merge as before and adds the label `merged-by-koba`. The spec skill fills the field and shows it at approval; the verifier, reading a draft, reports an empty list on a spec that changes what a user sees.

Also in `koba-merge`: a branch whose changes contain the local home path does not pass the gate. The operator checked this by hand before every push to a public repository; `run.json` was already redacted, the evidence page and the code were not checked by anything.

## Alternatives considered

- **Open the follow-up issue from `koba-sync`, after the merge.** It would avoid issues for rejected work. But `koba-sync` runs only when someone runs it, and it knows branches, not pull requests.
- **One issue per follow-up.** Easier to close one by one; three specs would have produced seven issues for seven one-line test fixes. One checklist per spec.
- **Decide "nothing to look at" from the diff** (no screenshot changed, only test files touched). Screenshots differ on every run, and the same file holds a screen and its logic.
- **Post the stop as a comment on the spec's own pull request.** A stopped run has no pull request yet.
- **Make permission denials a gate condition.** See ADR 0001.

## Cross-cutting concerns

- **Privacy.** Issue bodies quote the run's message and records. `koba-run` replaces the home path in what it posts, in both forms it appears in. The pull request body comes from committed files, which the new gate condition covers.
- **Failure.** Every `gh` call for reporting is best-effort: a failure prints nothing more than a missing "reported" line and does not change the exit code. `KOBA_ISSUES=0` turns the issues off.
- **Cost.** A few `gh` calls per run. No polling.
- **Trust.** `human_check` and `auto_merge` are read from the base branch and from `.koba/config.json`, which a work branch cannot change (the remote gate refuses a branch that touches protected files). `follow_ups` is copied by the agent from the verifier's reply, like the verdict itself; the known weakness in the README applies.

## What is not verified

- The issues and the label against the real GitHub: the tests use a stand-in for `gh`. The first real run will show it.
- `auto_merge` has never been on in kotonoha. Turning it on is the owner's change to `.koba/config.json`.
