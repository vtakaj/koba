English | [日本語](README.ja.md)

# koba

The foundation for a software factory. AI runs implementation and verification; humans supervise from outside the loop.

## Ideas

- **Do not ask a human to confirm.** No human is present. There are three choices: "allowed", "not possible", and "record and stop"
- **Draw the line by whether something can be undone.** Everything inside a work branch can be undone, so it is left free. Things stop being undoable at the point of entering main, so the gate is placed there
- **Supervise with records and gates, not confirmations.** The spec is approved beforehand, the machine checks the gate conditions, and every piece of work leaves evidence
- **Allow broadly inside an enclosed place.** Work runs inside a per-work-item worktree and a sandbox

## Humans and the factory

Humans stay outside the loop. They touch a run in two places, the spec and the merge, and they improve the factory from its records.

```mermaid
flowchart LR
  human(["Human<br/>outside the loop"])
  koba["koba<br/>skills, agents, hooks, commands"]
  subgraph app["App repository"]
    run["Factory run<br/>implement, verify, evidence, gate"]
    main[("main")]
    log["Records<br/>.koba/log"]
  end
  human -- "approves the spec" --> run
  run -- "evidence and PR" --> human
  human -- "approves or rejects the merge" --> main
  run -. "auto-merge<br/>low risk, when on" .-> main
  run -- "stops, human fixes,<br/>escaped defects" --> log
  log -- "/koba:retro<br/>proposed changes" --> human
  human -- "approves changes" --> koba
  koba -- "plugin" --> run
  classDef person fill:#fde8d8,stroke:#c2571a,color:#4a1f05
  class human person
```

## The flow of one cycle

Orange is what a human does. Everything else runs without one.

```mermaid
flowchart TD
  draft["Spec draft<br/>/koba:spec"] --> approve["Approve the spec"]
  approve --> pre
  subgraph factory["Factory: koba-run, in a worktree and a sandbox"]
    pre["Preflight<br/>can this run reach the gate?"] --> impl["Implementer<br/>tests first, then code"]
    impl --> ver["koba-verify<br/>lint, tests, E2E"]
    ver -- "fail<br/>up to 3 fixes" --> impl
    ver -- "pass" --> chk["Verifier<br/>criteria against evidence"]
    chk -- "reject" --> impl
    chk -- "pass" --> gate{"Merge gate<br/>koba-merge"}
  end
  pre -. "cannot run" .-> halt["Stops before starting<br/>exit code 2, nothing spent"]
  impl -. "cannot proceed" .-> stop["Record and stop<br/>/koba:record"]
  gate -- "low risk and<br/>auto-merge on" --> main[("main<br/>pushed, spec marked done")]
  gate -- "otherwise" --> pr["PR with the evidence"]
  pr --> dec["Approve or reject"]
  dec -- "approve" --> main
  dec -- "reject" --> stop
  classDef person fill:#fde8d8,stroke:#c2571a,color:#4a1f05
  class approve,dec person
```

| Stage | Done by | What remains | What a human does |
|---|---|---|---|
| Spec and acceptance criteria | `/koba:spec` | `specs/NNN-*.md` | Approve (in batches is fine) |
| Run | `koba-run NNN` | Preflight, then a worktree and the branch `koba/NNN-*`. After the agent finishes: the merge gate, a push of the work branch, and a PR | Nothing |
| Implementation | The implementer | Tests, code | Nothing |
| Machine verification | `koba-verify` → `.koba/verify.sh` | `verify.log`, `result.json` (includes the risk classification) | Nothing |
| Cross-check and evidence | The verifier | `report.md`, `verdict.json` | Nothing |
| Merge gate | `koba-merge` | `merge.json`. On a merge: the spec is marked `done`, main is pushed, and the worktree and work branches are removed | Only for items left waiting: look at the evidence, then approve or reject |
| Record | `/koba:record` | `.koba/log/*.md` | Write one whenever you step in |
| Improving the foundation | `/koba:retro` | Proposed changes to koba | Approve |

### Preflight

Before it starts Claude Code, `koba-run` checks that the run can reach the merge gate, and stops with exit code 2 if it cannot.

- git can decide the commit identity
- `.koba/verify.sh` exists, and the `claude` command is on PATH
- The remote `origin`, if there is one, can be reached (`KOBA_OFFLINE=1` skips this and the push)
- On an untouched work branch, `.koba/verify.sh` already passes

`koba-run NNN --dry-run` runs only the preflight and the setup.

The merge gate, the push, and the PR run in `koba-run` itself, not in the agent. They need a browser, the keychain, and SSH keys, which the agent's sandbox does not have. In a folder whose trust dialog has not been accepted, Claude Code ignores the `permissions.allow` rules in the repository's `.claude/settings.json`, so `koba-run` passes the one permission the agent needs (`koba-verify`) on the command line.

## The merge gate

`koba-merge NNN` checks the following.

1. There are no uncommitted changes
2. Verification passes again in the current state
3. The verifier passed it, and no change subject to verification was made after that
4. It contains no hard-to-undo change (`human_review_paths` in `.koba/config.json`)

If 1 to 3 are not met, it does not merge. If 4 applies, or auto-merge is off, it waits for human approval.

```bash
koba-merge 001 --approve
```

```bash
koba-merge 001 --reject "reason"
```

Auto-merge (`auto_merge`) starts off. `would_auto` in `merge.json` keeps "would it have passed if it had been on", so compare it with the number of items a human rejected to decide when to turn it on.

## What the mechanisms protect

| Protected | How |
|---|---|
| Approved specs, the verification settings, the permission settings | The pre-edit hook denies the edit |
| Finishing while unverified | The pre-finish hook blocks it (up to 3 times) |
| main | Permission rules deny `git merge`, pushing to main, and force-pushing; only `koba-merge` gets through |
| Outside the work folder | The sandbox. The way out (re-running without the sandbox) is closed |

## Known weaknesses

- Deny rules that match on the command string can be slipped past by writing the command differently. Protecting main reliably needs branch protection on the remote
- The pre-edit hook only sees Edit and Write. It cannot stop rewrites done through the shell
- `verdict.json` is copied by the parent agent from the verifier's reply. There is no mechanism yet to prevent it from being altered
- The hooks and commands run on Node

## Using it in an app's repository

Once only, place the templates at the top of the app's repository.

```bash
~/projects/koba/plugins/koba/bin/koba-init
```

After that, write the verification in `.koba/verify.sh` and the worktree setup in `.koba/setup.sh`, and review `human_review_paths` in `.koba/config.json`.

To write a spec:

```bash
claude --plugin-dir ~/projects/koba/plugins/koba
```

To run an approved spec:

```bash
~/projects/koba/plugins/koba/bin/koba-run 001
```

When a human fixes a protected file, such as the verification settings:

```bash
KOBA_MAINTENANCE=1 claude --plugin-dir ~/projects/koba/plugins/koba
```

## After changing koba

```bash
scripts/check.sh
```
