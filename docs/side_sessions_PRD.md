# Side sessions: why a class takes both a session and a store: PRD

Issue: [#775](https://github.com/MintPlayer/MintPlayer.Spark/issues/775), "Check why some classes inject both an
IDocumentSession and IDocumentStore".
- **The milestones and the log** are in [`side_sessions_plan.md`](side_sessions_plan.md).
- **The rule this applies** (#536 D50, `relational_providers_PRD.md`): a scoped service injects `ISparkSession`; a retry
  in the same scope calls `Clear()` and reads again; only a genuinely separate unit of work opens a session of its own,
  with the reason written at the call.

Status (2026-12-07): **investigated and decided; being built** (plan §1).

## 1. Goal

The issue's literal question is answered: since #756, no class takes RavenDB's `IDocumentSession` together with
`IDocumentStore`. What remains is the neutral pair, `ISparkSession` with `ISparkStore`. For each such class this PRD
settles whether its second session (`store.OpenSession()`) is a separate unit of work or a habit:
- a habit goes: the class uses the request session it already has, and drops the store when nothing else uses it;
- a separate unit of work stays, and its reason is written at the call, so the next audit finds it in the code.

No behaviour changes, except D5's fix of a defect found on the way.

## 2. Findings

Three read-only passes at master `267404367` (2026-12-07): the library classes, the app classes, and an inventory that
looked for the pair by any means, not only `[Inject]` fields. Each verdict below was then checked by hand against the
code (plan §3).

**20 classes get both** (paths under `libs/` or `apps/`). The line numbers are their `OpenSession()` calls at
`267404367`. "No comment" and "commented" describe that commit; D4 adds the missing reasons.

| Class | Side sessions | What they are |
|---|---|---|
| `DatabaseAccess` | 287, 330, 520, 632 | Probes: the store's answer, apart from the request. 287 asks whether a stored row holds a natural id; on RavenDB and InMemory the request session would also count a document it only holds (RavenDB's `StoreEntityInUnitOfWork` adds to `DocumentsById`, which `ExistsAsync` reads first). 330 loads the stored row for the Edit gate (reason at 320). 520 and 632 are commented. |
| `SparkReadAccess`, `ReferenceTargetValidation`, `ReplicaCapture` | 43; 96; 91 | Probes, commented. |
| `OidcApplicationMemberActions` | 45 | Commented: keeps the unit of work clean. |
| `MessageBus` | 61 | `BroadcastAsync` commits the message now, apart from the request. The outbox path rides the request's save. No comment. |
| `ModerationInterceptor` | 159 | The lock check runs for every row of a selection. The relational and in-memory sessions charge each `ExistsAsync` to their 30 requests (D3). |
| `SparkAppManager` | none | It holds the store to pass to `OidcMachineClients.DeleteAsync`: the OIDC client goes after the App's commit, outside the request session's optimistic concurrency (D3). |
| `OidcApplicationInterceptors`, `OidcResourceInterceptors` | 381; 81 | After-save audits (D2 c). No comment. |
| `McpPlanner` | 150, 171, 560, 581 | Proposing writes nothing the checks loaded; the claim races under optimistic concurrency; the records are written beside an apply that ran apart, or after a failed one. 150 and 171 are commented. |
| `OidcInvitations` | 82, 105 | Lookups that must not collide with an id the request session tracks as another type. 82 is commented. |
| `SparkOrganizations` | 53, 79, 93, 114, 158, 214, 280, 302, 321 | Each public operation is a complete unit of work. Run on the request session, it would also commit whatever its caller had pending. `AcceptAsync` reads "from storage, not the request's cache"; the personal organization's creation races under an empty version. |
| `CommitGraphReader` (CodeCoverage) | 264, 311 | Independent commits: a view stamp written in a read path, and a state flip that must commit before its broadcast. Each attempt of their retry loops opens a fresh session. No comment. |
| `RunPipeline` (SeoTester) | 87 | Live progress, mid-batch. Commented. |
| `DrawingService` (Mercator) | 293, 325, 346, 353, 447, 533, 594, 953 | Cleanup after the drawing's own commit (293–353), in streams and batches; content writes that commit ahead of the drawing's save (447, 533, 594; 447's retry is commented); a fresh read of the winner after a lost write (953). |
| `MercatorSnapshotContent` (Mercator) | 40, 72, 97, 138, 145, 168, 186 | Frozen content committed by itself (40, 138); large content documents read apart from the request (72, 145); the content swap ahead of the drawing's save (97); the batched copy (168, 186). |
| `DrawingUploadHandler` (Mercator) | 198, 297, 352, 376 | 198 is commented ("Read apart from the request's session"); a content write ahead of the drawing's save; a read of the winner; an abort with no request save. |
| `GitHubAccessService` (CodeCoverage), `ScatterRegistrationOffsetsAction` (Fleet) | none | The store serves `WaitForConsistencyAsync` and `GetCollectionName`, which only the store has. |

**Found, but not a pair:** the identity provider's registration endpoints (`Register.cs`), `ConnectedApplications` and
`ModerationAccountDeletion` inject the store alone and open the request's unit of work from it. They are outside this
issue (O1).

## 3. Design (Claude, 2026-12-07, from §2's evidence; no owner question was open)

- **D1. The scope is the 20 classes that get both.** A class that takes only the store is not what the issue asks
  about (O1).
- **D2. A side session stays when it is a separate unit of work**, for one of these reasons, written at the call:
  - **(a) a probe:** the store's answer, which the request session's tracking must neither colour nor collect;
  - **(b) an independent commit:** a write that commits now, whatever the request does after it (a broadcast, live
    progress, a claim, a record, content committed ahead of the row that refers to it, cleanup after a commit);
  - **(c) after-save work:** `RunIsolatedAsync` logs and swallows a failed after-save hook. A write such a hook left
    pending in the request session would be committed by the request's next save, in a batch;
  - **(d) the request budget:** work per row, streamed or batched, that would spend the request session's 30 requests
    (RavenDB's `MaxNumberOfRequestsPerSession`, and the relational and in-memory sessions' own budget of 30);
  - **(e) a large document read apart:** the request's save would change-track a document it never changes (Mercator's
    content documents have no size cap, its D33);
  - **(f) a read after a lost write:** the winner's state, fresh;
  - **(g) a self-contained operation:** a public API whose every call is its own unit of work (`SparkOrganizations`).
- **D3. No side session is a habit: all of them stay.** The issue's two candidates were checked down to the stores,
  and both have a reason.
  - **`ModerationInterceptor.IsLockedForCallerAsync`** runs for every row of a selection.
    `SparkSelectionResolver` loads a selection through `GetPersistentObjectsByIdAsync`, which runs the after-load
    hint per object; a delete-many then runs the before-delete per row.
    - RavenDB 7.2.9's session `ExistsAsync` spends none of the session's requests. Its IL calls
      `KnownMissingIds.Contains`, `DocumentsById.TryGetValue` and a `HeadDocumentCommand`, with no
      `IncrementRequestCount`.
    - The relational and in-memory sessions call `Request()` in `ExistsAsync`, against a budget of 30
      (`RelationalSparkSession` lines 55 and 63, `InMemorySparkSession` lines 44 and 55).
    - On the request session, a selection of about 30 moderatable rows would therefore fail on those stores.
  - **The OIDC client's delete after an App's.** `WithAppAsync` turns on optimistic concurrency in the request session
    (`SparkAppManager` line 337). On the request session, the client's delete would carry the version it loaded, which
    the side session does not ask for on RavenDB.
    - Moving it would also make `OidcMachineClients.DeleteAsync` and the revocation cascade take a session parameter,
      the shape #536 D50 moves away from.
- **D4. Every side session says why at the call**, in one line, where none did. A class whose every session has the
  same reason says it once, on the class (`SparkOrganizations`, `MercatorSnapshotContent`). The test for the issue's
  "where none exists" (a test for the moderation lock and for an App's deletion) was conditional on a change. Nothing
  changes there, and both are covered already:
  - the lock: `ModerationToolsTests.S_MOD_D_…` and `A_locked_post_loads_without_Edit_and_Delete_…`;
  - an App's deletion: `SparkAppTests` (its client goes with it).
- **D5. A defect found on the way is fixed here (rule: one PR per task), filed as #794.**
  - **Where:** `AppInstallationManager.RemoveAllAsync` and `NarrowAsync` load each installation's grant, and
    `RemoveAllAsync` also its owner's registry, one at a time in the request session.
  - **Effect:** an App installed on about 15 accounts could not be deleted, and on about 28 not narrowed, on every
    store.
  - **The fix:** each list is loaded once, before the loop. The loop then finds them tracked: no request on RavenDB,
    and "one loaded already is the tracked instance (no query)" on a relational store (`RelationalSparkSession` line
    155).
  - **The test:** `SparkAppManagementTests.An_App_installed_on_more_accounts_than_a_session_has_requests_is_narrowed_and_deleted`,
    with 32 installations.
- **D6. `CommitGraphReader`'s attempt loops stay.** Each attempt opens a fresh side session for its own commit. The
  `Clear()` rule governs the request session (no new scope for a retry), and a side unit of work's retry is its own.

## 4. Per project: what changes

- **`libs/apps`:** D5's fix in `AppInstallationManager`, and D4's comment in `SparkAppManager`.
- **`libs/spark`, `libs/messaging`, `libs/mcp`, `libs/organizations`, `libs/moderation`, `libs/identity_provider`:**
  D4's comments only.
- **`apps/CodeCoverage`, `apps/Mercator`:** D4's comments only.
- **`tests`:** D5's test.

## 5. Out of scope

- **O1. Store-only classes that open the request's unit of work:** `Register.cs`' endpoints, `ConnectedApplications`,
  `ModerationAccountDeletion`. Whether they should inject the request session instead is the same question for another
  class shape, and a separate issue.
- **The primary constructors** of `McpPlanner`, `OidcInvitations` and `SparkOrganizations` (the repository prefers
  `[Inject]` fields): unrelated to the sessions, so they stay.
