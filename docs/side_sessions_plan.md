# Side sessions: plan

Issue [#775](https://github.com/MintPlayer/MintPlayer.Spark/issues/775). Branch `feat/775-side-sessions`. The findings
and decisions are in [`side_sessions_PRD.md`](side_sessions_PRD.md).

## 1. Status (2026-12-07)

**Decided (PRD D1–D6). M1–M3 done: pushed, and the pull request is open. CI is the sweep.**

**Resume here:**
- **Branch:** `feat/775-side-sessions`, from master `267404367` (#779 merged). Rebase it when master moves on; never
  merge master into it.
- **Next:** CI's result, then the owner's review. Not queued without the owner's word.
- **Running one class locally** (no sweeps: CI is the sweep): `SPARK_TEST_DATABASE=RavenDB` with
  `RAVENDB_LICENSE='C:\Repos\MintPlayer.Spark\.secrets\raven-license.log'`.

## 2. Milestones

- **M1. The reasons at the calls** (PRD D4), where none was written:
  - `DatabaseAccess` 287;
  - `MessageBus` 61;
  - `ModerationInterceptor` 159;
  - `SparkAppManager` 251;
  - the two OIDC after-save interceptors;
  - `McpPlanner` 560, 581;
  - `OidcInvitations` 105;
  - `SparkOrganizations`, once on the class;
  - `CommitGraphReader` 264, 311;
  - Mercator: `DrawingService`, `DrawingUploadHandler`, and `MercatorSnapshotContent` (once on the class).
- **M2. The installations' request budget** (PRD D5).
  - Red first: `SparkAppManagementTests.An_App_installed_on_more_accounts_than_a_session_has_requests_is_narrowed_and_deleted`
    on RavenDB.
  - Then `AppInstallationManager.RemoveAllAsync` and `NarrowAsync` load the grants and registries once, before the
    loop.
- **M3. Verify and ship.**
  - Build the touched projects.
  - Run D5's test green.
  - Push, and open the pull request. CI is the sweep.

## 3. Log

- **2026-12-07: the investigation.** Three read-only passes at `267404367`: the library classes, the app classes, and an
  inventory of the pair by any means. They found 20 classes, three of them not in the issue's comment: `McpPlanner`,
  `OidcInvitations` and `SparkOrganizations`. Checked by hand:
  - **After-save hooks:** `RunIsolatedAsync` logs and swallows a failure (`SparkInterceptorPipeline`, lines 40–44),
    which is D2 (c)'s reason. `ModerationAudit` writes in its own session too.
  - **`UpdateWhereAsync`** runs now, set-based, not at the save (`ISparkSession`, line 250). So the revocation cascade
    leaves nothing pending in the session it is given.
  - **`SparkOrganizations`:** each public operation saves by itself. `AcceptAsync` says "Read from storage, not the
    request's cache".
  - **Mercator:** the content documents read in side sessions have no size cap (its D33). `DrawingUploadHandler` 198
    already says "Read apart from the request's session".
- **2026-12-07: the two candidates reversed (PRD D3).** The draft had the moderation lock check and the App's client
  delete as habits.
  - **The moderation lock check.** `GetPersistentObjectsByIdAsync` runs after-load per object, and
    `SparkSelectionResolver` loads selections through it.
    - RavenDB: the IL of RavenDB.Client 7.2.9's `AsyncDocumentSession.ExistsAsync` was read by reflection
      (`Module.ResolveMethod` over its state machine's `MoveNext`). It makes no `IncrementRequestCount` call.
    - The relational and in-memory sessions do count it: `Request()`, budget 30.
  - **The App's client delete.** `WithAppAsync` leaves the request session under optimistic concurrency.
  - The same IL reading showed that a RavenDB session's `Delete` adds the id to `KnownMissingIds`, and that
    `StoreEntityInUnitOfWork` adds the document to `DocumentsById`. Both are what `ExistsAsync` reads first: that is
    the evidence for `DatabaseAccess` 287's comment.
- **2026-12-07: D5 found.** Reading `SparkAppManager.DeleteAsync` led to `AppInstallationManager.RemoveAllAsync`: two
  loads per installation in the request session. `NarrowAsync` makes one. `MaxInstallationsPerOwner` (100) bounds the
  installations of an owner, not of an App, so an App's installations have no bound.
- **2026-12-07: M2, red then green, on RavenDB.**
  - **Red:** before the fix, the new test failed in `NarrowAsync` → `OidcMachineClients.WithdrawGrantAsync` →
    `LoadAsync`: "The maximum number of requests (30) allowed for this session has been reached".
  - **Green:** after it, `SparkAppManagementTests` and `SparkAppTests` passed, 17 of 17.
  - **Build:** Mercator built with no `cref` warning for the class remark.
