# #734: a refused New, and telling the user why

Status: **D1–D3 decided (owner, 2026-12-02); Q2–Q4 open.** Plan: [issue_734_operation_guard_plan.md](issue_734_operation_guard_plan.md).

## 1. Problem

- Mercator limits a user to a number of drawings (its D29 quota). Its first cut threw `SparkValidationException` from
  `DrawingActions.OnNewAsync`. The create page showed the reason in its alert, but:
  - the page still drew the form, so Save created the drawing anyway (fixed on the client, plan M0);
  - `POST /spark/po/create` never calls `OnNewAsync` (`Create.cs:57` checks the type's New right only), so a direct
    POST skips the refusal.
- The alternatives I offered next (also refuse in an `IBeforeSave<T>`, or have the create re-run `OnNewAsync`) make
  the developer write the rule twice, or run it twice. The owner, 2026-12-02:
  - "All of your suggestions would duplicate the validation code the developer writes."
  - They proposed an interceptor "the Spark-framework calls at both places", with working names
    `INewPersistentObjectHook` and `IEditPersistentObjectHook`, and asked for a team to investigate: "We will have to
    make sure we don't provide too many overlapping mechanisms though."
  - On refusing New from `IsAllowedAsync`: "the user wouldn't see why he can't create a new drawing. Then we would
    have to extend the Disable mechanism [...] to allow both not-showing an action and showing-as-disabled an action.
    [...] I think this may drift too far from the ideology."
  - Then: "Another option we have is to keep the current framework functionality as-is, but use DisableActions or
    IsAllowedAsync to remove/disallow the action, and just show a notification on the SparkQuery saying that the user
    already has the max number of drawings <<--- I like this better really".

## 2. Findings (investigation, 2026-12-02)

Four read-only investigations, then the load-bearing lines read again by hand. The paths below are under
`libs/spark/MintPlayer.Spark/` unless they say otherwise.

### 2.1 The hook that already runs at both moments: `OnDisableActionsAsync`

- It is asked when a page loads and again when an action is submitted. The doc comment of `IDisablable`
  (`MintPlayer.Spark.Abstractions/IDisablable.cs:11`) says so, and the owner made it the single authority: "we should
  always go through OnDisableActionsAsync" (`docs/issue_467_query_selection_PRD.md:238`; #460 D13, #467 D12/D13).
- **Load:** a list gets `QueryResult.DisabledActions` and a detail page gets `PersistentObject.DisabledActions`
  (`PersistentObjectReadPath.cs:66`). The grid drops New when it is withheld
  (`ng-spark/grid/src/spark-query-grid.component.ts:427-431`).
- **Write:** create and update run the gate after every row gate, judged on the stored entity
  (`Services/DatabaseAccess.cs:394-399`); delete and the custom actions run it too. A disabled action answers 403.
- **Context** (`Actions/DisableActionsContext.cs:55-91`): `Phase` (Load or Submit), `TargetKind` (Query or
  PersistentObject), `ActionName`, `Id`, `Entity` (null on a create), `Query`, `Parent`, `ParentType`. It has no user:
  the actions class injects it, as `MercatorAccess` already does.
- **So the quota can be expressed today:** disable New when the user is at the limit. The list's New button goes,
  and a crafted `POST /po/create` gets 403. The rule must answer for both target kinds, because the list asks with
  Query and the create with PersistentObject and no entity.

### 2.2 What it does not do

| Gap | Evidence |
|---|---|
| **G1** No reason: `DisableActions(params string[])` takes names only, and the 403 always says "The action 'New' is disabled." | `IDisablable.cs:28`, `Exceptions/SparkActionDisabledException.cs:19` |
| **G2** `/po/new` does not ask it: the New right, the scaffold, then `OnNewAsync`. A typed `/po/drawing/new` URL draws the form, and Save is refused. | `Endpoints/PersistentObject/New.cs:99-124` |
| **G3** A disabled action is hidden, and nothing tells the user why. | `spark-query-grid.component.ts:427-431` |
| **G4** The create page shows Angular's generic HTTP message for anything but a 400, so a 403's text never reaches the user. | `ng-spark/po-create/src/spark-po-create.component.ts:254-261` |
| **G5** The edit page reads neither `disabledActions` nor a 403: it draws the form for an object whose Edit is disabled, and the save is refused. It loads through `/po/load`, which does ask the hook. | grep of `ng-spark/po-edit/src` for `disabledActions`/`403`: no hits; `spark-po-edit.component.ts:257` |
| **G6** A count followed by a create is not atomic: two concurrent creates at 4 of 5 both pass. | by construction |

### 2.3 Why not `IsAllowedAsync`

`IsAllowedAsync(action, T entity)` is the row-security layer: "ownership, tenant isolation, or any other per-row
policy". Its `false` becomes a 404 "so existence isn't leaked" (`Actions/DefaultPersistentObjectActions.cs:276-297`).
For a quota:

- the list still offers New: the grid asks only the type right and `disabledActions` (`spark-query-grid.component.ts:427-431`),
  and there is no row to ask `IsAllowedAsync` about before a create;
- the save gets a reasonless 404;
- a state rule ("not now") would sit in the rights layer ("never").

### 2.4 Notifications on a list: none today

- `IClientAccessor.Notify(message, kind, duration)` sends a toast as a client operation with a response
  (`Services/ClientAccessor.cs:53-64`).
- A query response is not wrapped in the client-operation envelope: `Endpoints/Queries/Execute.cs:43` returns
  `Results.Json(result)`. A `Notify` from a query hook is dropped. Even with an envelope, a toast would come back on
  every page, search and live update.
- `SparkQueryContext`, which `OnQueryAsync` gets to shape how a result is presented, carries only `Query`, `Parent`
  and `ParentType` (`Queries/SparkQueryContext.cs:35-41`).

### 2.5 The new-interface route, for the record

| Decision | What it says | New `INew…`/`IEdit…` interfaces |
|---|---|---|
| #460 D13, #467 D12/D13, D18 (`issue_467_query_selection_PRD.md:238`) | `OnDisableActionsAsync` is the single authority, asked at load, enforced at submit | a second authority |
| #467 D31(c) (`issue_467_query_selection_PRD.md:257`) | save interceptors have no insert/update split | split by operation |
| reference add-new D2 (`reference_add_new_PRD.md:87`) | owner: "don't create new methods, won't be necessary" | new methods |
| #264 (`remove_isvisible_PRD.md:349`) | owner: "keep the Spark api surface small and lean" | more surface |

The mechanisms and their overlaps (investigation report; `DPA` = `DefaultPersistentObjectActions.cs`). The counts are
production uses outside the framework core:

| Mechanism | Asked at | A throw or false gives | Uses |
|---|---|---|---|
| `OnDisableActionsAsync` | load (list, detail) and every write | 403 | 6 |
| `OnNewAsync` | `/po/new` only | 400 | 4 |
| `OnRefreshAsync` | `/po/refresh`, create, update | 400 via the rules it sets | 3 |
| `IsAllowedAsync` / `GetRowFilterAsync` / `IRowPolicy` | load, create (WITH CHECK), update, delete | 404 | 9 / 23 |
| `IBeforeSave` | create, update | 400; 429 on create only; cancel 204 | 29 |
| `IBeforeDelete`, `IDeleteReplacement` | delete | 400/429; cancel 204 | 10, 1 |
| `IAfterSave`, `IAfterDelete`, committed | after the write | logged only | 9, 8, 6 |
| `OnLoadAsync`, `IAfterLoad`, `IAfterMaterialize` | load | null → 404; throw propagates | 6, 3, 1 |
| `OnDeleteRowAsync` | removal of an AsDetail row | 400 | 1 |
| `ISparkCustomActionGate` | custom action | 400/403/429 | — |

## 3. Decisions

| # | Decision | Evidence |
|---|---|---|
| D1 | **The guard stays as it is.** An app refuses an operation it may not do now by disabling it in `OnDisableActionsAsync`, which hides it and refuses its submit (403). The list says why with a notification. No new interface, no reason on a disabled action, no hidden-or-greyed choice. | Owner, 2026-12-02: "keep the current framework functionality as-is, but use DisableActions [...] and just show a notification on the SparkQuery [...] I like this better really". §2.1: the hook already runs at both moments. |
| D2 | **Not `IsAllowedAsync`.** | §2.3: the list keeps offering New, the save gets a reasonless 404, and a "not now" rule would sit in the rights layer. |
| D3 | **A query result carries a notification, and the list renders it** (P1). | Owner, 2026-12-02: "A SparkQuery should certainly be able to render a notification, similar to how a PersistentObject does it. Vidyano supports it and it makes sense". Found on checking: Spark's `PersistentObject` has no notification either (`MintPlayer.Spark.Abstractions/PersistentObject.cs`, no such property; nothing in `ng-spark/po-detail`, `po-edit` or `models`). The create page's `<bs-alert>` shows validation errors. The toast's `NotificationKind` (Info, Success, Warning, Error; `ClientOperations/NotificationKind.cs`) gives both one shape. Whether the PersistentObject gets one in this pull request is Q4. |

## 4. Proposal for what remains (awaiting the owner)

- **P1 A notification on a query result.** `SparkQueryContext` gets a notification (a `TranslatedString` and a
  kind) that `OnQueryAsync` sets. It travels as `QueryResult.Notification`, and the query page shows it as a
  `<bs-alert>` above the grid, on every result, the way Vidyano's query notification does.
  - Mercator: `OnDisableActionsAsync` disables New at the quota, and `OnQueryAsync` on "My drawings" sets the
    notification. Both call `DrawingQuotaRefusalAsync`, which returns the reason or null, so the rule is written once.
  - Rejected: a toast (§2.4: the query response has no envelope, and it would repeat on every page and search).
  - Trap: two hooks, so the count runs twice per list load. If that matters, the actions class caches it per request.
  - **How it would be built** (spike S1, 2026-12-02; all paths already exist, so it is small):
    - Server: `OnQueryAsync` runs in `QueryExecutor.InvokeQueryHookAsync` (`Services/QueryExecutor.cs:496-541`), which
      hands the context back to `ExecuteQueryAsync` (`:351`). The result is built at `:404` and `:448`, where
      `DisabledActions` is already set; `Notification` goes beside it on `QueryResult`
      (`MintPlayer.Spark.Abstractions/QueryResult.cs:45`). The distinct-values path also runs the hook
      (`LoadSecuredRowsAsync`, `:295`) but returns no result to carry it, which is right.
    - Client: the grid reads `disabledActions` off every result in `toPage`/`applyPage`
      (`ng-spark/grid/src/spark-query-grid.component.ts:1418-1439`), and passes it through a server render's
      transferred first page (`PageExtra`, `:827`, `:1421`). The notification takes the same three steps, and the grid
      draws the `<bs-alert>` above the table, so every page, search and sub-query card shows it.
    - Still to check in M1: whether a live update builds its result through `ExecuteQueryAsync` too
      (`Live/LiveQueryCollections.cs`).
- **P2 The pages refuse up front and say so** (G2, G4, G5): `/po/new` asks the disabled-actions gate, so a typed
  `/po/drawing/new` gets 403 and the create page (M0) shows the refusal with no form. The create page shows a 403's
  or 429's message, not Angular's. The edit page draws no form when `/po/load` says Edit is disabled.
- **P3 The overlaps** (§2.5) are not this issue's: D1 keeps the framework as it is. A separate issue for the audit
  (row gates, custom-action gate, load hooks, refusal statuses).
- **P4 Not atomic, said so** (G6): the guide says a counted quota is a soft limit.

## 5. Open questions for the owner

1. ~~**Q1** P1: a notification on the query result~~ (D3, owner: yes).
2. **Q2** P2: the up-front refusal on `/po/new`, the 403 message on the create page, and the edit page's
   disabled Edit, in this pull request (recommended: they are the same defect as M0), or not?
3. **Q3** P3: file the overlap audit as its own issue (recommended), or drop it?
4. **Q4** D3: the PersistentObject has no notification either. Give it the same one in this pull request
   (recommended: one shape, `{ message: TranslatedString, kind: NotificationKind }`, on `QueryResult` and
   `PersistentObject`; a hook sets it on the object it returns from `OnLoadAsync`, `OnNewAsync` or `OnRefreshAsync`,
   and the detail, create and edit pages draw it as a `<bs-alert>`), or only the query now?
