English | [日本語](README.ja.md)

# koba

The foundation for a software factory. AI runs implementation and verification; humans supervise from outside the loop.

## Ideas

- **Do not ask a human to confirm.** No human is present. There are three choices: "allowed", "not possible", and "record and stop"
- **Draw the line by whether something can be undone.** Everything inside a work branch can be undone, so it is left free. Things stop being undoable at the point of entering main, so the gate is placed there
- **Supervise with records and gates, not confirmations.** The spec is approved beforehand, the machine checks the gate conditions, and every piece of work leaves evidence
- **Allow broadly inside an enclosed place.** Work runs inside a per-work-item worktree and a sandbox

## Humans and the factory

Humans stay outside the loop. They touch a run in two places, the spec and the merge, and they improve the factory from its records. They follow the work on the remote, not in the terminal: whatever needs the owner arrives as a pull request or an issue ([ADR 0001](docs/adr/0001-the-owner-follows-the-work-on-the-remote.md)).

```mermaid
flowchart LR
  human(["Human<br/>outside the loop"])
  koba["koba<br/>skills, agents, hooks, commands"]
  subgraph app["App repository"]
    run["Factory run<br/>implement, verify, evidence, gate"]
    main[("main")]
  end
  log["Records<br/>issues labeled koba-record"]
  human -- "approves the spec" --> run
  run -- "evidence and PR" --> human
  human -- "merges the pull request" --> main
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
    chk -- "pass" --> gate{"Merge gate<br/>koba-merge, then required checks"}
  end
  pre -. "cannot run" .-> halt["Stops before starting<br/>exit code 2, nothing spent"]
  impl -. "cannot proceed" .-> stop["Record and stop<br/>/koba:record"]
  gate -- "low risk and<br/>auto-merge on" --> main[("main on the remote<br/>spec marked done")]
  gate -- "otherwise" --> pr["Pull request<br/>evidence, checks: verify and gate"]
  pr --> dec["Merge the pull request,<br/>or reject"]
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
| Merge gate | `koba-merge` | `merge.json`, and a pull request. The remote merges it once the required checks `koba / verify` and `koba / gate` pass | Only for items left waiting: look at the pull request, then merge it or reject |
| Record | `/koba:record` | An issue labeled `koba-record` (during a run, a file in `.koba/log/` that git ignores, filed by `koba-run` when the run ends) | Write one whenever you step in |
| Improving the foundation | `/koba:retro` | Proposed changes to koba | Approve |

### Preflight

Before it starts Claude Code, `koba-run` checks that the run can reach the merge gate, and stops with exit code 2 if it cannot.

- git can decide the commit identity
- `.koba/verify.sh` exists, and the `claude` command is on PATH
- The remote `origin`, if there is one, can be reached (`KOBA_OFFLINE=1` skips this and the push)
- On an untouched work branch, `.koba/verify.sh` already passes. Its summary (the test summary lines such as jest's `Tests:`, and the last 20 lines of the output) is kept as `.koba/evidence/NNN/baseline.txt`, so that the verifier can compare a test count with the count before the change. A dry run does not write it

`koba-run NNN --dry-run` runs only the preflight and the setup.

**Dependencies a patch adds.** The setup (`.koba/setup.sh`) runs in the worktree before the agent starts, from the base branch's files. When the spec's work item patch (`work-items/NNN-*.patch`) changes a lock file (`package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `bun.lockb`), `koba-run` applies only the patch's lock files and `package.json` files, runs the setup again with their paths in `KOBA_DEPS_FROM_PATCH` (space-separated), and puts them back, so that the agent applies the whole patch cleanly. The agent may not reinstall inside its sandbox. A setup that skips the install when the dependencies look installed should install from the lock file (`npm ci`) when `KOBA_DEPS_FROM_PATCH` is set. When those files do not apply to the worktree, or are already in it, the setup is not run again.

**Several specs in a row.** `koba-run 007 008 009` runs the specs one after another. All of them must be approved on the base branch before it starts; otherwise nothing is started. After each run it waits until that spec's pull request is merged on the remote, so the next spec builds on it. The merge is still the human's approval (or the remote's auto-merge, where `auto_merge` is on): the queue merges nothing itself. It stops, and names the specs it did not run, when a run does not reach a pull request, when a pull request is closed, or when no merge arrives within 12 hours (`KOBA_QUEUE_WAIT_MS`; it asks every minute, `KOBA_QUEUE_POLL_MS`). Two specs never run at the same time.

When a work branch already exists and the base branch has moved on since (the spec, or a file it uses, was fixed after a run stopped), `koba-run` merges the base branch into the work branch before it starts, so that the agent reads what was fixed and the merge gate reads the same spec. It stops in the preflight if the worktree has uncommitted changes (left by the run that stopped) or the merge does not apply. It also takes the summary of the earlier run (`run.json`, `run.md`) out of the branch before the agent starts; the new run writes its own.

When specs were merged on the base branch after the spec was last approved or amended (a spec run again later, or the next spec of a queue), `koba-run` has the verifier read the spec against them before the agent starts. The draft check ran on the base branch of that time, so a criterion that the later work makes impossible would be found only at the end of the run. It stops in the preflight, with the verifier's findings in the `koba-stopped` issue, unless the verifier's reply ends with `Conflicts: none`. To go on, amend the spec and approve it again. `--dry-run` only names the specs.

The merge gate, the push, and the PR run in `koba-run` itself, not in the agent. They need a browser, the keychain, and SSH keys, which the agent's sandbox does not have. In a folder whose trust dialog has not been accepted, Claude Code ignores the `permissions.allow` rules in the repository's `.claude/settings.json`, so `koba-run` passes the one permission the agent needs (`koba-verify`) on the command line.

A run takes tens of minutes with nobody at the keyboard. On macOS, `koba-run` holds off idle sleep while a run is going (`caffeinate`; `KOBA_KEEP_AWAKE=0` turns this off). A closed lid still puts the machine to sleep, and the run stops without an error until it wakes: keep the lid open, and the power connected. While a queue waits for a merge, nothing is held.

`koba-verify` prints a line when it starts and writes `result.json` with `stage: "starting"`, then `stage: "finished"` with the result. A run that never started can be told from a long one.

The pull request's body holds only what a human reads to decide the merge: what changes (the first paragraph of the spec's purpose, and a link to the spec), the points for a human to check (from the evidence page, which starts them with the spec's `human_check`), the decisions the spec leaves to the owner (one line each), what is hard to undo (the spec's `irreversible` and the paths that need approval), the screenshots, and a "Verification" section: the results, how the pull request is merged, cost, turns, time, the permission denials with their commands, and the number of follow-ups. The cross-check of each criterion, the files touched and the verifier's findings stay on the evidence page (`report.md`), which the body links at the pushed commit, with the other evidence files. Screenshots are shown 240 wide, side by side, and point at the commit; the files in the repository keep their size.

**What reaches the owner, and where.**

| What happened | Where it shows |
|---|---|
| A spec is ready for approval | A pull request that sets `status: approved` |
| A run finished | A pull request with the points to decide, the run's figures, and a link to the evidence page |
| A run stopped before its pull request (the preflight included) | An issue labeled `koba-stopped`: the reasons, the stop record the run wrote, and how to go on. When it carries a stop record it is labeled `koba-record` too: one stop, one issue. A second stop of the same spec adds a comment to the open issue |
| A run, or an operator, wrote a record | An issue labeled `koba-record`, with the record as its body. A retro closes it with a comment: the koba version that adopted it, or why not |
| The verifier noted points that did not block the merge | One issue per spec labeled `koba-follow-up`, opened with the pull request |
| The factory merged a pull request by itself | The label `merged-by-koba` on the pull request |

`KOBA_ISSUES=0` turns the issues off; records then stay files in `.koba/log/` of the main checkout, and so does a record whose issue cannot be opened. A queue (`koba-run 007 008`) reports through the run of each spec. Nothing can be reported while the machine sleeps, or when the remote cannot be reached.

**Gathering the follow-ups.** `koba-follow-ups` prints a draft work item with the points not yet checked on the open `koba-follow-up` issues, issue by issue, and the `issues: [...]` line for the spec. Send it to a file in `work-items/`, drop the points not worth doing (post the reason on their issue), and write the spec from it with `/koba:spec`. Merging the spec's pull request closes the issues (`Closes #N`, from the spec's `issues`). It reads only: it writes no file and changes no issue.

## The merge gate

The gate has two halves.

**Local: `koba-merge NNN`** (run by `koba-run` after the agent finishes) checks the following.

1. There are no uncommitted changes
2. Verification passes again in the current state
3. The verifier passed it, and no change subject to verification was made after that
4. What the branch changes does not name the local home path (it contains the user name, and the remote may be public)
5. The branch commits no record (no file added or changed under `.koba/log/`): records are issues
6. It contains no hard-to-undo change (`human_review_paths` in `.koba/config.json`)
7. The spec leaves nothing for a human to look at (`human_check` in the spec's front matter is an empty list, read from the base branch)

If 1 to 5 are not met, it stops. Otherwise it removes from the tree the bulky evidence of the specs already merged (see "The size of the evidence" below), marks the spec `done` on the work branch, pushes the branch, and opens a pull request whose body holds the points to decide and links the evidence page. If 6 or 7 applies, or auto-merge is off, the pull request waits for a human. Otherwise `koba-merge` asks the remote to merge it automatically once the checks pass, and labels it `merged-by-koba`.

`human_check` is how the factory knows that a change shows something a test cannot judge: the look of a screen, a wording. The author of the spec lists those points; the owner approves the list with the spec. An empty list says "the machine checks are enough", and a spec without the field waits for a human.

`issues` in the spec's front matter lists the issues the spec resolves (`issues: [45]`). The pull request ends with `Closes #45` for each, read from the spec on the base branch, so merging it closes them.

**Remote: required checks on main.** Nothing reaches main except through a pull request whose checks pass.

- `koba / verify` runs `.koba/verify.sh` on a clean runner
- `koba / gate` checks, for a `koba/*` branch: the spec is approved on main (not just on the branch), the verifier passed it and the branch's own changes are the same as at its check (what a merge of main brings in does not count: [ADR 0003](docs/adr/0003-merging-the-base-after-the-check.md)), the branch did not change the files that decide pass/fail, and it commits no record. The rules are read from main

A check that is too slow or too unreliable to block every pull request (an iOS simulator on a macOS runner, for example) can run after the merge instead: set `after-merge-runs-on` in the app's workflow, and `koba / after-merge` runs `.koba/verify.sh` again on that runner after each push to main, with `KOBA_STAGE=after-merge`. It is not a required check: it tells you that main broke, it does not prevent it.

A human approves by merging the pull request on GitHub. From the command line:

```bash
koba-merge 001 --approve
```

```bash
koba-merge 001 --reject "reason"
```

`--approve` merges the pull request and cleans up locally; `--reject` closes it and reopens the spec on the branch. After merging a pull request on GitHub, `koba-sync` brings the local side up to date: it fast-forwards the local main and removes the worktrees and local `koba/*` branches whose work is merged. The next `koba-run` does the same before it starts. Both end by printing how many records are still open (open `koba-record` issues, plus record files not filed yet): nothing starts a retro by itself, so that line is the cue to run `/koba:retro`.

```bash
koba-sync
```

Without a remote (or with `KOBA_OFFLINE=1`), `koba-merge` is the only gate and merges locally.

Every change to main goes through a pull request, including a human's: approving a spec means merging a pull request that sets `status: approved`.

Before a spec is offered for approval, the verifier reads it: criteria that go against the project's testing rules, criteria a machine cannot pass or fail, decisions no criterion covers. `/koba:spec` does this as one of its steps. `koba-spec-check` does the same from any shell, for a spec written outside a session that has the plugin loaded, or one waiting in a pull request. It prints the verifier's list and decides nothing.

```bash
koba-spec-check 015
```

Auto-merge (`auto_merge`) starts off. `would_auto` in `merge.json` keeps "would it have passed if it had been on", so compare it with the number of items a human rejected to decide when to turn it on. Turning it on is a change to `.koba/config.json`, which only a human makes.

**The size of the evidence** ([design 0002](docs/design/0002-evidence-size.md)). The evidence of a spec stays in git, because the remote gate reads it from the branch. Once a spec is `done` on the base branch, only the files decisions are made from stay in the tree: `report.md`, `verdict.json`, `result.json`, `merge.json`, `run.json`, `run.md`, `baseline.txt`. The rest (screenshots, test outputs) is removed by `koba-merge` on the next work branch, in a commit of its own (`Prune the evidence of merged specs`); `prune_evidence: false` in `.koba/config.json` turns this off. The history keeps the files, so an old pull request still shows its screenshots, and a full clone does not get smaller. For the evidence an app gathered before, run `koba-prune` on a branch of its own and open a pull request (`--dry-run` lists the files):

```bash
git switch -c chore/prune-evidence origin/main
koba-prune
```

## What the mechanisms protect

| Protected | How |
|---|---|
| Approved specs, the verification settings, the permission settings | The pre-edit hook denies the edit |
| `koba-verify` run inside the sandbox by mistake | The pre-command hook denies a Bash call that joins `koba-verify` to another command, a pipe, or a redirect |
| Files the implementer writes through the shell | The pre-command hook denies, in the implementer's session, a heredoc fed to a script interpreter or sent to a file |
| The user name in a public repository | `koba-run` replaces the local home path in the run's evidence and in the issues it opens; `koba-merge` does not pass a branch whose changes name it |
| The app's history, from koba's records | `.koba/log/` is ignored by git; `koba-merge` and `koba / gate` do not pass a work branch that commits a record |
| Finishing while unverified | The pre-finish hook blocks it (up to 3 times) |
| main | On the remote, a ruleset requires a pull request and the checks `koba / verify` and `koba / gate`, and blocks force-pushes and deletion. Locally, permission rules deny `git merge`, pushing to main, and force-pushing |
| Outside the work folder | The sandbox. The way out (re-running without the sandbox) is closed |

## Known weaknesses

- Deny rules that match on the command string can be slipped past by writing the command differently. The remote ruleset is what protects main; on a plan where rulesets are unavailable (a private repository on GitHub Free), main is protected only locally
- A human approves by merging their own pull request. Required reviews cannot be used while the pull request's author and the approver are the same account
- The pre-edit hook only sees Edit and Write. It cannot stop rewrites done through the shell
- `verdict.json` is copied by the parent agent from the verifier's reply. There is no mechanism yet to prevent it from being altered
- The hooks and commands run on Node

## Using it in an app's repository

Once only, place the templates at the top of the app's repository.

```bash
~/projects/koba/plugins/koba/bin/koba-init
```

`koba-init` writes nothing into the app's `CLAUDE.md`: koba's working rules reach a session from the plugin, through a `SessionStart` hook, and the implementer and the verifier carry them in their definitions ([ADR 0002](docs/adr/0002-koba-things-stay-out-of-the-app-history.md)). It adds `.koba/run/` and `.koba/log/` to `.gitignore`. In an app set up by an earlier version, running it again takes out the `<!-- koba -->` section it once wrote into `CLAUDE.md`.

After that, write the verification in `.koba/verify.sh`, the worktree setup in `.koba/setup.sh`, and the CI setup in `.koba/ci-setup.sh`, and review `human_review_paths` in `.koba/config.json`. `koba-init` also places `.github/workflows/koba.yml`, a few lines that call koba's gate at the version you installed.

Once that workflow is on the default branch of a GitHub repository, set up the remote half of the gate (needs `gh`, signed in as an admin):

```bash
~/projects/koba/plugins/koba/bin/koba-init --github
```

This requires a pull request and the checks `koba / verify` and `koba / gate` on the default branch, blocks force-pushes and deletion, allows auto-merge, and deletes merged branches. Nothing has to be registered by hand.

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

## Decisions and designs

Decisions that change who decides something or what a gate lets through are kept as architecture decision records in [docs/adr/](docs/adr/README.md). A change that needs its parts explained before it is built gets a design doc in [docs/design/](docs/design/README.md). The day-to-day history stays in `CHANGELOG.md`.

## After changing koba

```bash
scripts/check.sh
```
