# Six Spark issues before Mercator's Stage 4: PRD and plan

Status: **PRD, waiting for the owner's answers to Q1 and Q2** (2026-12-14). Branch `fix/spark-six-issues`, one pull request.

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
- **D2 — Dependents are moved first, and the branch is deleted only when all of them moved** (#742). When the list or one move fails, the branch stays and it is logged. A branch too many costs
  nothing. Rejected: keeping the branch whenever something is based on it, because those pull requests then stay on a dead branch; and GitHub's own setting, which goes round the app's policy.
- **D3 — The default branch and a protected branch are never deleted, and nothing based on them is moved.**
- **D4 — A moved pull request gets one comment** that says why, and how to rebase it after a squash. It is a comment of its own, not the coverage comment.
- **D5 — Only GitHub.** The other two forges have no branch delete yet. Branches that a person deletes, and those of the dependency updates, are left alone.

### A refused New

- **D6 — The owner's pattern of 2026-12-02 stands** (F3). The issue closes with that, and the guide says that a throw in `OnNewAsync` guards only the page.
- **D7 — The rule is asked at every save, with the parent.** Also for the check before a confirmation and for a type without a class. An update is asked as it is today.
- **D8 — What `/po/new` answers when New is disabled:** Q1.
- **D9 — The edit page shows the notifications and no form when Edit is disabled,** and the create page shows the text of every refusal, not only of a 400.

### The C# client

- **D10 — The missing arguments are added** (F4), and `SetValue` is documented as the way to set a value. No wrapper round the object: it would be a second model to keep equal.
- **D11 — The four test files with the most objects built by hand move to the client's New.** The rest moves when somebody works on it. Rejected: all 45 at once, which is a large change with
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
- Fleet's `PeopleWithEmail` gets a suppression with its reason. Test projects are left out, as SPARK069 does. There is no automatic fix, because the right rule is the app's.

## 3. Spikes

| # | Question | How | Decides |
|---|---|---|---|
| S1 | What does a 409 hold with two Apps, can one read the other's request, and is a new request accepted right after that one fails? | `SparkTest` (Q2) | D1. If a new one is refused, D1 needs a wait |
| S2 | May the App change a base with the rights it has, also for a fork's pull request? Is the move done when the delete follows at once? | `SparkTest` (Q2) | D2. If not, a check before the delete |
| S3 | Does Nx select a project through a declared outside file? | **Done, yes** (F5) | D12 |
| S4 | Can the check read the project graph fast enough on CI? | Locally, timed | D13. Over 60 s: the check reads the project files, with dependencies from the graph's cache |

## 4. Open questions for the owner

- **Q1 — What does the create page show when New is not possible now,** for somebody who opens its address directly? It decides D8.
  - **A (advice):** the server answers normally, with the notification and "New is disabled". The page shows the notification and a Back button, and no form. The app says why in one place, and Mercator's
    second notification goes.
  - **B:** the server refuses with a 403, as the parked PRD says (its P4). The page shows a general text, because a 403 doesn't hold the reason.
  - In both the save is refused.
- **Q2 — May Claude use the test repository `PieterjanDeClippel/SparkTest` for S1 and S2?** It means a few branches and pull requests there, that are merged or closed, and deleted afterwards. Both Apps are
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
