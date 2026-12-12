# ADR 0001: The owner follows the work on the remote, through issues and pull requests

- Status: proposed
- Date: 2026-12-12

日本語の要約：所有者はGitHubのissueとPRだけを見ればよい、と決める。所有者の判断が要るものは必ずどちらかとして届き、届かないものはファクトリが進めてよい。ファクトリが自分でマージしてよいのは、元に戻しにくい変更がなく、仕様が「人の目で見る点」を残していない変更だけとする。

## Authors and the team

Proposed by the owner of koba and its first app (kotonoha) in conversation with the operating agent (Claude Code) on 2026-12-12. The owner decides.

## Context and problem

The owner approves specs and merges pull requests on the remote. Everything else about a run reached the owner through the terminal or the agent's chat messages.

- Spec 009 stopped overnight and left nothing on the remote. The stop record was only in the worktree (kotonoha record 2026-12-12-01)
- Cost, turns and permission denials were in `run.json`, not in the pull request. The agent repeated them in chat for specs 008 to 010
- The verifier's "weak tests" stayed in merged pull requests. Seven of them, from three specs, were collected by hand into one issue afterwards (kotonoha#36)
- All three implementation pull requests waited for the owner, though one (spec 010, the order of practice) showed nothing new on a screen. `would_auto` was true for it

The owner asked for a simple line: "I only need to look at issues and pull requests."

## Requirements

- Functional: a finished run, a stopped run, and a point left open each reach the owner as a pull request or an issue, with what is needed to decide. A change that needs no human eye can be merged without the owner
- Non-functional: what the factory may merge by itself is decided by the owner beforehand, from files the work branch cannot change. Reporting never fails a run. Nothing posted names the local home path

## Critical user journeys affected

- The owner's day: reads issues and pull requests; no terminal, no chat
- A run that stops: now ends with an issue
- The merge of a change with nothing to look at: no longer waits, once the project turns `auto_merge` on

## Options considered

| Option | For | Against |
|---|---|---|
| Keep reporting in the terminal and chat | Nothing to build | The owner must be at the machine, or ask |
| Issues and pull requests as the only channel (chosen) | One place; works from a phone; a written trail | Needs the remote to be reachable; cannot report while the machine sleeps |
| The factory decides what needs a human eye from the diff (for example, by file type) | No field to fill | A change to a screen and a change to logic touch the same files; a guess that is wrong merges an unseen screen |
| The spec says what needs a human eye (`human_check`, chosen) | The owner approves the claim with the spec, before the work; read from the base branch, so the work branch cannot change it | The author of a spec can leave it empty by mistake. The verifier reads the draft for that |
| Count permission denials in the gate | A run that was refused something is worth a look | A denial is usually a read-only command written in a way the rules do not match (1 in each of specs 009 and 010). It would stop most runs. Shown in the pull request instead |

## Decision and reasons

1. Whatever needs the owner arrives on the remote: a pull request (a spec to approve, work to merge) or an issue (a run that stopped, points the verifier left open). The pull request body carries the run's figures.
2. The factory merges by itself only when all of these hold: the local gate and the required checks pass; the branch changes no path in `human_review_paths`; the approved spec's `human_check` is an empty list; and the project turned `auto_merge` on. A spec without the field waits for a human. What the factory merged is labeled `merged-by-koba`.
3. Changes to koba's guards (hooks, required checks, permissions) and new mechanisms stay with the owner. This is a rule for people and agents working on koba, not a mechanism: koba's own repository has no merge gate beyond its test check.

The reason for 2 is koba's own principle: decide by what can be undone and by recorded files, not by an agent's report. A screen nobody looked at is not undone by a revert once a user has seen it; a logic change with passing criteria is covered by the checks.

Revisit when: a pull request labeled `merged-by-koba` has to be reverted for something a human would have seen (then `human_check` is not enough, and the verifier's draft check is the first place to tighten); or stop issues are opened for causes the owner cannot act on (then the preflight should catch them earlier).

Not decided here: taking requests from issues instead of work items, and starting work from a comment or a label. The owner set these aside on 2026-12-12.
