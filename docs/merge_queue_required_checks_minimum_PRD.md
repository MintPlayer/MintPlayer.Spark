# The required checks are the merge queue's minimum (#809)

Issue: [#809](https://github.com/MintPlayer/MintPlayer.Spark/issues/809), "Merge queue seems to wait for an irrelevant
check". This file is both the PRD and the plan: spikes (§2), options (§3), decisions (§4), milestones (§5), log (§6).
It narrows `docs/coverage_merge_queue_PRD.md` O12 and D45; the rest of the queue's gate is unchanged.

## 1. The problem

The CodeCoverage merge queue rebases a pull request, pushes the result (the *final commit*) and waits for its checks.
On top of every check that reports and every required check, it waits for an **expected minimum**: every check that
had reported on the queued head (O12, D45, `MergeQueueEngine` at enqueue). D45 assumed those checks are the pull
request's own CI, which the queue's push runs again. That is only true of checks a push starts. A check started by
anything else never reports on the final commit, and the queue waits for it until `checks.timeout` (60 minutes) and
then removes the pull request.

On #807 (2026-12-08, UTC) it was the App's own `PR title` check:

| Time | What happened |
| --- | --- |
| 20:34:09 | `d285d7a52` committed, the last push |
| 20:34:31 | `PR title` posted on `d285d7a52`, because the description was edited after the push |
| 20:37:18 | `/queue` |
| 20:37:43 | the queue force-pushes `0057b84ce` (the final commit) |
| 20:50:48 | the last other check (`pull-request`) completes on `0057b84ce` |
| 20:55:13 | the bot's stuck comment: "`PR title`: reported on the queued head" |
| 20:55:42 | the owner renames the pull request by hand |
| 20:55:49 | title correction posts `PR title` on `0057b84ce` |
| 20:57:48 | merged |

Without the rename the queue would have removed #807 an hour after its push. Every required check (`pull-request`,
`coverage/patch`, `coverage/project`) had passed at 20:50:48.

The owner asked for a fix that does not depend on check names (2026-12-08): "The solution should be generic. Other
developers in other repos/organizations may encounter similar issues, but the check names will be different".

## 2. Spikes

### S1. How often the wait got stuck, and on what

- **Method:** the bot's issue comments on Spark since 2026-10-15 were read, keeping those that name a check that
  "haven't reported" (the stuck comment).
- **Result:** one, on #807, naming only `PR title`.
- **The force pushes:** of the 40 last merged pull requests, the queue force-pushed #807 and #702. Neither left a name
  missing on the final commit by the time it merged; #807 only because of the hand rename.
- **Conclusion:** the defect is rare on Spark, but it costs an hour and an eviction each time, and nothing in the
  pull request is wrong.

### S2. Which checks a push posts again

The App's own check runs (read in `GitHubEventsRecipient` and each check's recipient, 2026-12-08):

| Check | Posted again by a push? | Why |
| --- | --- | --- |
| `PR size`, `Backport targets`, `Line policy` | yes | raised from `synchronize`, whoever pushed (`GitHubEventsRecipient.cs:477-501`) |
| `coverage/patch`, `coverage/project` | when CI uploads on the commit | `PublishFeedbackRecipient` finalizes an uploaded build |
| `PR title` | **no** | only `opened`, `reopened`, a human edit of the title or body, or a click on its buttons (D14, #693 D12) |
| `Merge queue` | ignored | the gate never waits for its own check (D41) |

Spark's workflows are all `pull_request` with the default types, so a push starts every one of them (no `types:`,
`workflow_run`, `pull_request_target` or `pull_request_review` trigger). In Spark, `PR title` is therefore the only
source. In other repositories the names differ: a workflow on `labeled` or `edited`, a check another App posts on a
review, or an external CI started by hand all report on a head without coming back on the queue's commit.

### S3. What else holds the gate for a check that has not started yet

The expected minimum's purpose was catching a workflow that has not started yet (D41). Three other things do it too:

- **Required checks:** `CheckGate` waits for every one until it reports (`CheckGate.cs:102`).
- **GitHub Actions suites with no runs yet (D119):** an Actions suite is created seconds after the push, before any
  job, and keeps the gate pending until its runs report.
- **Anything still running:** a run that is not complete keeps the gate pending.

**GitHub's own merge queue waits for the required checks** and nothing else: "A merge queue will wait for required
checks to be reported before it can proceed with merging"
([Managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)).

**Dropping a missing expected name after a delay** was rejected by #714 (C5, Dec9 in
`docs/merge_queue_required_check_renames_PRD.md`). External statuses and `workflow_run` workflows report late, so a
time-based drop would merge without them. Dec9 drops a name only under four conditions, the first being that the base
changed its workflows.

### S4. The code

- **The only place the minimum is computed:** `BeginRun`, at enqueue (`MergeQueueEngine.cs:565-573`). A retarget
  evicts and asks for a new `/queue`, and a base move restarts the run without computing it again.
- **The queued head is read once,** and the same read records the repository's known checks (`RecordReportedChecksAsync`,
  the exclusion pickers' source, §11 D109). That read stays.
- **Readers:** the gate (`MergeQueueEngine.cs:814`, `:1788`, `:1914`), the stuck handling (`StuckAsync`, `MissingChecks`,
  Dec9's drop) and the check renderer.
  - With an empty minimum, nothing needs a change.
  - Every "reported on the queued head" text appears only for an expected name, so it is now reached only on a branch
    that requires nothing.
- **Where the required checks come from:** `GetBranchRulesAsync` reads both rulesets and classic branch protection. A
  ruleset that cannot be read refuses the enqueue (`bypass`, Unknown), so "nothing required" is never a read failure.
- **Reading them needs no GitHub merge queue (the owner's question, 2026-12-08).**
  - **The endpoint:** `GET repos/{owner}/{repo}/rules/branches/{branch}` (`GitHubForgeMergeQueue.cs:128`). It returns
    every active rule of the branch, and the queue takes the `required_status_checks` rule's checks from it
    (`:146-151`). Classic protection is read next (`:161`).
  - **Spark's `master`, read on 2026-12-08:** `deletion, non_fast_forward, update, pull_request, required_status_checks`.
    It has no `merge_queue` rule, and the required checks are `pull-request`, `coverage/patch` and `coverage/project`.
  - **GitHub's own queue is in fact refused:** a branch that has the `merge_queue` rule is turned away
    (`HasNativeMergeQueue`, `MergeQueueEngine.cs:542`).
  - **Production evidence:** in #714, Spark's queued pull requests waited the full 60 minutes on two checks that a
    ruleset still required under their old names.
- **What the check run says about it:** nothing. #807's queue check listed only "Checks not waited for: none". The
  required checks it waited for were not on it (D5).

## 3. Options

1. **The required checks are the minimum** whenever the base requires one. The owner's option 1: one summary job that
   depends on everything else is the one check the queue looks for. **Chosen (D1).**
2. **A list, per account and repository, of names not carried over from the queued head.** Rejected:
   - It is reactive. Each name is found only after an hour's wait and an eviction.
   - Every new event-started check needs another entry, under names that differ per repository.
   - The required checks already say the same thing, in the place GitHub enforces it.
3. **A list of required checks kept in CodeCoverage.** Rejected:
   - It duplicates the rulesets, which GitHub enforces at the merge anyway.
   - Two lists drift. #714 was that drift: renamed jobs a ruleset still required.
4. **Leave out `PR title` by name, or post it again on every push.** Rejected, as the owner asked:
   - It fixes one check of one App.
   - Other repositories' checks are named differently.
   - With D1 it is unnecessary wherever a check is required.
5. **Drop a missing expected name after a quiet period.** Rejected by #714 C5, see S3.

## 4. Decisions

**D1. When the base requires at least one check, the expected minimum is empty: the required checks are the minimum.**
- **The rule:** at enqueue, a branch whose rules (rulesets or classic protection) require one or more checks gets no
  expected names from the queued head.
- **What the gate still does:**
  - It waits for every check that reports on the final commit, and fails on any failure (O12).
  - It waits for every required check until it reports.
  - It waits for every GitHub Actions suite (D119).
- **Evidence:**
  - With D1, #807 had nothing left to wait for at 20:50:48 (S1's table), instead of the hand rename or the eviction.
  - GitHub's own queue waits on the same set (S3).
  - The name of the check plays no part, as the owner asked.
- **Accepted risk:** a branch that requires only checks that report within seconds could merge before a non-required
  workflow starts. The window is small, because an Actions suite appears seconds after the push (D119's evidence: 13 s).
  GitHub's own queue has the same rule, and the guide says to require the CI summary job (D3).

**D2. When nothing is required, the expected minimum stays as D45 made it.**
- **Why:** with nothing required, the names on the queued head are the only sign that a late check is coming.
- **Rejected alternatives:**
  - a time-based drop, rejected by #714 C5 (S3);
  - leaving out names, rejected by the owner (§3, option 4).
- **Unchanged:** Dec9's drop of a stale workflow name still applies there.

**D3. The stuck comment and the check summary give the generic fix for an expected name.**
- **What they add:** the branch can require the checks the queue must wait for, and one summary job is enough. The
  queue then waits for those instead of every check the pull request carried. CodeCoverage's "Set up rulesets" writes
  such a ruleset.
- **Unchanged:** the sentence that says why the name is waited for stays.

**D4. No data migration, no new setting.**
- **The setting:** the minimum is decided at enqueue, as before, and stored in the same properties.
- **Entries already queued:** an entry queued before the deploy keeps the list it was given until its run ends.
- **A rule change during the wait:** a re-read while stuck that changes the required checks does not compute the
  minimum again; the next `/queue` does.

**D5. The queue's check run names what must report on the queue's commit.**
- **What it shows:** a line "Must report on the queue's commit", beside "Checks not waited for":
  - on a branch that requires checks, those checks;
  - otherwise, the names from the queued head;
  - with neither, it says so.
- **Why:** D1 makes the required checks the minimum, so whoever reads the check should see which they are. #807's check
  did not show them (S4).
- **When it appears:** in every state, including in line, because the rules are read at enqueue.

## 5. Plan

| Milestone | Content | Tests |
| --- | --- | --- |
| M1 | Red tests in `MergeQueueStuckCheckTests`: a required branch merges without a name that only the queued head carried, and stores no expected names; with nothing required, the name is still waited for and the advice names the generic fix | the new facts, red |
| M2 | `MergeQueueEngine.BeginRun`: the expected minimum only when nothing is required (D1, D2); the head is still read and recorded | M1 green |
| M3 | D3's advice in `StuckAdvice` and `MergeQueueCheckRenderer`; D5's line in the renderer | M1's advice and summary assertions |
| M4 | Docs: `docs/code-coverage/merge-queue.md` (what the queue waits for), `docs/coverage_merge_queue_PRD.md` O12, D41 and D45 point here | — |
| M5 | Pull request, queued | CI |

## 6. Log

- **2026-12-08:** the spikes and decisions above. The owner chose option 1 and asked that nothing depend on a check's
  name. The owner also asked whether the bot can read a repository's required checks without GitHub's merge queue; S4
  holds the answer (it can, and GitHub's queue is refused).
- **2026-12-08, M1 red:** both new facts in `MergeQueueStuckCheckTests` failed for the reasons they test:
  - the required branch stayed in `AwaitingChecks` on `labelled`;
  - the comment did not contain the generic fix.

  The class's other 15 tests passed.
- **2026-12-08, M2 to M4:** `BeginRun` fills the expected minimum only when nothing is required. `StuckAdvice` and the
  renderer carry D3's fix, the renderer has D5's line, and the guide and the merge queue PRD point here.
  - **First run:** it failed only on the test's own known-checks assertion, which read the repository's stored list.
    The queue reports a known check as a `CheckReported` message, which the harness does not store.
  - **Fix:** the test asserts the raised message, as `KnownChecksTests` does.
  - **Result:** `MergeQueueStuckCheckTests` passes, 17 of 17.
- **Not run locally:** the other merge queue classes. None of them combines required checks with names on the queued
  head, and CI runs them.
