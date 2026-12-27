# Changelog

Each entry names the record it came from (its ID: an issue labeled `koba-record` in the app's repository, or before v0.11.0 a file in the app's `.koba/log/`).

## v0.22.0 (2026-12-27)

- `koba-run` stops in the preflight when an earlier run of the spec finished (the spec is `status: done` on the work branch) and the change on the branch, in the files the work item patch touches, is no longer that patch (koba#42, seen on kotonoha#721: spec 171 ran a second time after a human fix on its branch, and stopped only after the verifier, on a criterion that names the patch-id of the work item patch). The message names the two patch-ids and says to take the fix into the patch on the base branch (and any id the spec writes for it), or take it off the branch. A run that stopped half way is not checked. `--dry-run` checks it too. With tests; not yet seen in a run

## v0.21.0 (2026-12-27)

- `koba-run` brings back, before the agent starts, the evidence of other specs that the work branch deleted compared with the base branch (koba#42, seen on kotonoha#728: spec 172 ran a second time after a human fix, and its verifier rejected it because the clean-up of merged evidence that the first run's `koba-merge` had committed on the branch deleted spec 171's files, outside spec 172's scope). The files come back from the base branch in one commit, "Bring back the evidence of merged specs pruned on an earlier run"; the spec's own evidence is not touched, and `koba-merge` prunes again at the end. `--dry-run` does it too. With tests; not yet seen in a run
- The verifier reports a test added or changed that takes more than 40% of the runner's time limit for one test here (koba#42, seen on kotonoha#719 and kotonoha#726, records kotonoha#722: a test of spec 171 and one of spec 172 took about 1.8 s on the Mac and went past jest's 5 s default on the CI runner, after the run had passed; each needed a human fix, a spec amended on main and a second run). What confirms it: implementation pull requests whose `koba / verify` fails on a test's time limit (0 is the target)

## v0.20.0 (2026-12-27)

- The implement skill writes, before the cross-check, the evidence files that the spec names as holding the output of a criterion or a check (koba#40, seen on kotonoha#679, kotonoha#691 and kotonoha#696: specs 161, 164 and 165 named `ac2.txt`, `ac4.txt` or `e2e.txt`, the prototype had written them in its own worktree, and the run left them out, so the verifier ran the commands again or noted the gap). Each file is written from its command on the committed code; a command that cannot run here leaves a file with one line saying why. The steps after it are renumbered (the cross-check is step 8, the evidence commit step 10)
- The verifier reports a missing evidence file that a criterion names as a finding, even when it can run the command itself. What confirms it: runs whose verifier notes a missing named file (0 is the target)

## v0.19.0 (2026-12-27)

- `koba-run` keeps the summary of the baseline verification it runs on the untouched branch as `.koba/evidence/<id>/baseline.txt` (koba#38, seen on kotonoha#654: specs compare the test count after the change with the count on the merge base, e.g. spec 155 AC-5, and the evidence kept no record of the baseline, so the verifier could confirm the count only indirectly). The file holds the base branch and commit, the exit code, the test summary lines found anywhere in the output (jest's `Tests:` and `Test Suites:`, vitest's `Test Files`), and the last 20 lines; it is written before the agent starts, so the verifier reads it during the run, and committed with the run's evidence. Not written by `--dry-run`, which leaves the worktree clean, nor on a rerun, where the branch is no longer untouched (the earlier run's file stays). The verifier's definition says to read it for a criterion that compares test counts. With tests; not yet seen in a run
- `baseline.txt` is among the files that stay after the clean-up of a merged spec's evidence (`EVIDENCE_KEPT`): it is a few dozen lines at most, so it does not make the evidence grow, and the retro can still read the count next to `report.md`

## v0.18.0 (2026-12-26)

- A dependency the spec's work item patch adds is installed before the agent starts (koba#36, seen on kotonoha#635: spec 149's patch added `expo-haptics`, `.koba/setup.sh` had installed from main's lock, the spec asked for `npm ci`, and the implementer, which may not reinstall in its sandbox (kotonoha#483), stopped). After the setup, when `work-items/<id>-*.patch` (or `<id>.patch`) changes a lock file (`package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `bun.lockb`), `koba-run` applies only its lock files and `package.json` files with `git apply --include`, runs the setup again with their paths in `KOBA_DEPS_FROM_PATCH` (space-separated), and puts them back, so the implementer applies the whole patch cleanly. A setup that skips the install when the dependencies look installed has to install from the lock file when the variable is set (the template says so). Not run again when those files do not apply to the worktree or are already in it. `--dry-run` does it too. With tests; not yet seen in a run
- The spec skill, the implementer and the verifier's draft check (`koba-spec-check`) say a spec must not ask for `npm ci` for a dependency its patch adds: `koba-run` installs it

## v0.17.1 (2026-12-26)

- The record template is in `/koba:record` itself; `skills/record/template.md` is gone (koba#23, reported unconfirmed). Checked: the skill gave the agent the template's absolute path (`${CLAUDE_SKILL_DIR}` is filled in when the Skill tool loads it, in the implementer too, which has the Skill tool), but in a session started the way `koba-run` starts one (`--permission-mode acceptEdits --permission-prompts none`, run in the app), a Read of that path was denied: the plugin's folder is outside the session's working directories, and reading there needs an approval nobody is there to give (Claude Code's permissions page). Seen in two `claude -p` sessions, with and without loading the skill first; not seen in a real run
- When `koba-run` files a record, or carries a stop record into the `koba-stopped` issue, a record that leaves out a field of the template (`id`, `title`, `kind`, `factory_version`, `where`, `category`, or the section "What happened") gets a line at its end naming them. It is filed as before. What confirms it: records with that line (0 is the target)

## v0.17.0 (2026-12-26)

- `koba-run` checks a spec against the specs merged after it was approved, before the agent starts (koba#21, seen on kotonoha#145, record 2026-12-16-01: spec 033 ran again after spec 034 was merged, no code could meet both, and only the verifier found it, after a whole run). The specs are those `done` on the base branch whose file changed after the last commit that changed the spec (its approval or an amendment). When there are any, the verifier reads them together in the worktree, which holds the base branch, and ends its reply with `Conflicts: none` or `Conflicts: found`. Anything but `none` (a conflict, no answer, a check that did not finish) stops the run in the preflight, with the findings in the `koba-stopped` issue; the owner amends the spec and approves it again, which also ends the check for it. A `none` only lets the run start: verification and the cross-check of the evidence still decide the merge. `--dry-run` names the specs and starts no agent. This also runs for the second and later specs of a queue, which were approved before the ones ahead of them were merged. With tests, against a stand-in for Claude Code; not yet seen in a run
- `koba-spec-check` starts the verifier through the same function (`askVerifier` in `lib.mjs`); its behavior does not change

## v0.16.1 (2026-12-26)

- `koba-merge` reads the lists of a spec's front matter (`human_check`, `irreversible`, `issues`) when they are written over several lines: as a YAML block list (`- item` on a line of its own) or as a flow list whose `[` and `]` are on different lines (koba#22). Only the one-line form was read, and a spec with a block-list `human_check` was reported as "the spec does not say whether a human has to look"; kotonoha wrote every list on one line to avoid it. A field with no items, empty items or a list not closed before the next field is still read as not saying, so that nothing is merged unseen by mistake. With tests for both forms

## v0.16.0 (2026-12-26)

- New command `koba-follow-ups`: prints a draft work item that gathers the open `koba-follow-up` issues of the app, their points not yet checked, issue by issue (oldest first), and the `issues: [...]` line for the spec; it names the issues whose points are all checked, which only need closing. Nothing gathered the follow-ups `koba-merge` opens, and the owner's operator wrote the same "test follow-ups" work item by hand at least five times in kotonoha (work items 016/017, 021, 024, 106, 114; koba#20, 12 open issues when it was filed). Closing needs nothing new: the spec's `issues` field already puts `Closes #N` in its pull request (v0.9.1). The command reads only. Run on kotonoha: 3 points in 2 issues (#489, #498). What confirms it: work items for follow-ups written without the command (0 is the target), and open follow-up issues older than the latest follow-ups spec
- Not done from koba#20: telling which points touch files an open spec is changing, and a count of waiting follow-ups in `koba-sync` and `koba-run` (the issue's open question)

## v0.15.0 (2026-12-26)

- Merging the base branch into a work branch after the verifier's check no longer fails the gate (koba#25, seen on kotonoha#416: five E2E files main had changed were reported as "changes after the verifier's check"). `koba-merge` and `koba / gate` count a file only when the work branch's own change to it, against the common ancestor with the base branch, differs from what it was at the check. A file only main changed, and a file both changed whose own lines the merge left alone, do not count; a conflict resolved by changing the branch's lines does, and so does any later change the branch makes. Verification runs again on the merged state as before. This loosens the gate: [ADR 0003](docs/adr/0003-merging-the-base-after-the-check.md). It applies to an app once its workflow is pinned to v0.15.0
- Not done here: telling apart, on the gate's page, the hard-to-undo warning (which a human's merge settles) from the reasons the gate fails (koba#25's third point)

## v0.14.0 (2026-12-26)

Retro of the six open records in kotonoha (kotonoha#230, #288, #396, #483, #491, #493; all from koba v0.11.0). By category: verification 2, boundary 1, environment 1, app-specific 2. Stops: spec 116 once, spec 118 twice; escaped: specs 052, 069, 092. Two causes came twice: a rerun that read old files (the earlier run's summary in specs 116 and 118; the old patch in spec 118), and a fixed patch that did not pass the type check (spec 118).

- `koba-run` brings the base branch into an existing work branch whenever the base branch has commits the work branch lacks, not only when the spec changed, and stops in the preflight when the worktree holds uncommitted changes from an earlier run. Spec 118 ran again on the old copy of the patch its spec applies, after the patch was fixed on main, and stopped on the same error (kotonoha#493). A decision rule in the launcher, with a test. What confirms it: reruns that stop for the same reason after the cause was fixed on the base branch (1 in spec 118; 0 is the target)
- `koba-run` takes the earlier run's `run.json` and `run.md` out of the branch, in a commit of its own, before the agent starts. In the reruns of specs 116 and 118 the verifier read the stopped run's summary as evidence and flagged the contradiction, and the evidence of spec 116 carried it (kotonoha#483, kotonoha#493; follow-up kotonoha#495). With a test. What confirms it: follow-ups about a stale `run.md` (1 in spec 118; 0 is the target)
- New hook: in the implementer's session, a Bash call that feeds a heredoc to a script interpreter (`python3 - <<'EOF'`) or sends it to a file (`cat > f <<'EOF'`, `tee f <<EOF`) is denied. The instruction has been in the implementer's definition since v0.7.2 and in the hand-off, and the implementer changed a test with a Python heredoc anyway (kotonoha#396), as it had appended tests with a heredoc in spec 040 (kotonoha#175, filed as koba#24). Other sessions, and heredocs given to a command as input (`git commit -F - <<'EOF'`), are left alone. The session is told by the hook input's `agent_type`; seen in a test only, not yet in a run. What confirms it: implementer reports of files written through the shell (1 each in specs 040 and 092; 0 is the target)
- The verifier checks that each concrete value in a criterion (a word, a count, a time) agrees with the example input it names and with the spec's changes, and does not mark a criterion met on a test that follows the changes rather than its literal value; the draft check reports the same. A criterion of spec 052 named the wrong word and was marked met without a word (kotonoha#230). A rule for the second reader; a hook cannot read a criterion. What confirms it: slips in criteria found after the verifier's pass (1 in spec 052; 0 is the target)
- The implementer does not reinstall the dependencies from scratch (`.koba/setup.sh` installs them outside the sandbox), and the spec skill does not let a criterion ask for a reinstall. Spec 116 asked for a check "after `npm ci`", the implementer ran it in the sandbox, it was stopped half way and left `node_modules` broken (kotonoha#483). Wording only: which command reinstalls is the app's. What confirms it: `environment` stops from a reinstall (1 in spec 116; 0 is the target)
- Not adopted: checking that each changed hunk sits in a test the spec names (kotonoha#288). The orchestrator caught the change in the wrong test before the verifier, whose checks 1 and 2 (the named test exists and checks what the criterion asks) would have caught it next; a hunk-to-name check needs specs to name functions in a form a script can match
- Not fed back to koba: a spec whose change is a fixed patch was approved without running the type check on it against the base branch (kotonoha#491, #493). The patches in `work-items/` are kotonoha's way of working: the check before approval belongs in its `CLAUDE.md` or its work-item steps. The patch was fixed in kotonoha#492
- From the evidence of kotonoha (147 `merge.json`): 32 had `would_auto` true. Auto-merge is still off there, so none was merged by the factory

## v0.13.0 (2026-12-26)

The evidence of merged specs stops piling up in the app's tree (koba#26, asked for by the owner: in kotonoha, `.koba/evidence/` was 53 MB in 1,325 files, 49 MB of it screenshots of specs merged long ago). [Design 0002](docs/design/0002-evidence-size.md). History is not rewritten.

- `koba-merge`, once the conditions are met, removes from the tree the evidence files of the specs that are `done` on the base branch, apart from the files decisions are made from (`report.md`, `verdict.json`, `result.json`, `merge.json`, `run.json`, `run.md`), and commits that on the work branch as its own commit. The spec of the branch, specs not done and folders with no spec are left alone. Removing them is a change the gate already allows (`.koba/evidence/**` is in `verify_exempt` by default). A failure is printed and does not stop the merge. `prune_evidence: false` in `.koba/config.json` turns it off
- New command `koba-prune [--dry-run]`: the same removal, on a branch of its own, for the evidence gathered before. It refuses to run on the base branch and does not push. On kotonoha's main, `--dry-run` lists 435 files, 49.3 MB (not run for real)
- What does not change: the gate's conditions, and what it reads. An old pull request's screenshots still show, because they point at its own commit. A full clone stays the same size (the history keeps the files); the checkout and CI's checkout get smaller
- Not adopted: evidence in CI artifacts or ignored by git (the gate reads it from the branch, and a pull request cannot show an artifact as an image), and a check on the size of a screenshot (three files of one app; how screenshots are taken is in the app's `verify.sh`)

## v0.12.0 (2026-12-26)

The pull request of a spec holds only what a human reads to decide the merge (koba#27, asked for by the owner: the evidence page was the whole body, and the points for the owner were lost under the cross-check table and the verifier's findings). Content is kept; its place changes.

- `koba-merge` builds the body from the files (`pullRequestSummary` in `lib.mjs`): what changes (the first paragraph of the spec's purpose, and a link to the approved spec), "For a human to check" (the section of the evidence page, or the spec's `human_check`), "Decisions for a human" (the lead of each item of the approved spec, one line each, with a link for the reasons), "Hard to undo" (the spec's `irreversible` and the paths that need approval), the screenshots, and "Verification" (the results, how it is merged, the run's figures and permission denials, the number of follow-ups). A section that says "None" is left out
- The cross-check of each criterion, the files touched and the verifier's findings stay on the evidence page (`report.md`); the body links it and the other evidence files (`verify.log`, `result.json`, `run.json`, `merge.json`) at the pushed commit. The `human_check` items are no longer listed a second time under the merge line. Seen on kotonoha spec 146 (kotonoha#618): the body would go from about 6,400 to about 2,300 characters
- The spec template puts "Decisions for a human" right after the purpose, and the spec skill asks for each decision to start with its point in bold, which is the line the pull request shows. The verify skill says that the pull request copies "Things for a human to check" and "Screenshots" by their headings
- Not changed: the evidence page's format and what the verifier writes; the gate's conditions

## v0.11.0 (2026-12-14)

What belongs to koba stops producing changes in the app's git repository ([ADR 0002](docs/adr/0002-koba-things-stay-out-of-the-app-history.md)). Asked for by the owner; no record.

- Records are issues labeled `koba-record` in the app's repository, not files in its git. In a run the agent still writes the record in `.koba/log/`, now ignored by git (the stop-gate finds it by its time, as before); `koba-run` files each one as an issue when the run ends, with the local home path replaced, and removes the file. A `kind: stopped` record goes into the `koba-stopped` issue, which is then labeled `koba-record` too: one stop, one issue, closed by the retro. A record whose issue cannot be opened (no remote, no `gh`, `KOBA_ISSUES=0`, an error) stays a file in `.koba/log/` of the main checkout, and `koba-sync` keeps one it finds in a finished worktree there. Tested with a stand-in for `gh`; not yet seen against GitHub
- `/koba:record` outside a run opens the issue with `gh`, or keeps the file. The record template moved into the skill (`skills/record/template.md`), with a `title` field and no `status`. `/koba:retro` reads the open issues and closes each with a comment (the koba version that adopted it, or why not), instead of editing `status:`
- The "open records" line of `koba-sync` and `koba-run` counts the open `koba-record` issues and the record files not filed yet. It says so when the issues cannot be read, and does not fail
- koba's working rules left the app's `CLAUDE.md`: they are in `plugins/koba/rules.md`, given to sessions in a koba project by a new `SessionStart` hook, and the implementer and the verifier carry theirs in their definitions. `koba-init` no longer writes into `CLAUDE.md`; run again in an app set up by an earlier version, it removes the `<!-- koba -->` section. It also adds `.koba/log/` to `.gitignore`
- New gate condition: `koba-merge` and `koba / gate` do not pass a work branch that adds or changes a file under `.koba/log/` (only `git add -f` can put one there now). Removing old records from git passes. This tightens the gate; it applies to an app once its workflow is pinned to v0.11.0
- Not changed: `.koba/evidence/` stays in git, because the remote gate reads it from the branch

## v0.10.3 (2026-12-14)

Retro after specs 019 to 024 (kotonoha records 2026-12-13-02, 2026-12-13-03, 2026-12-13-04). One stop in six runs: spec 021 asked for the summary line "193 passed", and the base branch had 205 tests by the time it ran, because another pull request was merged a minute after the spec's last commit. The spec was amended and run again (kotonoha#88, kotonoha#89).

- The verifier's check of a draft spec reports a criterion that fixes a figure the spec does not own and that other work on the base branch changes (the total number of tests in a summary line, a count of files), and says how to write it against the base branch. The spec skill says the same to the author. A verification step with a second reader, and the wording that goes with it; a hook or lint cannot tell such a figure from one the spec owns. Seen for real: `koba-spec-check 021` on the spec as it was approved (kotonoha 09525d0) reported AC-14 under the new heading, with the count on the base branch. What confirms it: the number of runs that stop on an out-of-date figure (1 in spec 021; 0 is the target)
- Not adopted: checking the figures of a spec again when its pull request is merged (the record's other proposal). The remote gate would have to know which figures in a spec depend on the base branch, and a figure written against the base branch needs no second check
- Not fed back to koba: `npx expo install` cannot reach its host from the implementer's sandbox (records 2026-12-13-02 and 2026-12-13-04, the same cause twice). The command and its fallback belong to one framework, so they go in the app's `CLAUDE.md`. Both runs went on with the fallback and neither stopped. What a spec must say about a fallback is already in the spec skill (v0.6)

## v0.10.2 (2026-12-13)

- Fixed: koba left files in the system's temporary folder. The tests of koba left about a hundred folders a run (scripts and git repositories; some 4,700 had gathered on the owner's machine), and the machine's malware scanner asked the owner about one of them (reported by the owner; no record). `koba-merge` and the issue reporting each left the body file of every pull request and issue they opened. The tests now write under one folder and remove it when they end; the commands remove a body file after the call. Seen for real: the count of `koba-*` folders is the same before and after a run of the tests

## v0.10.1 (2026-12-13)

- Fixed: a point in `human_check` that ends with a word in quotation marks lost its last mark, in the pull request's "Run" section and in `merge.json` (seen on kotonoha#69: `the table "The chunks`; no record). Quotation marks are taken off an item only when they enclose the whole of it. No merge decision changes

## v0.10.0 (2026-12-13)

- New command `koba-spec-check <spec ID or path>`: starts the verifier on a spec and prints its list of findings, from any shell. The cross-check before approval (v0.8.0) could only be called inside a session with the plugin loaded. Spec 015 was written outside one and read by a general-purpose reader instead; it reported one part of a conflict with the project's E2E rule, the author fixed that part, and the verifier rejected the run on the rest (kotonoha record 2026-12-13-01; kotonoha#67). A verification step made reachable, not new wording: the verifier's instructions are unchanged. Run against spec 015 as it was approved, the command reported the criterion the run was rejected for, with the fix that was later merged (kotonoha#68). It reports and decides nothing: its exit code says whether the check ran, not what it found. What confirms it: the number of runs the verifier rejects for a conflict with the project's testing rules (1 in spec 006, 1 in spec 015; 0 is the target)
- The run's own proposal (have the pre-approval check flag an E2E criterion that asserts a state with a fixed lifetime) was already in place since v0.8.0; the check was not run. Not adopted: refusing to run a spec that has no recorded cross-check. It would be a new gate condition resting on an agent's report, and one occurrence

## v0.9.2 (2026-12-13)

- Fixed: a point in `human_check` that holds a comma inside brackets or quotation marks was cut into several, in the pull request's "Run" section and in `merge.json` (seen on kotonoha#65, where one point was shown as three; no record). The count of points decides nothing beyond "empty or not", so no merge decision changes

## v0.9.1 (2026-12-12)

- New spec field `issues`: the numbers of the issues the spec resolves. `koba-merge` reads it from the spec on the base branch and ends the pull request body with one `Closes #N` line for each, so that merging the pull request closes them. Until now the body named no issue, and the owner closed each by hand after the merge (seen on kotonoha#51, which left kotonoha#46 open; asked for by the owner; no record). The spec skill fills the field. A spec without it behaves as before. Tested with a stand-in for `gh`; not yet seen against GitHub

## v0.9.0 (2026-12-12)

The owner follows the work on the remote, through issues and pull requests ([ADR 0001](docs/adr/0001-the-owner-follows-the-work-on-the-remote.md); how it is built: [design 0001](docs/design/0001-what-reaches-the-owner.md)). Asked for by the owner (koba#11) after the queue of specs 008 to 010, where a stop, the run's figures and the verifier's leftover points each reached the owner only through the terminal or chat (kotonoha record 2026-12-12-01; kotonoha#36).

- `koba-run` opens an issue (`koba-stopped`) when a run does not reach a pull request, and when the preflight fails on a real run: the reasons, the stop record the run wrote, the run's last message, how to go on. A second stop of the same spec adds a comment. Tested with a stand-in for `gh`; not yet seen against GitHub
- The pull request body ends with a "Run" section: cost, turns, time, permission denials with their commands, and how it is merged or what it waits for
- The verifier lists "Follow-ups" (points that do not block the merge), the verify skill copies them to `verdict.json`, and `koba-merge` opens one issue per spec (`koba-follow-up`) with the pull request. What confirms it: the number of follow-ups collected by hand after a merge (7 after specs 008 to 010; 0 is the target)
- New spec field `human_check`: what a human has to look at before the merge. `would_auto` now also needs it to be an empty list on the base branch; a spec without the field waits for a human. This tightens auto-merge, which is still off by default. A pull request the factory merges by itself gets the label `merged-by-koba`. The spec skill fills the field and shows it at approval; the verifier reports an empty list on a draft that changes what a user sees. What confirms it: reverts of pull requests labeled `merged-by-koba` (none yet; auto-merge has not been on)
- New gate condition: `koba-merge` does not pass a branch whose changes name the local home path. `run.json` was already redacted; the evidence page and the code were checked by hand before each push to a public repository. No record
- `KOBA_ISSUES=0` turns the issues off
- New: `docs/adr/` and `docs/design/`, with the outline of Google Cloud's ADR overview and of "Design Docs at Google" (koba#10). An ADR is written when a decision changes who decides, what a gate lets through, or turns down an alternative likely to return; everything else stays a line here. The retro skill writes one with the change. Earlier decisions are not written up after the fact. For koba itself only: no template is placed in apps
- Not done: taking requests from issues, or starting work from a label or a comment (set aside by the owner). Counting permission denials in the gate (ADR 0001)

## v0.8.1 (2026-12-12)

Retro after the first queue, specs 008 to 010 (kotonoha record 2026-12-12-01). Spec 009 stopped at verification overnight: the machine went to sleep under the run (lid closed, 01:37 to 09:42), and before that the implementer had run `cd <worktree>; koba-verify 009`, which ran inside the sandbox and failed at the simulator in 4 seconds. Awake, the same tree passed in 3 minutes.

- New hook: a Bash call that joins `koba-verify` to another command, a pipe, or a redirect is denied, with the way to run it. The instruction to run it alone has been in the implementer and the implement skill since v0.6; it was broken once in the three runs of this queue. A decision rule in a hook, with a test. What confirms it: runs whose `verify.log` holds a sandbox failure (1 of 3 here; 0 is the target)
- `koba-verify` prints a line when it starts and writes `result.json` with `stage: "starting"` before the script runs, then `stage: "finished"`. The stopped run could not tell "never started" from "a long E2E": no output, and the result file of the run before. From the run's draft retro
- `koba-run` holds off idle sleep on macOS while a run is going (`caffeinate -i`, tied to its own process; `KOBA_KEEP_AWAKE=0` turns it off). A closed lid still sleeps, which is what happened here: the README says to keep it open. Not tested by machine (it would need a machine that sleeps)
- Fixed: the pull request body showed the evidence page's screenshots by file name, which a pull request does not resolve, and at full width. `koba-merge` now points each at the commit and shows it 240 wide. The files are not resized. Reported by the owner on kotonoha#31; no record
- Not adopted: telling the implementer not to run `koba-verify` at all, proposed by the run's draft retro on the ground that its run is always sandboxed. The transcripts say otherwise: the implementer's own `koba-verify` passed in specs 008 and 010. The failing call was the joined one

## v0.8.0 (2026-12-12)

- New: `koba-run` takes several spec IDs and runs them one after another. Each starts after the pull request of the one before it is merged on the remote, so it builds on that work. All specs must be approved before the queue starts; the merge between two specs stays the human's approval (or the remote's auto-merge), and the queue merges nothing itself. It stops and names what it did not run when a run does not reach a pull request, a pull request is closed, or no merge arrives in time. Asked for by the owner: with one spec per run, a human had to come back to the terminal after every merge. No record. What to watch: how many specs a queue gets through before it stops, and why it stops
- Not done: running two specs at the same time. Specs that touch the same files conflict, and the E2E of the app uses one named simulator

## v0.7.3 (2026-12-11)

Retro after spec 006 (kotonoha record 2026-12-11-02). Spec 006 was approved with a criterion that asked an E2E flow for a screenshot of a state that lasts 5 seconds, against the project's testing rule. The verifier caught it, after a whole run. The spec was amended, and the second run needed a merge by hand.

- The spec skill has the draft cross-checked by the verifier before it is offered for approval, and the verifier has a mode for a draft spec with no evidence. The wording added in v0.7.0 ("read `CLAUDE.md` first") did not prevent the same mistake a second time (records 2026-12-09-04 and 2026-12-11-02), so this is a step with a second reader, not more wording for the author. A verification step. What confirms it: the number of runs the verifier rejects for a conflict with the project's testing rules (1 in spec 006; 0 is the target)
- The spec skill goes through the work item's decisions one by one: each gets a criterion or goes out of scope. In spec 006 the work item named a button color and no criterion did; the first run left the old color. An instruction
- `koba-run` brings the base branch into an existing work branch when the spec on the base branch differs from the one in the worktree, and stops in the preflight when the worktree has uncommitted changes or the merge does not apply. Before, the agent read the old spec in the worktree while the gate read the amended one. A decision rule in the launcher, with a test

## v0.7.2 (2026-12-11)

Retro after spec 005 (kotonoha record 2026-12-11-01).

- The implement skill and the implementer are told to write files with the Edit and Write tools, not through the shell. In spec 005, heredocs holding source code were denied by the permission check in two separate runs; in one of them the implementer stopped, and the verifier could not run a check it wanted. This is a fact about the environment, not a step of a process. An instruction. What confirms it: the number of `permission_denials` in `run.json` (at least 1 in each run of spec 005; 0 is the target)
- Not adopted: a new `koba-mutate` command for the verifier, proposed by the run's draft retro. One occurrence; the verifier can try a mutation with the shell it has
- The other half of the record (a testing library that ignores a press on an unmounted element) is the app's: it goes to the app's `CLAUDE.md`

## v0.7.1 (2026-12-11)

- Fixed: `run.json` kept the local user name. `koba-run` replaces the home path in the evidence, but not the form with dashes for slashes, which Claude Code uses in the names of its working folders (`/private/tmp/claude-NNN/-Users-name-projects-app/...`); those appear in the commands of permission denials. Both forms are replaced now. Found by reading the diff before pushing kotonoha#17; no record was written for it. Evidence already committed by earlier runs is not rewritten

## v0.7.0 (2026-12-09)

Retro after the first `after-merge` run (kotonoha record 2026-12-09-04), and a gap in how a retro starts.

- Nothing started a retro: the skill said it runs "when 2 records of the same kind have accumulated", and nothing counted. It ran when a human remembered to ask. `koba-sync` and `koba-run` now end by printing the open records and naming `/koba:retro`; `koba-sync` reads them from the base branch on the remote, whatever is checked out. `/koba:implement` ends its report with a draft retro for the records its run wrote. The retro itself is unchanged: proposals, and a human approves each change to koba
- An acceptance criterion asked an E2E flow for something the project's own testing rules ruled out (a screenshot that depended on timing). The implementer followed the criterion, the verifier passed it, and the flow failed on a slower machine after the merge (record 04). The verifier now checks criteria and tests against the testing rules in the project's `CLAUDE.md` and reports conflicts under their own heading; the spec skill asks for `CLAUDE.md` to be read before the criteria are written. Instructions and a verifier rule, not a hook

## v0.6.0 (2026-12-09)

Retro after spec 004, the first cycle on a native app (kotonoha records 2026-12-09-01, 02, 03).

- The reusable workflow gains an optional third job, `after-merge` (`after-merge-runs-on`, `after-merge-timeout-minutes`): after a push to the base branch it runs the verification again on another runner, with `KOBA_STAGE=after-merge`, and keeps the evidence as an artifact. It is for checks too slow or too unreliable to block every pull request: on a macOS runner the iOS check took 16 to 19 minutes and two of three runs failed for reasons outside the app (record 01). It is not a required check: a failure is noticed after the merge, not before
- A spec's instruction that depends on a condition ("if X cannot be done, do Y and write a record") was followed halfway: the fallback was taken without trying X, and no record was written until the verifier noticed (record 02). The implementer is told to try the condition and report each such instruction; the verifier checks them as a rule and reports them under their own heading; the spec skill asks for the evidence to be named. Instructions and a verifier rule, not a hook
- The implementer writes a record when it repairs the environment by hand to get verification through. In spec 004 it deleted and regenerated a stale `ios/` project, and only mentioned it in its report; the cause was found later from the transcript (record 03). An instruction
- The reason given for running `koba-verify` alone named only a browser; it now says "a browser, a simulator, or the like". koba does not know what an app's verification starts
- New record kind `note`, for a record that a spec asks for when work did not stop. The stop gate does not count it: until now any record newer than the changes let an agent finish without verification, which a note must not do

## v0.5.0 (2026-12-09)

The first app that is not a web app: kotonoha moves to native apps built with Expo, verified on an iOS simulator (kotonoha decision 001).

- The reusable workflow takes `verify-runs-on` (default `ubuntu-latest`) and `verify-timeout-minutes` (default 20), so that the verify job can run on a macOS runner. The gate job stays on Linux

## v0.4.1 (2026-12-08)

Retro after spec 003, the first cycle through the remote gate (kotonoha records 2026-12-08-10, 11, 12).

- New `koba-sync`: after a pull request is merged on GitHub, it fast-forwards the local base branch and removes the worktrees and local `koba/*` branches whose work is merged. Until now only the next `koba-run` did this, so after the last spec of a session a human cleaned up by hand (record 10). `koba-run` and `koba-sync` share the code. Work with uncommitted changes, or not yet merged, is never removed
- `koba-merge` names `koba-sync` when it stops to wait for a human
- `result.json` gains `uncommitted`: the files that were part of the verified working tree but not of `head`. `head` alone was read as "the commit that was verified", which is wrong whenever verification runs before the commit (record 11). The verify skill asks for the code to be committed before the cross-check
- The implement skill asks the agent to read the commit-message rules in CLAUDE.md before its first commit, instead of amending afterwards (record 12). This is an instruction, not an enforced rule

## v0.4.0 (2026-12-08)

The merge gate moves to the remote, so that a pull request is where a human approves and main is protected by GitHub rather than by local rules (the owner's decision after spec 002; kotonoha record 2026-12-08-09).

- `koba-merge` no longer merges locally when there is a remote. It checks the conditions, marks the spec `done` on the work branch, pushes, and opens the pull request. `--approve` merges the pull request, `--reject` closes it and reopens the spec; with auto-merge on, a low-risk change is set to merge when the checks pass
- New `koba-gate` (`scripts/gate.mjs`), the remote half of the gate, run in CI: the spec is approved on the base branch, the verifier passed it and nothing changed after, and the work branch did not change the files that decide pass/fail. Rules and approval are read from the base branch
- New reusable workflow `.github/workflows/koba.yml` with the jobs `verify` and `gate`. `koba-init` places a caller pinned to the installed version, and `.koba/ci-setup.sh`
- `koba-init --github` sets the ruleset (pull request and the two checks required, no force-push, no deletion), allows auto-merge, and deletes merged branches
- `koba-run` brings the local base branch up to date from the remote, removes worktrees whose work is merged, refuses to start when the local base has commits that did not go through the remote, checks that `gh` is signed in, and reopens a spec that was marked done on a branch that was not merged
- A blocked run pushes its branch without opening a pull request
- Without a remote, or with `KOBA_OFFLINE=1`, the behaviour is as before: `koba-merge` merges locally

## v0.3.1 (2026-12-08)

After the first clean run (kotonoha record 2026-12-08-08: three things a human still did by hand after spec 002 merged).

- `koba-merge` marks the spec `done` in the base branch after a merge, so that a merged spec cannot be run again
- `koba-merge` pushes the work branch before merging, so that the PR shows exactly what is merged, including the gate's last evidence commit
- `koba-merge` removes the worktree and deletes the local and remote work branches after a merge

## v0.3.0 (2026-12-08)

First retro (kotonoha records 2026-12-08-01, 03, 04, 05, 06, 07: six `environment` stops in one work item).

- `koba-run` runs a preflight before starting Claude Code and stops with exit code 2 if the run could not reach the merge gate: commit identity, `.koba/verify.sh`, the `claude` command, the remote, and a baseline verification on the untouched branch (records 01, 03, 04)
- `koba-run` itself runs the merge gate after the agent finishes, commits the run's own evidence first, then pushes the work branch and opens a PR. The agent no longer does these (record 07). `koba-run` exits with the gate's exit code
- `koba-merge` pushes the base branch to `origin` after a merge
- `koba-run` passes the permission for `koba-verify` on the command line; `koba-verify` runs outside the sandbox (`sandbox.excludedCommands`) and must be run alone (records 04, 05)
- record skill: find the cause of a refusal before writing, and write one record per cause (records 03, 06)
- implement skill: name files in `git add` (record 03)
- Fixed: the first character of a changed file's path was dropped in `result.json` (found in record 04's run)
- `KOBA_OFFLINE=1` skips the remote check and the pushes

Also in this version: the base language changed to English (the owner's decision; no record ID).

- `koba-run` replaces the local home path with `~` in `run.json` and `run.md` (the path contains the user name; evidence is committed)
- Repository content (docs, skills, agents, templates, code comments, console and error messages, test names, commit messages written by `koba-merge`) is now in English. The `blockers` and `waiting_for` text in `merge.json` is English too
- Added `README.ja.md`, the Japanese version of the README
- Added a language policy to `CLAUDE.md` and the `CLAUDE.fragment.md` template
- Renamed the `where` values in records: 仕様 → `spec`, 実装 → `implement`, 検証 → `verify`, 証拠 → `evidence`, コミット → `commit`, その他 → `other`
- Renamed the `category` values in records: 指示不足 → `instructions`, 検証不足 → `verification`, 境界違反 → `boundary`, 環境 → `environment`, アプリ固有 → `app-specific`
- Section headings in the record, spec, and evidence page templates are now in English

## v0.2.0 (2026-12-08)

Rebuilt on the assumption that no human is present (kotonoha records 2026-12-08-01, 2026-12-08-02).

- Removed "ask a human to confirm" from the pre-edit hook. It returns only "deny"
- Hard-to-undo changes are not stopped at edit time. `koba-verify` classifies "is human approval required", and the merge gate waits
- Added the merge gate `koba-merge`. It checks the re-run of verification, the verifier's verdict, whether anything changed after the verdict, and the risk classification. Auto-merge starts off, and "would it have passed if it had been on" is kept in the evidence
- Added `koba-run`, which runs one item inside a worktree. Operations that need confirmation are refused without waiting
- Added `.claude/settings.json` to the templates. It enables the sandbox, closes the way out of it, and allows the shell broadly inside it. `git merge`, pushing to main, force-pushing, and `koba-merge --approve` are denied
- No role can change the files that decide pass/fail (the verification settings, `.claude/settings.json`)

## v0.1.0 (2026-12-08)

The first version (not committed).

- Skills: spec, implement, verify, record, retro
- Roles: implementer, verifier
- Hooks: guard, stop-gate
- Commands: `koba-verify`, `koba-init`
