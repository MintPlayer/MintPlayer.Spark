# Six Spark issues before Mercator's Stage 4: PRD and plan

Status: **built** (2026-12-14); the owner answered Q1 and Q2 (§4). Branch `fix/spark-six-issues`, one pull request.

The owner split these off from Mercator's leftovers on 2026-12-14 ([mercator_leftovers_PRD.md](mercator_leftovers_PRD.md), G9): they are larger,
and get a pull request of their own, after #845 and before Stage 4.

| Issue | What | Today |
|---|---|---|
| #726 | The merge queue follows a merge request that another App made, and removes the pull request when that one fails | Still so |
| #742 | Deleting a merged pull request's branch closes the pull requests that are based on it | Still so |
| #734 | A New that is refused still shows the form | Half decided and half built, parked by the owner on 2026-12-02 |
| #772 | The C# client can't ask for a new object, and a set value isn't marked as changed | Mostly there already |
| #774 | A project that compiles files from outside its folder replays old builds and tests | Still so, and worse for one file (F5) |
| #297 | Warn when a context property filters and its type has no row rule | Still so |

## 1. Findings

Three read-only investigations on master `e36ac8576`. The lines that decide something were read again by hand.

### F1 — #726

- GitHub keeps one pending merge request per pull request. A second request gets a 409 that holds the id of the pending one. `ReadMergeReply` reads that as "pending, with this id"
  (`GitHubForgeMergeQueue.cs:1030`), and the engine stores it as its own (`MergeQueueEngine.cs`, `OnMergeRequestAsync`, the `Pending` case). When it fails, the `default` case removes the
  pull request as `merge-refused`.
- Nothing in GitHub's answer says who made the request. The details can hold the expected head, the method and the action. A difference proves that it is another's; no difference proves
  nothing.
- A 409 can also be our own: when the answer to our first request was lost and we ask again.
- The text of `merge-timeout` ("The forge accepted the merge request but never completed it") is wrong for a request of another.

### F2 — #742

- `ForgeEventsRecipient.DeleteHeadBranchIfEnabledAsync` checks the policy and then deletes the ref. GitHub closes every open pull request that is based on a branch deleted through the API, and
  moves them to the merged pull request's base when it deletes the branch itself. The timeline of #732 shows the close, by the production App.
- Nothing in the code can change a pull request's base yet. A list by base exists, but on the merge queue (`GitHubForgeMergeQueue.cs`, `ListOpenPullRequestsAsync`).
- `PullRequestMerged` doesn't hold the merged pull request's base.
- Two points in the plan of 2026-12-07 (a comment in #742) don't hold:
  - its comment would go through `PublishCommentAsync`, which edits the one coverage comment of a pull request, so it would overwrite that one;
  - moving the dependents first is not safe when the delete is then refused. Merging `master` into another branch would move every pull request that is based on `master`.
- A queued pull request whose base changes is removed from the queue as `retargeted` the next time the queue reads it. That stays.

### F3 — #734

- **Decided by the owner on 2026-12-02** (branch `fix/734-refused-new`, its PRD): "not now, and here is why" is `DisableActions(...)` together with `AddNotification(...)` on the object or the
  query. A refusal thrown from `OnNewAsync` is not the pattern, and `/po/create` does not run `OnNewAsync` again, because that would be the same rule run twice. So the issue's second
  "Expected" is off the table.
- `AddNotification` has been on master since #735, and Mercator's quota uses both.
- What is left of that PRD's P4:
  - `/spark/po/new` doesn't ask whether New is disabled, so a typed address draws the form and only the save is refused (403).
  - The create page draws the form whatever the server answers, and of a refusal it only shows the texts of a 400.
  - The edit page draws the form of an object whose Edit is disabled.
- Found now:
  - At the save the rule is asked without the parent (`DisabledActionsEvaluator.EnsureEnabledAsync`), although the create has resolved it. A rule such as "no new lines on a closed order" can
    therefore hold for the list and not for the save.
  - Two save paths never ask the rule: the check before a confirmation (`PersistentObjectSavePath.ConfirmAsync`) and a type without a class, whose save is the app's own
    (`DatabaseAccess.cs`, the `OnSaveAsync` branch).
  - Mercator works round the first gap: its `OnNewAsync` adds the quota's notification a second time.

### F4 — #772

- `SparkClient.NewPersistentObjectAsync` exists since 2026-09-15, also for a sub-query. `PersistentObjectAttribute.SetValue` marks the attribute as changed.
- Missing: the two arguments for a reference picker's "Add new" (`referenceAttribute` and `parent`), and the parent on `CreatePersistentObjectAsync`. Without that last one a New that starts
  from a sub-query loses its parent when it is saved.
- "The save silently ignores the value" is only true for an attribute that a rule per row hides from the caller.
- The setter of `Value` must not mark the attribute. The server uses the same class: every loaded value would come back as changed, and a value that a rule had blanked out would then be written
  back over the stored one.
- About 147 places in 45 files still build an object by hand, nearly all in tests.

### F5 — #774

- Nx takes a project's own folder, and what its dependencies declare. A file that a project compiles from elsewhere has to be declared.
- **Measured (2026-12-14, `nx show projects --affected --files=…`):** Nx does select a project through a declared `{workspaceRoot}` input (`MintPlayer.Spark.Relational.Tests`, declared since #773).
  So declaring it is enough.
- **A change to `libs/gs1/corpus/gs1-corpus.json` selects nothing at all.** CI would then not run the tests that read it.
- A list made by reading project files is not reliable. `Mercator`'s drawing template and CodeCoverage's contracts looked uncovered, and Nx selects both through a dependency. What is
  covered can only be read from Nx's own project graph.
- Also outside every project, and not in `sharedGlobals`: what the root's `Directory.Build.targets` imports, and `BannedSymbols.Tests.txt`.

### F6 — #297

- Still so: reading, changing and deleting by id never look at the context property, only at row rules.
- SPARK010 is taken; **SPARK070** is the first free number.
- One property in the apps and libraries would be reported: Fleet's `PeopleWithEmail`, a convenience view.
- A row rule is an override of `GetRowFilterAsync` or `IsAllowedAsync`, or a row policy. Not every policy decides what may be seen: the one of soft delete doesn't, and the check at startup
  already leaves it out (`RowRuleKinds.DecidesVisibility`). The plan of 2026-12-07 counted every policy.

## 2. Decisions

All are Claude's (2026-12-14) unless it says otherwise. Those of 2026-12-07 in the issues' comments hold where they aren't changed here.

### Merge queue and branches

- **D1 — A 409 is followed, but remembered as not certainly ours** (#726). When such a request fails or is unknown, the queue forgets it and makes its own, and only that one decides.
  - When it succeeds the pull request is merged, as today. The title and the trailers are then those of whoever asked.
  - The 40 polls that end a merge today also end this, because they are not counted from zero again. There is no second counter.
  - The text of `merge-timeout` says so when the request was another's.
  - Rejected: asking again instead of following. A pull request that the other request merges would then be read as closed, and leave the queue as not merged. Rejected too: comparing the details
    (F1).
  - Built as `ForgeMergeRequest.AlreadyPending` and `MergeQueueEntry.FollowsPendingRequest`. Only the answer to the queue's own request sets it; a poll that says "pending" leaves it alone.
- **D2 — Dependents are moved first, and the branch is deleted only when all of them moved** (#742). When the list or one move fails, the branch stays and it is logged. A branch too many costs
  nothing. Rejected: keeping the branch whenever something is based on it, because those pull requests then stay on a dead branch; and GitHub's own setting, which goes round the app's policy.
- **D3 — The default branch and a protected branch are never deleted, and nothing based on them is moved.**
  - A branch whose protection can't be read counts as protected, and without the merged pull request's base nothing is deleted.
  - **Exception: the App's own `backport/*` branches.** The App's ruleset protects them against everybody else and exempts the App, so "protected" says nothing there. Without the exception they would stay for
    ever, where today they are deleted.
  - Found while building: without this check the App would also delete a release line that is merged into another branch, because its rulesets exempt it there too.
- **D4 — A moved pull request gets one comment** that says why, and how to rebase it after a squash. It is a comment of its own, not the coverage comment.
  The branches and the number are filled in; the rebase command keeps two descriptions in words, because the commit to rebase from is not the merged head: the merge queue may have rebased that one.
- **D5 — Only GitHub.** The other two forges have no branch delete yet. Branches that a person deletes, and those of the dependency updates, are left alone.

### A refused New

- **D6 — The owner's pattern of 2026-12-02 stands** (F3). The issue closes with that, and the guide says that a throw in `OnNewAsync` guards only the page.
- **D7 — The rule is asked at every save, with the parent.** Also for the check before a confirmation and for a type without a class. An update is asked as it is today.
  - A confirmation and a check by the MCP planner carry no parent, so the rule sees none there.
  - The actions class of a type without a C# class implements no interface, so its rule was never found, not even at load. Its own `OnDisableActionsAsync(IReadOnlyList<DisableActionsItem>)` is used now.
  - **A caller can leave the parent out of a create.** The rule then sees none, while the posted object can still refer to it. So a rule on the parent explains and guards the page, and what must hold for every
    save belongs in a save hook or a row rule. The guide says so.
- **D8 — When New is disabled, `/po/new` answers normally, with the notification and the disabled action** (owner, 2026-12-14, Q1). The create page then shows the notification and a Back button, and no
  form. Mercator's second notification goes. This replaces P4 of the parked PRD for `/po/new`: a 403 there would not hold the reason. The save is still refused with a 403.
  - `DisableActionsContext.IsNewObject` names the new moment, so a rule can answer it without guessing.
  - A picker's "Add new" is asked as well, and its popup shows the same. A New of an `AsDetail` row is not asked: that row is saved with its owner, whose Edit rule holds it.
- **D9 — The edit page shows the notifications and no form when Edit is disabled,** and the create page shows the text of every refusal, not only of a 400.
  Without a notification both pages say "This is not possible at the moment." (`common.notPossibleNow`), so there is never a page with only a Back button.
  When `/po/new` itself is refused, the create page draws no form either. Until now it drew a blank one from the model, whose save could only be refused again.

### The C# client

- **D10 — The missing arguments are added** (F4), in `SparkNewOptions` and `SparkSubQueryParent`, which replace the long argument lists and `NewPersistentObjectFromSubQueryAsync`. `SetValue` is documented as the way to set a value. No wrapper round the object: it would be a second model to keep equal.
- **D11 — The four test files with the most objects built by hand move to the client's New.** Built smaller than that: three of them now set their values with `SetValue`. The fourth (`ReferenceTargetCollectionTests`)
  forges its objects on purpose, and rows that are added by hand stay, because a New per row needs rights that those fixtures don't all give. The rest moves when somebody works on it. Rejected: all 45 at once, which is a large change with
  little to show for it.

### The build cache

- **D12 — Each project declares its outside files** in `project.json`, as #773 did, and `sharedGlobals` gets what the root's build files import. Rejected: a plugin that derives it, which would run in
  every Nx command.
- **D13 — A check on CI keeps it so** (`tools/verify-linked-inputs.test.mjs`, run by `test:tools`). It reads Nx's project graph (F5) and names the line to add. A README that is only packed is left out
  by name, because packing doesn't go through Nx.

### The warning

- **D14 — SPARK070, a warning, for any filter,** as the issue says. A plain query, a query over a view, and a sort are not filters. Rejected: only a filter that looks at the user. That would have no
  false alarm here, but it would miss `Where(x => x.IsPublic)`, where the private rows are just as readable by id.
- **D15 — Only a rule that decides what may be seen silences it,** as the check at startup does (F6).
- **The organizations package's policy is known to the analyzer by name.** What a policy of a referenced library covers can't be read from its compiled `AppliesTo`, so such a policy counts as covering everything.
  That one policy would then switch the warning off in every app that uses organizations, SeoTester among them.
- Fleet's `PeopleWithEmail` gets a suppression with its reason. Test projects are left out, as SPARK069 does. There is no automatic fix, because the right rule is the app's.

### Found along the way

- **D16 — CI downloads a container image with a time limit and a retry** (`tools/ci/pull-image.sh`, Claude, 2026-12-14). `docker run` has no limit on its download.
  - Evidence: the SQL Server image takes 9–18 s. On 2026-12-14 it stopped halfway in two runs until the job's 25-minute limit: 49343650512 (a pull request) and 49356215035 (the .NET release of #845, which therefore
    published nothing). A third run, 49337172226, had waited for it for 2 minutes when a newer push cancelled it. The log of 49356215035 shows one of three layers that never finished.
  - Limits of 90, 150 and 240 s: a stalled download starts again soon, and a network that is only slow still gets there. The job keeps time for its tests.
  - For every image of `test.yml`, because they are all downloaded the same way. Rejected: a cache of the images in GitHub's cache, which is 10 GB for the whole repository; and a longer job limit, which only waits longer.
  - **Revised the same day (owner's yes): the images of mcr.microsoft.com do come from GitHub's cache.** Master's own run of #846 (49368711740) showed both sides. Azurite's image stalled for 90 s and came in
    13 s on the second try, but SQL Server's stalled in all three tries, and the release waited for a second run. Every image of Docker Hub came in normally in that run. So the registry is the cause, and trying
    again on the same runner is not enough.
    - `.github/actions/cached-image` loads SQL Server's and Azurite's image from the cache, and downloads only when the cache has none. The tries are shorter and more: 45, 60, 90, 120 and 150 s.
    - The cache held 13.4 GB that day and drops what is used least. These two are used by every run, so they stay.

## 3. Spikes

| # | Question | How | Decides |
|---|---|---|---|
| S1 | What does a 409 hold, and is a new request accepted right after the pending one fails? | **Done, yes** (below) | D1, as decided |
| S2 | Can a base be changed, and is the move done when the delete follows at once? | **Done, yes** (below) | D2, as decided |
| S3 | Does Nx select a project through a declared outside file? | **Done, yes** (F5) | D12 |
| S4 | Can the check read the project graph fast enough on CI? | **Done, yes:** 8 s for the graph and 18 to 20 s for the whole test, locally | D13, as decided |

**S1 (2026-12-14, `SparkTest`, pull requests 23 and 24, three requests in the same moment):**

- Two of the three were accepted (202, each with its own id), and the third got a 409 with the id of one of them, the method, the action and the expected head. Nothing says who asked. So GitHub doesn't
  strictly hold "one request per pull request" (F1) either.
- Without a rule in the way, both ids ended as `merged` with the same commit. With a rule in the way, each failed by itself.
- A new request right after the failure was accepted at once (202). So D1 needs no wait.
- **Not tested:** two different Apps. All requests came from one account. If GitHub hid another App's request, the poll would answer 404, which the queue reads as failed, and it would then make its own.

**S2 (2026-12-14, `SparkTest`, pull requests 16 to 22):**

- A pull request that was moved stayed open when its old base was deleted right after, and also when the delete was sent 1.3 s after the move. Those left on it were closed in the same second
  (`base_ref_deleted`). A draft moves like any other.
- A pull request whose branch already has one into the new base can't be moved (422, "A pull request already exists for base branch …"), so its branch stays.
- GitHub's `protected` flag is true for a branch that only rulesets protect.
- **Not tested:** the App's own rights and a pull request from a fork. The calls came from the owner's account. The App has "Pull requests: write", which is what GitHub asks for this; a refusal keeps the
  branch and is logged.

## 4. Questions to the owner, answered on 2026-12-14

- **Q1 — What does the create page show when New is not possible now,** for somebody who opens its address directly? **Answer: A.**
  - **A:** the server answers normally, with the notification and "New is disabled". The page shows the notification and a Back button, and no form. The app says why in one place, and Mercator's
    second notification goes.
  - **B:** the server refuses with a 403, as the parked PRD says (its P4). The page shows a general text, because a 403 doesn't hold the reason.
  - In both the save is refused.
- **Q2 — May Claude use the test repository `PieterjanDeClippel/SparkTest` for S1 and S2?** **Answer: yes.** It means a few branches and pull requests there, that are merged or closed, and deleted afterwards. Both Apps are
  installed on it. Without it, D1 and D2 are built on GitHub's documentation and on what happened to #725 and #732.

## 5. Plan

- **M0** S1, S2 and S4.
- **M1** #726: the flag on the reply and on the entry, the engine, the text; `docs/code-coverage/merge-queue.md`, and D13 and D17 in `docs/coverage_merge_queue_PRD.md`.
  - Tests: a 409 that fails, then our own that merges; our own that fails too; a 409 that merges; a 409 that never ends; the flag survives a poll.
- **M2** #742: the base on the event, the move in the integration, the recipient, the comment; `docs/code-coverage/forge-webhooks.md`.
  - Tests: a dependent, two of which one can't move, none, a fork's head, a default and a protected branch, a missing base; and that the queue removes a pull request whose base changed.
- **M3** #734: the rule at every save with its parent, `/po/new`, the two pages, Mercator's double notification; the actions guide and the API's description. From the parked branch: the page's part, done
  again on today's master.
- **M4** #772: the arguments, the texts, the four test files. Before M3, because its tests for a parent use them.
- **M5** #774: the declarations and the check.
- **M6** #297: the analyzer, its tests, Fleet's suppression, `docs/diagnostics.md`, `AGENTS.md` and the query guide.
- **M7** Build and test once, push, pull request.

M1 and M2 touch only CodeCoverage, which is in production. M3 and M4 share files, so they are done by one hand. M5 and M6 stand alone.

## 6. Log

- 2026-12-14: #845 merged. Three investigations; S3 done; this file written.
- 2026-12-14: the owner answered Q1 and Q2. S1, S2 and S4 done; the test repository's branches are deleted and its pull requests closed.
- 2026-12-14: M1, M2, M5 and M6 written. M5's check found nine projects, and the root's build files, with outside files that no input named; all are declared now, and a change to `gs1-corpus.json`
  selects its tests.
- 2026-12-14: M3 and M4 written. Built, and the tests of what changed run once on RavenDB: 153 in `MintPlayer.Spark.Tests`, 469 in `CodeCoverage.Tests`, 52 in `Mercator.Tests`, 23 for SPARK070, 20 for the
  client, the specs of the two pages and the popup, and M5's check. The browser tests and the other databases are left to CI.
- 2026-12-14: the owner asked whether the library changes are released at all, and whether cherry-picks keep them back. Checked: all 81 packages on nuget.org and npm held the code of master up to #845, and
  both release lines take master whole since 2026-11-11. So nothing here changes for releases.
- 2026-12-14: the .NET release of #845 was cancelled by a stalled image download, so D16 was added.
- The same day: the owner answered both questions (§4).
