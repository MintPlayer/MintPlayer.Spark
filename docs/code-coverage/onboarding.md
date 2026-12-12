# Set up features

**Set up features** on a repository's page in CodeCoverage sets up any mix of the app's features in one pull request
(#571, `docs/coverage_backport_PRD.md` D3). It replaced **Set up versioning**. The in-app guide is `/onboarding/setup`
(Guides → Getting started).

## Who may run it

An owner of the organization, or an admin of the repository on the forge, checked when the action runs
(`IDependencyOnboardingService.CheckAsync`). The repository must be connected, not archived, and have a default branch.
The git writer must be configured on the server.

## The features

| Feature | In the pull request | When it merges |
|---|---|---|
| Code coverage | A checklist item pointing to the upload step for your stack (`/coverage/setup`). The bot never edits a CI workflow it cannot know. | — |
| Dependency updates | `.github/workflows/dependency-lookup.yml` and `dependency-apply.yml`, a `dependencies:` section; `.github/dependabot.yml` is removed. See [dependency-updates.md](dependency-updates.md). | `DependencyUpdates` set to Enabled and the onboard signal sent. |
| Formatting | `.github/workflows/formatting.yml`, which formats or lints in your runner for the FormatRepository and LintRepository actions and proves the merge queue's `whitespace` resolutions. See [formatting.md](formatting.md). | — (run FormatRepository once) |
| Merge queue | A `mergeQueue:` section. With release lines, `branches: [<default>, supported-lines]`; an existing section without `branches` gets that key, one with its own list gets a note. See [merge-queue.md](merge-queue.md). | — |
| Package versioning | What [versioning.md § Onboarding](versioning.md#onboarding) lists. | One seed tag per package at the merge commit. |
| Release lines | `versioning.lines` and the table of old line branches to rename (D2). With exactly one push workflow running the versioning step, the current lines are promoted with `/release` and wait for that workflow (`current: promote`, segment T6; [versioning.md](versioning.md#promoted-lines-automatic-or-release-segment-p)). Either way ruleset 3 gives the App its bypass at once, so it can create the lines at the merge. With none or several, `lines: {}` (backports) and a note saying how to switch. An existing `versioning.lines` is left as it is; when it takes backports but exactly one workflow could prove a commit, a note says how to switch (gap G2). With lines, the versioning workflows' `push` filter and every `pull_request` filter that names the default branch also take `'release/*-*.x'`, so the lines publish and their pull requests get checked; a trigger without a filter, any other workflow's `push`, and filters that `branches-ignore` the lines or negate a branch (a note) are left alone (gap G3). Picking it includes package versioning. The bot also creates the release lines that have no branch: the current line of each package's platform, and, for each lower `netX.0` a package still targets, an older line once you choose **Create it** for it ([onboarding_line_cuts_PRD.md](../onboarding_line_cuts_PRD.md)). A package with its own `versioning.packages.<id>.anchor` is left to the versioning run. See [backports.md](backports.md). | The renames, the release lines created from the merge commit, and a regenerate-workflow pull request into each supported line (D9). |
| Size labels | Nothing. | `PrSizeLabels` set to Enabled. |
| SDK from global.json | Opt-in, shown only for a .NET repository and enabled only with dependency updates or release lines. Every `actions/setup-dotnet` step's `dotnet-version` pin in `.github/workflows/*.yml` becomes `global-json-file: global.json`, so `global.json` is the one place the SDK version lives and the SDK updater moves only that. A block list loses the entry on `global.json`'s major and keeps the lower ones, as runtime installs for multi-target tests. Skipped with a note: no `sdk.version` in the root `global.json` (the bot never creates one), a step before its job's `actions/checkout`, a matrix expression or flow list. | The same conversion on each supported .NET line, in the line's narrowing pull request (step 6). |

A choice that changes no file (size labels alone, or features already set up) opens no pull request: its settings,
renames and release lines apply at once, the lines from the default branch's head. Running **Set up features** again on
an onboarded repository is how its missing lines get created.

**Why the bot creates the lines:** no person can. Ruleset 3 requires the "Line policy" check on every line, a new
branch has no such check, and only the App (exempt) bypasses it: `POST /git/refs` for a line answers
`422 Reference update failed` for a person (Tools, 2026-11-12). The versioning run's own cut does not cover it either,
since it cuts only a major no package is tagged at yet. Until 2026-11-12 the App had that bypass only on a repository
that promotes its lines, so the cut failed the same way elsewhere (SpaServices' `release/dotnet-10.x`); ruleset 3 now
always exempts the App ([lockfile_notice_and_line_cut_PRD.md](../lockfile_notice_and_line_cut_PRD.md) D2). A refused
cut is noted in the outcome and not retried: re-run **Set up features**, which re-applies the rulesets and cuts the
missing line at once. With no files to change, the rulesets are applied **before** that cut (they follow the pull request
otherwise); until 2026-11-12 they came after it, so SpaServices needed a second run (D5 of that PRD).

## The pull request

- Branch `mintplayer/onboarding`, title "Set up MintPlayer CodeCoverage", one commit by the bot.
- `coverage.yml` sections are inserted in alphabetical order, each as its own block, so two bot pull requests that each
  add a section touch different lines (M10a).
- **Rebuilt on every new default-branch head while open** (`OnboardingRebuildEventsRecipient`): the bot plans it again on
  the new head and force-pushes the branch, so it never needs to merge the default branch and never conflicts. A push
  of your own to the branch is replaced by the next rebuild.
- Running **Set up features** again while it is open updates the same pull request with the new choice. Every step
  checks before it edits, so a later run proposes only what is missing.

The state lives in the repository's `VersioningOnboardingState` document (collection name kept for the production data):
the features, the base commit, the pull request, the seeds, the renames, the release lines to create (`Cuts`, and the
older lines you chose, `OlderLines`, which a rebuild plans again) and the on-merge settings.

## On merge

The merged webhook on `mintplayer/onboarding` reaches `IOnboardingService.MergedAsync` under the versioning run lock. In order:

1. Dependency updates and size labels are switched on.
2. Each planned rename runs through GitHub's `POST /repos/{o}/{r}/branches/{branch}/rename` with the App's token
   (Contents: write; a line is never the default branch). GitHub moves the open pull requests to the new name, and
   the REST API still answers for the old one, but `git fetch` does not: a clone tracking the old name must switch
   to the new one (`git fetch origin` then `git switch <new name>`). A refusal is noted on the state, not retried.
   Verified live on 2026-11-06 (#571 S7).
3. Each planned release line is created from the merge commit with the App's token (`POST /git/refs`), so it carries
   the onboarding's own line triggers. A line that exists already (the first versioning run cut it) counts as done; a
   refusal is noted on the state, not retried.
4. The history backfill runs, with the tags the owner chose to **Move** (#638), then the seed tags are pushed
   (`IVersioningOnboardingService.PushSeedsAsync`). The backfill runs whether or not the plan has seeds: a repository
   whose packages are all tagged has none (`docs/onboarding_merge_backfill_PRD.md` D1). A versioning run on the merge
   commit that gets there first pushes the seeds itself, but leaves the backfill to this step while line cuts are
   pending (D2), so a version goes on the line of its major.
5. For each supported line missing a workflow that the default branch's `mergeQueue` names (`postRebaseActionName`
   and each `autoResolve` rule's `action`), the file is copied from the default branch onto
   `mintplayer/onboarding-<line>` and a pull request into the line is opened. Check it builds with the line's SDKs.

6. Each supported .NET line that targets a higher major than its own gets a narrowing pull request (#638 D15) on
   `mintplayer/narrow-<line>`: the lines cut here **and** the ones that exist already, so re-running **Set up features**
   narrows a line an earlier run cut (#649 D10). It narrows the TFMs, the framework packages, a numeric `LangVersion`
   above the line's C# (.NET 10 takes C# 14; `latest` and `preview` stay, #651 D1), `global.json`
   (`sdk.version` and Arcade's `tools.dotnet`) and every `setup-dotnet` `dotnet-version` pin in `.github/workflows/`
   (an exact pin takes the line's latest SDK, a wildcard such as `11.0.x` becomes `10.0.x`). A block list of SDKs is
   left for a person and listed in the pull request. With **SDK from global.json**, the line's pins are converted first
   and the same pull request carries them; a past line that needs no narrowing gets that pull request for the conversion
   alone ("Read the .NET SDK from global.json on this release line"). The **current** line gets no pull request: its
   Line policy check takes only the App's backports (#651 D3). The note says to comment `/backport <line>` on the pull
   request that converted the default branch; the bot's own pull requests get no backport labels.
   The git writer accepts MSBuild files, `global.json` and top-level workflow files on that branch, and the push token
   asks for **Workflows: write** when a workflow changes. A rerun with the same files on the same line head keeps the
   branch's commit, so an open pull request's checks do not restart.

The merge is handled once: `MergeHandledAt` holds the merge commit (`SeedCommit` and `BackfilledAt` for step 4).

When Set up features has nothing to change in the repository, no pull request opens and steps 1-6 run at once, in the
same order (D3).

**A step that fails is reported first.** A line pull request that could not be opened (no token, the git writer refused,
the push was not made) is logged as a warning, leads the outcome as "Not done: …", and turns the toast into a warning.
Until #649 such a refusal sat in the middle of an "Applied without a pull request" sentence and the toast stayed green.

## Left to you

- The coverage upload step in CI.
- The merge queue's rulesets, only when the chooser could not set them up. On GitHub, with the merge queue picked, it
  asks for a GitHub popup and sets them up on the default branch right after the pull request opens
  ([merge-queue.md §3](merge-queue.md)). Without the rulesets OAuth app, or when the read is refused, the confirmation
  says they are left to set by hand. Ruleset 1 covers the release lines too, so their updates go through the queue.
- **A summary job in CI, for the merge queue** (#714). Add one job that `needs` every other job, runs `if: always()`
  and fails when any of them failed, was cancelled or was skipped. Then pick it as the setup's **Summary job**. The
  rulesets then require that job and the App's own checks only. Renaming, joining or splitting any other job never
  touches them, and never leaves a queued pull request waiting for a name that will not report again. The bot never
  edits a CI workflow, so this one is yours to add. Spark's is `pull-request` in `.github/workflows/pull-request.yml`.
  Without one, a renamed required job leaves queued pull requests stuck until a manager follows the bell and runs "Set
  up rulesets" again ([merge-queue.md §3.4](merge-queue.md)).
- Anything under "To do by hand" in the pull request: a file the bot could not edit safely.

## Central package management

**Convert central package management** on a repository list (select one or more repositories) asks one direction for the
run, then opens one pull request per repository you manage, from `mintplayer/central-package-management` into the default
branch:

- **Use it**: every `PackageReference` loses its `Version`, and a new root `Directory.Packages.props` turns on
  `ManagePackageVersionsCentrally` with one `PackageVersion` per package, at the **highest** version any project used.
  The pull request lists every reference whose version moves. Per-TFM references become `PackageVersion` items under
  `'$(TargetFramework)' == 'netX.Y'`, and the project keeps one versionless reference.
- **Stop using it**: each reference gets its version back (a `VersionOverride` wins, a per-TFM version splits the
  reference per TFM), and `Directory.Packages.props` is deleted when it held only versions; otherwise only the versions
  and the central-management properties leave it.

The bot leaves a repository alone, and says why, when it cannot tell what the result would be: an item under another
condition, an `Update` item, a version in a child element, more than one `Directory.Packages.props`, a
`GlobalPackageReference`, or versions that disagree and are not plain versions. Nothing changes until you merge the pull
request; the next dependency run adopts the new layout.

## App permissions

Contents: write and Pull requests: write; **Workflows: write** for the workflow files (the onboarding branch and the
line pull requests). Without it the push is refused and the action says the installation's owner has to accept it.
