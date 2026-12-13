# ADR 0002: What belongs to koba stays out of the app's git history

- Status: proposed
- Date: 2026-12-14

日本語の要約：記録はアプリのgitではなく、アプリのリポジトリのissue（ラベル`koba-record`）に置く。実行中は無視された`.koba/log/`にファイルで書き、`koba-run`が実行の終わりにissueにする。kobaの作業ルールもアプリの`CLAUDE.md`から外し、プラグイン（SessionStartフックとエージェントの定義）から届ける。所有者はissueとPRで作業を追う（ADR 0001）うえ、koba側の変更でアプリの履歴が動かないようにするため。

## Authors and the team

Asked for by the owner of koba and its first app (kotonoha), in conversation with the operating agent (Claude Code) on 2026-12-14. The owner decides.

## Context and problem

Two things that belong to koba produce changes in the app's repository.

- Records. Agents write them to `.koba/log/*.md`, and they are committed on the work branch and merged to main with the app's code. A retro then edits `status:` in each file, which is another commit to the app. The records are about koba, not about the app: they are read by `/koba:retro` and acted on in the koba repository
- koba's working rules. `koba-init` appended `templates/CLAUDE.fragment.md` to the app's `CLAUDE.md` as a `<!-- koba -->` section. Every change to that text in koba was a change the app had to take

The owner follows the work through issues and pull requests (ADR 0001). A record in a file on main is visible to the owner only by reading the repository, and its outcome (adopted or not) is an edit nobody is told about.

No record asked for this; it is the owner's decision.

## Requirements

- Functional: a record written in a run, or by an operator outside a run, reaches the owner as an issue. Closing a record (adopted in koba version X, or why not) is visible where the record is. `koba-sync` and `koba-run` still say how many records wait for a retro. A session in the app, and the implementer and the verifier, still get koba's rules
- Non-functional: the stop-gate still lets an agent stop once it has written a record after its last change. A record is never lost because the remote, `gh`, or the network is unavailable. Nothing posted names the local home path. Reporting never fails a run

## Critical user journeys affected

- A run that writes a record: the agent writes the file in `.koba/log/` as before (git ignores it); `koba-run` files it as an issue labeled `koba-record` when the run ends and removes the file. A run that stops files its `kind: stopped` record inside the `koba-stopped` issue, which then carries both labels: one stop, one issue
- An operator writing a record by hand: `/koba:record` opens the issue with `gh`, or leaves the file when it cannot
- A retro: reads the open `koba-record` issues, and closes each with a comment instead of editing `status:`
- Setting up an app: `koba-init` no longer writes into `CLAUDE.md`, removes the section an earlier version wrote, and adds `.koba/log/` to `.gitignore`

## Options considered

| Option | For | Against |
|---|---|---|
| Keep records in git (as before) | Nothing to build; they travel with the branch | Every record and every retro is a change to the app's history; the owner does not see them where they look |
| Local files only, ignored by git | Simple; no remote needed | Lost when the machine or the worktree goes; invisible to the owner |
| A separate orphan branch in the app for records | Stays in git, out of main | Still the app's repository history; needs its own push and merge handling; still not where the owner looks |
| Records in the koba repository | Next to what they change | Records name the app's specs and files, which do not belong in koba (koba's CLAUDE.md: app-specific things go in the app's repository); runs would need write access to koba |
| Issues in the app's repository (chosen) | Where the owner already looks (ADR 0001); closing with a comment records the outcome; no change to the app's history | Needs `gh` and the remote at the end of a run. When it is not there, the record stays a file in the main checkout until it is filed |

For koba's rules: a plugin can add context to a session. A `SessionStart` hook's plain-text stdout, or `hookSpecificOutput.additionalContext`, is added to Claude's context at the start of the conversation ([hooks reference, SessionStart](https://code.claude.com/docs/en/hooks#sessionstart)), and a plugin's `hooks/hooks.json` takes the same events as settings ([plugins reference, hooks](https://code.claude.com/docs/en/plugins-reference#hooks)). A subagent does not get that context: it loads the CLAUDE.md files, its own definition and the task message ([subagents, what loads at startup](https://code.claude.com/docs/en/sub-agents#what-loads-at-startup)). So the implementer and the verifier carry the rules they need in their definitions.

## Decision and reasons

1. A record is an issue labeled `koba-record` in the app's repository. During a run it is a file in `.koba/log/`, which the app ignores in git; the stop-gate reads it there by its modification time, as before. `koba-run` files each one when the run ends and removes the file. If the issue cannot be opened, the file is kept in `.koba/log/` of the main checkout (a finished worktree is removed, and git does not keep an ignored file) and counted until it is filed.
2. A stop is one issue. The `kind: stopped` records of the spec go into the `koba-stopped` issue, which is then labeled `koba-record` too, and is closed by the retro, not by the pull request. Other records of the run become issues of their own.
3. Closing a record is closing its issue with a comment: the koba version that adopted it, or why it was not adopted.
4. koba's working rules leave the app's `CLAUDE.md`. They are in the plugin (`rules.md`), given to sessions in a koba project by a `SessionStart` hook; the implementer and the verifier carry theirs in their definitions. `koba-init` removes the `<!-- koba -->` section it finds.
5. `.koba/evidence/` stays in git for now: the remote gate (`koba / gate`) reads the verdict and the result from the work branch. Moving it is out of scope.

The reason is ADR 0001 carried one step further: what the owner needs arrives as an issue or a pull request, and what belongs to koba does not change the app.

Revisit when: records are lost or filed twice because `gh` or the remote was unavailable at the end of runs (then file them from `koba-sync` too); or the session context turns out not to reach a kind of session that needs it (that the hook runs in `claude -p`, as `koba-run` starts it, is implied by the docs, whose `initialUserMessage` field is for `-p`, but not seen yet; a run does not depend on it, since the implement skill and the agent definitions carry the rules).
