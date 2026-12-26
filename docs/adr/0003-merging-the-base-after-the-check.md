# ADR 0003: Merging the base branch after the verifier's check is not a change after it

- Status: proposed
- Date: 2026-12-26

日本語の要約：検証役の確認のあとに main を作業ブランチに取り込むと、関門が「確認後の変更」として落としていた（koba#25、kotonoha#416）。確認後の変更として数えるのは、作業ブランチ自身の変更（共通の祖先との差分）が確認のときと変わったファイルだけにする。main から入っただけのファイルや、両方が変えたが作業ブランチの行はそのままのファイルは数えない。検証そのものは取り込んだ状態でもう一度走るので、通るものが増えるのは「main 側の変更を検証役に見せ直さない」点だけである。

## Authors and the team

Proposed by the operating agent from koba#25 (filed by the owner). The owner decides by merging.

## Context and problem

`koba-merge` and `koba / gate` did not pass a work branch whose files differed from the commit the verifier checked (`verdict.head`), outside `verify_exempt`. When main moved on and the pull request was brought up to date with it, the files main changed differed from the checked commit too. On kotonoha#416 (spec 096) the gate failed on five E2E files the branch never touched. The only ways on were to run the verifier again or to leave the branch out of date. One occurrence, filed as koba#25; no record in the app.

## Requirements

- Functional: a work branch that merges the base branch after the check passes, when its own changes are what the verifier saw
- Non-functional: a change the work branch makes after the check still blocks, including one made inside a merge commit (a conflict resolved by hand). The base branch is read from where the gate already reads it (origin/main in CI; the local or remote base in `koba-merge`)

## Critical user journeys affected

The owner (or GitHub's "Update branch") merges main into a pull request that waits for approval: the gate stays green. A run that merged main before the check is unchanged.

## Options considered

| Option | For | Against |
|---|---|---|
| A. Count a file when the branch's own change to it (diff from the common ancestor with the base, no context lines, by `git patch-id`) differs between the check and now | Exact for files only one side touched; a clean merge of a file both touched passes; a hand-resolved conflict blocks | The verifier does not see how main's change and the branch's interact. Verification runs again on the merged state, which covers what tests cover |
| B. Leave out files changed by merge commits | Simple | A merge commit can carry the branch's own edits (a conflict resolution), which would pass unchecked |
| C. Run the verifier again after a merge | The verifier sees the merged state | A whole verifier run (tokens, time) for every update of main, and nothing starts it on the remote |
| D. Keep it as it was | Strictest | Every update of main fails the gate (koba#25) |

## Decision and reasons

A. It counts exactly what the work branch changed after the check, wherever the change was made, and leaves out what the base branch brought. The interaction between the two is left to verification, which `koba-merge` and `koba / verify` run again on the merged state. B lets a conflict resolution through; C costs a verifier run per update; D is the problem.

Revisit if a merged pull request shows a defect that came from the interaction of a merge of main with the branch's change and that verification did not catch.
