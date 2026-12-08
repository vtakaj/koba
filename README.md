English | [日本語](README.ja.md)

# koba

The foundation for a software factory. AI runs implementation and verification; humans supervise from outside the loop.

## Ideas

- **Do not ask a human to confirm.** No human is present. There are three choices: "allowed", "not possible", and "record and stop"
- **Draw the line by whether something can be undone.** Everything inside a work branch can be undone, so it is left free. Things stop being undoable at the point of entering main, so the gate is placed there
- **Supervise with records and gates, not confirmations.** The spec is approved beforehand, the machine checks the gate conditions, and every piece of work leaves evidence
- **Allow broadly inside an enclosed place.** Work runs inside a per-work-item worktree and a sandbox

## The flow of one cycle

| Stage | Done by | What remains | What a human does |
|---|---|---|---|
| Spec and acceptance criteria | `/koba:spec` | `specs/NNN-*.md` | Approve (in batches is fine) |
| Run | `koba-run NNN` | A worktree and the branch `koba/NNN-*` | Nothing |
| Implementation | The implementer | Tests, code | Nothing |
| Machine verification | `koba-verify` → `.koba/verify.sh` | `verify.log`, `result.json` (includes the risk classification) | Nothing |
| Cross-check and evidence | The verifier | `report.md`, `verdict.json` | Nothing |
| Merge gate | `koba-merge` | `merge.json` | Only for items left waiting: look at the evidence, then approve or reject |
| Record | `/koba:record` | `.koba/log/*.md` | Write one whenever you step in |
| Improving the foundation | `/koba:retro` | Proposed changes to koba | Approve |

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
