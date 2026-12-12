# Automatic releases: a green master commit releases by itself

- **Status:** decided and being built (owner, 2026-12-12). Plan: [automatic_releases_plan.md](automatic_releases_plan.md).
- **Extends:** segment P of [release_lines_recovery_plan.md](release_lines_recovery_plan.md) §2b (`/release`).
- **App:** `apps/CodeCoverage` (production), and Spark's own `coverage.yml` and `dotnet-build-master.yml`.

## 1. The problem

The owner's goal for the versioning setup (2026-12-12): a pull request merges, the CodeCoverage app works out minor or
patch per package, creates the tags, and the packages are published. Nobody intervenes.

Today everything after the start works that way, but **nothing starts it**. Spark's current lines
(`release/dotnet-11.x`, `release/angular-22.x`) move only when a maintainer comments `/release`.

How that came about:

- Until 2026-11-11 a merged pull request was cherry-picked onto the current lines. Decision Q-L replaced that with
  promotion: the line moves to a tested master commit in one step.
- Q-L named three triggers for a promotion: `manual`, `schedule` and `each-commit`.
- Only `manual` was built (P0 in §2b: "my call, not grilled"), and no issue was filed for the other two.

What it cost: `ng-spark` was not released between 2026-11-11 and 2026-12-12, and the .NET packages not between
2026-11-18 and 2026-12-12, while 25 commits changed the .NET libraries. The two sides also drifted apart.

## 2. What it does

With `versioning.lines.trigger: each-commit`, the app promotes the current lines as soon as the configured workflow
succeeds on the default branch. The rest is unchanged: the line's own run versions, tags, packs and publishes.

```yaml
versioning:
  lines:
    current: promote
    trigger: each-commit               # manual (the default) waits for a /release comment
    workflow: dotnet-build-master.yml
```

| On the default branch | What happens |
|---|---|
| A commit changes .NET packages, its build passes | `release/dotnet-11.x` is promoted and publishes |
| A commit changes both ecosystems | Both lines are promoted, from the same commit |
| A commit changes only docs, tests or an app | Nothing, and no comment |
| The build fails or is cancelled | Nothing; the next green commit carries the change |
| Two commits land while one build runs | One promotion, to the newest green commit |

## 3. Decisions

| # | Decision | Why, and the evidence |
|---|---|---|
| D1 | **`trigger: each-commit`** is the new value; `manual` stays the default. | It is the name Q-L used. Other repositories keep today's behaviour until they choose. |
| D2 | **The same promotion as a bare `/release`**: every current line whose ecosystem changed, in one job, with the line-only check (P1), the lease and the recorded versions (P5). | `ReleaseRecipient.RunAsync` and `PromoteService` already do this, and ran for both lines on 2026-12-12. A second path would drift. |
| D3 | **The newest green commit at that moment**, not the commit the event names. | Events can arrive late or out of order. A commit the line already holds answers `contained`, so nothing moves backwards. |
| D4 | **The webhook only wakes a check; the check reads the facts.** One message, `AutomaticReleaseMessage`, reads `coverage.yml` and the workflow's runs and does what is still open. Three things send it: a push to the default branch, a finished run of the workflow, and an hourly job. | GitHub does not resend a failed delivery ([docs][failed]). The app restarts in its own deploy, in the same minutes as the build: on `5371a3db4` the deploy ended 15:37 and the build 15:42, and on `992fbfc16` the deploy ended after the build. An event in that window is gone. |
| D5 | **A small state document per repository**, `AutomaticReleases/github/{id}`, loaded by id. It exists only while `each-commit` is on. It holds the workflow's name, the last green commit handled, and the promotions whose run is still open. | It is the webhook's filter (one point load, so other repositories cost no forge call, the pattern of `BackportRegenerations`) and the hourly job's list. |
| D6 | **A run counts only when it is the repository's own and no pull request's.** This also holds for `/release`. | GitHub lists runs by the *name* of the head branch, so a fork's pull request from its own `master` is listed as a run on `master`. `PromoteService` refuses such a commit (it is not on the default branch), but as the newest "green" one it would block every release until the next build. Spark's workflow runs on pushes only (100 of the last 100), a repository with one workflow for both is exposed. |
| D7 | **No role check.** `/release` keeps its own (P3). | There is no commenter. The setting is on the default branch, so whoever may merge there has authorised it, as with a workflow file. |
| D8 | **The answer goes on the merged pull request** of the released commit: a promotion, a refusal or a failure. A check that has nothing to do says nothing. A commit without a pull request gets a commit comment, and only for a refusal or failure. | The same report as `/release`, in the place where the author looks. |
| D9 | **A release run that fails is reported in the same place**, with a link. | The promoted commit's run has `coverageproduction[bot]` as its actor (run 48994133887), so GitHub notifies no person. With `/release` somebody was waiting for it; now nobody is. |
| D10 | **What may pass is tried again every hour**: the git writer is down, no push access, the forge failed, the line moved meanwhile. One comment per commit, at the first failure. A refusal (line-only changes, a rejected push) is final for that commit. | The commit is marked as handled only once the check reached a verdict. |
| D11 | **A running release is never cancelled by the next one.** `dotnet-build-master.yml` gets `cancel-in-progress: ${{ !startsWith(github.ref, 'refs/heads/release/') }}`. | Today it is `true` for every branch, so a second promotion within about 12 minutes would stop a release halfway, between the tags and the publish. GitHub documents this expression for release branches ([docs][concurrency]). A *waiting* run is still replaced by a newer one, which is right: the newer commit holds everything. |
| D12 | **A version chosen by hand still works**: a tag pushed before the commit is green is recorded and placed by the next promotion, automatic or not. `/release <package>@<version>` also stays. | P5, unchanged. With `each-commit` the tag has to come *before* the merge, because the release follows the merge within minutes. |
| D13 | **The line keeps running its tests before it publishes.** | Decided in Q-A (2026-11-11). Measured on 2026-12-12: 12 minutes per line, and with both lines at once no job waited longer than 67 s for a runner. |
| D14 | **The onboarding keeps writing `trigger: manual`.** | Publishing on every merge cannot be undone, so a repository should choose it. Its notes and the docs name the option. |
| D15 | **Spark switches in the same pull request** (owner, 2026-12-12). | One pull request per task. §5 says why the order is safe. |
| D16 | **One npm publish step over `libs/node_packages`** replaces the four steps per package. | The .NET release of 2026-12-12 (run 48994305010) pushed all its NuGet packages and then failed: "No publishable package.json found under libs/node_packages/webhooks-receiver/dist". The tags of the three free npm packages are on the Angular line only, so on the .NET line they stay private placeholders, and the step fails on *every* .NET release. The action scans a folder recursively, skips private packages and tries every package even when one fails (read in its code at `publish-npm-packages-v1`). |

[failed]: https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries
[concurrency]: https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency

### Considered and not chosen

- **Release from master directly, with lines only for older platforms.** It is simpler and saves the line's second test
  run. It undoes #568 D15 (with lines, the default branch tags nothing), and a version chosen by hand would have no
  promotion commit to go on. Worth a look if the extra 12 minutes ever hurt.
- **`schedule`.** A fixed moment means a change can wait for hours, which is not what the owner asked for. The hourly job
  of D4 is a safety net, not a schedule.
- **A step in master's workflow that pushes to the line.** The line's ruleset admits only the app, and a push made with
  the workflow's own token starts no other workflow.

## 4. What does not change

- **Older lines** take backports. Merging one already releases it, because the push starts the line's run.
- **A new npm package** still needs a first publish and a trusted publisher by hand. npm offers a trusted publisher only
  for a package that exists, and asks for the owner's passkey. Until then the npm step fails the release run, after
  everything else went out (D16). D9 reports it, and a re-run publishes the package.
- **Versions** come from the engine. An API break in a package without a platform (a *free* one) still needs a tag
  pushed by hand (#797).

## 5. Risks

| Risk | Answer |
|---|---|
| Between the merge and the deploy, the old server reads `trigger: each-commit` and calls the section invalid. | The readers that insist on a valid section are the queue's line pattern, the ruleset setup and the dependency updater's lines. They behave as if there were no lines, for the length of one deploy. `/release` ignores the error and keeps working. |
| The first automatic release runs untested in production. | The state document is written by the first push *after* the deploy, so Spark's own merge commit releases nothing. The trial on SparkTest (plan M5) fits in between. |
| A repository pins an older versioning action. | The action's engine validates the section too, and an older one refuses `each-commit`. `versioning-v1` moves with the engine, so only a repository that pins an exact version has to update. The docs say so. |
| A wrong version goes out, and cannot be taken back. | The same engine and checks as today. What is lost is the moment in which somebody could have waited. `trigger: manual` brings it back. |

## 6. Spikes

| # | Question | Result |
|---|---|---|
| S1 | Does a finished run name its branch, kind, workflow file and repository? | **Yes** (runs 48991827915 and 48994133887): `head_branch`, `event`, `path` (`.github/workflows/dotnet-build-master.yml`) and `head_repository`. |
| S2 | Do two lines releasing at once choke on the 20 runners? | **No.** Runs 48994133887 and 48994305010 started 105 s apart; the second one's jobs waited at most 67 s. |
| S3 | What happens to a release that is cancelled between tagging and publishing? | **The next run repairs it** (read in the workflow): every package is packed at its last tag's version and the push skips what exists. A package that changed again skips a version. D11 prevents it. |
| S4 | Can a fork's run be taken for master's? | **In the listing, yes; in a release, no** (read in `GitHubForgeMergeQueue.ListWorkflowRunsAsync` and `PromoteService`). Hence D6. |
| S6 | Can one npm step cover every package, and skip the ones the line does not release? | **Yes** (read in the action's `discoverPackages` and `run`). `ng-spark` always has a version, so the folder is never empty. |
| S5 | Does the whole path work on the live server? | After the deploy, on `PieterjanDeClippel/SparkTest` (plan M5). It cannot run earlier: the webhook goes to production. |

## 7. Log

- **2026-12-12.** The owner asked why a release needs a person at all. Investigated, and this PRD written. The owner
  approved `each-commit` for Spark's two current lines, in one pull request.
- **2026-12-12.** Both lines released by hand first, to see the whole path work and to clear what was waiting:
  `angular-22.x` (run 48994133887) succeeded. `dotnet-11.x` (run 48994305010) tagged 73 packages, all on nuget.org
  within the hour, and then failed on an npm step: D16.
- **2026-12-12.** Built as decided. Two details the code settled:
  - *The comments are kept in the state document until they are posted.* A rate limit between the promotion and its
    comment would otherwise lose it, because the next check finds the line already moved and says nothing.
  - *A repository that is deleted loses its document at the next check*, or the hourly job would ask about it forever.
