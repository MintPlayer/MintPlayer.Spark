# Automatic releases: plan

The decisions (D1–D16) and spikes (S1–S6) are in [automatic_releases_PRD.md](automatic_releases_PRD.md). One pull
request, branch `feat/release-on-green-master`. Code and tests are written first; the tests run once, at the end.

## M1. The setting

- [x] `VersioningLinesConfig.EachCommit` and `PromotesAutomatically`; `Validate` accepts `manual` and `each-commit`, and
      refuses `each-commit` without `current: promote` (there would be nothing to promote).
- [x] Tests: both values, an unknown one, `each-commit` on a backport line.

## M2. Which runs count (D6)

- [x] `ForgeWorkflowRun` says whether a run is the repository's own and no pull request's; GitHub fills it from `event`
      and `head_repository`.
- [x] `ReleaseRecipient.Green` skips the others, so `/release` is covered too.
- [x] Tests: a fork's run on the same branch name is passed over; an older, real green run is taken.

## M3. The automatic promotion (D2–D5, D7, D8, D10)

- [x] `AutomaticRelease`, the state document, as an `[IgnoreProperty]` root on the context.
- [x] `AutomaticReleaseMessage` on the versioning lane, deduplicated per repository and cause.
- [x] The promotion moves out of `ReleaseRecipient` into a shared service. `/release` and the check both call it; the role
      check and the versions from the comment stay with `/release`.
- [x] `AutomaticReleaseRecipient`:
  1. read `coverage.yml`; without `each-commit`, delete the document and stop;
  2. settle the open promotions (M4);
  3. take the newest green commit; when it is the one handled last, stop;
  4. promote, report, and mark the commit as handled unless the failure may pass.
- [x] What wakes it: a push to the default branch, a finished run of the document's workflow on the default branch or on a
      promoted line, and the hourly job over the documents.
- [x] Tests on the store: a promotion and its comment; nothing changed means no comment; the same commit twice; a writer
      that is down is tried again and comments once; a refusal is final; the setting turned off; a commit without a pull
      request; a run that finished while the server was away is found by the hourly job.
- [x] Webhook tests: which runs wake the check, with the queue idle. A pull request's run, another workflow, a failed
      build and a repository without the document wake nothing.
- [x] The registration inventory lists the new recipients and the job.

## M4. A failed release is reported (D9)

- [x] A promotion stays open in the document until its line's run finished. A failed or timed-out run gets a comment with
      its link on the same pull request; a cancelled one gets none when a newer promotion replaced it.
- [x] Tests: failed, succeeded, replaced, reported once.

## M5. Spark, the texts and the docs

- [x] `coverage.yml`: `trigger: each-commit`.
- [x] `dotnet-build-master.yml`: D11 and D16, with a check in `tools/` so they are not undone, and that every npm
      package under `libs/node_packages` is handed to the publish job.
- [x] Texts that say a line moves only with `/release`: the backport answer, the hand-tag comment, the line policy, the
      supported lines, the onboarding's notes.
- [x] `docs/code-coverage/versioning.md` and `backports.md`; `CLAUDE.md`'s "Versions come from tags"; pointers in
      `release_lines_recovery_plan.md` §2b.

## Gate

Build, then the new and touched test classes once. Push, pull request, and its checks.

## After the deploy

1. **Trial on SparkTest (S5):** set `each-commit`, merge a package change, and see the line move, the packages pack and the
   comment appear. Merge a docs-only change and see nothing. Break the line's build once and see the failure reported.
2. **Spark:** the next merged pull request that changes a package releases by itself. Until then `/release` works.
3. Record the outcome in a later pull request, never in this one.
