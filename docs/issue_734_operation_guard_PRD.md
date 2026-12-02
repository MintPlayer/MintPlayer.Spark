# #734: a refused New, and telling the user why

Status: **parked (owner, 2026-12-02).** `DisableActions` with `AddNotification` is the pattern (D1). The owner:
"refused-new (throwing exceptions) is currently out-of-scope, you can keep the issue - we'll look at it later". The
notification itself gets its own pull request and PRD; #734 resumes later from this branch, which holds M0 and this
record. Plan: [issue_734_operation_guard_plan.md](issue_734_operation_guard_plan.md).

## 1. Problem

- Mercator limits a user to a number of drawings (its D29 quota). Its first cut threw `SparkValidationException` from
  `DrawingActions.OnNewAsync`. The create page showed the reason in its alert, but:
  - the page still drew the form, so Save created the drawing anyway (fixed on the client, plan M0);
  - `POST /spark/po/create` never calls `OnNewAsync` (`Create.cs:57` checks the type's New right only), so a direct
    POST skips the refusal.
- An app needs one place for such a rule, which holds both where the operation is offered and where it is written,
  and a way to tell the user why on the page they are looking at.

## 2. Decisions

| # | Decision | Evidence |
|---|---|---|
| D1 | **The established pattern: `poOrQuery.DisableActions(...)` along with `poOrQuery.AddNotification(...)`.** An operation the user may not do now is disabled in `OnDisableActionsAsync`; the same object carries a notification saying why. No new hook. | Owner, 2026-12-02: "The established mechanism is definitely to let developers call AddNotification on a SparkQuery or PersistentObject. That probably means we can forget about the interceptor-hooks and make this the established pattern. poOrQuery.DisableActions(...) along with poOrQuery.AddNotification". §3.1: the hook already runs when a page loads and when an action is submitted. §3.4: the hook's target is the PersistentObject or the query's per-request collector. |
| D2 | **A notification is drawn on the page, as a `<bs-alert>`**: the create, detail and edit pages and the query list. Not the bell. | Owner, 2026-12-02: "that's the notification bell, not a <bs-alert> that's shown on the spark-po-create, spark-po-detail and spark-query-list pages. Each of those should be allowed to render a <bs-alert> - people won't click the notification bell in the navbar when a create/update fails". The bell (#710 D1, `notification_bell_PRD.md:16`) stays the one UI for `Notify` messages and live notifications, which are events; a page notification is the page's state, like its validation errors. Earlier, 2026-12-02: "A SparkQuery should certainly be able to render a notification, similar to how a PersistentObject does it. Vidyano supports it and it makes sense". |
| D3 | **Not `IsAllowedAsync`.** | §3.3. |
| D4 | **Everything else considered is rejected in favour of D1** (§4). | Owner, 2026-12-02: "You can mark all other ideas as considered-but-rejected-in-favor-of". |

## 3. Findings (investigation, 2026-12-02)

Four read-only investigations, then the load-bearing lines read again by hand. The paths below are under
`libs/spark/MintPlayer.Spark/` unless they say otherwise.

### 3.1 `OnDisableActionsAsync` already runs at both moments

- It is asked when a page loads and again when an action is submitted. The doc comment of `IDisablable`
  (`MintPlayer.Spark.Abstractions/IDisablable.cs:5-19`) says so, and the owner made it the single authority: "we should
  always go through OnDisableActionsAsync" (`docs/issue_467_query_selection_PRD.md:238`; #460 D13, #467 D12/D13).
- **Load:** a list gets `QueryResult.DisabledActions` and a detail page gets `PersistentObject.DisabledActions`
  (`PersistentObjectReadPath.cs:66`). The grid drops New when it is withheld
  (`ng-spark/grid/src/spark-query-grid.component.ts:427-431`).
- **Write:** create and update run the gate after every row gate, judged on the stored entity
  (`Services/DatabaseAccess.cs:394-399`); delete and the custom actions run it too. A disabled action answers 403.
- **Context** (`Actions/DisableActionsContext.cs:55-91`): `Phase` (Load or Submit), `TargetKind` (Query or
  PersistentObject), `ActionName`, `Id`, `Entity` (null on a create), `Query`, `Parent`, `ParentType`. It has no user:
  the actions class injects it, as `MercatorAccess` already does.
- The rule must answer for both target kinds: the list asks with Query, the create with PersistentObject and no
  entity.

### 3.2 What it does not do yet

| Gap | Evidence |
|---|---|
| **G1** No notification on a PersistentObject or a query result. | `MintPlayer.Spark.Abstractions/PersistentObject.cs`, `QueryResult.cs`: no such property; nothing in `ng-spark/po-detail`, `po-edit`, `models` |
| **G2** `/po/new` does not ask the disabled-actions gate: the New right, the scaffold, then `OnNewAsync`. A typed `/po/drawing/new` draws the form, and Save is refused. | `Endpoints/PersistentObject/New.cs:99-124` |
| **G3** The create page shows Angular's generic HTTP message for anything but a 400, so a 403's text never reaches the user. | `ng-spark/po-create/src/spark-po-create.component.ts:254-261` |
| **G4** The edit page reads neither `disabledActions` nor a 403: it draws the form for an object whose Edit is disabled. | grep of `ng-spark/po-edit/src` for `disabledActions`/`403`: no hits |
| **G5** A count followed by a create is not atomic: two concurrent creates at 4 of 5 both pass. | by construction |

### 3.3 Why not `IsAllowedAsync`

`IsAllowedAsync(action, T entity)` is the row-security layer: "ownership, tenant isolation, or any other per-row
policy". Its `false` becomes a 404 "so existence isn't leaked" (`Actions/DefaultPersistentObjectActions.cs:276-297`).
For a quota the list still offers New (the grid asks only the type right and `disabledActions`, and there is no row to
ask about before a create), the save gets a reasonless 404, and a "not now" rule would sit in the rights layer.

### 3.4 Where `AddNotification` lands

- `IDisablable` is implemented by `PersistentObject` (`PersistentObject.cs:8`) and by the framework's collector
  `DisabledActionSet` (`Services/DisabledActionsEvaluator.cs:51`). At load the hook's target is the object being
  returned, or the collector whose names become `QueryResult.DisabledActions`; at submit it is a collector judging
  the stored state (`IDisablable.cs:16-19`).
- `SparkQuery` itself cannot carry it: `ModelLoader` hands out one shared instance, so a per-request change would
  leak to every user (`Queries/SparkQueryContext.cs`, remarks).
- The result is built in `QueryExecutor.ExecuteQueryAsync`, where `DisabledActions` is set (`Services/QueryExecutor.cs:356`,
  `:404`, `:448`). The grid reads it off every result in `toPage`/`applyPage` and through a server render's
  transferred page (`spark-query-grid.component.ts:827`, `:1418-1439`).
- A query response has no client-operation envelope (`Endpoints/Queries/Execute.cs:43`, `Results.Json(result)`), so
  `IClientAccessor.Notify` from a query hook is dropped; it would also pop out on every page and search.

## 4. Considered, rejected in favour of D1

| Idea | Why not |
|---|---|
| Refuse in `OnNewAsync` (Mercator's first cut) | Guards `/po/new` only; `/po/create` never calls it. |
| Also refuse in an `IBeforeSave<T>`, or have `/po/create` re-run `OnNewAsync` | The rule written twice, or run twice. Owner: "All of your suggestions would duplicate the validation code the developer writes." |
| New interfaces `INewPersistentObjectHook` / `IEditPersistentObjectHook`, called at both moments (the owner's first idea) | `OnDisableActionsAsync` already is that hook. It would also contradict #460 D13 / #467 D12-D13 (single authority), #467 D31(c) (no insert/update split), reference add-new D2 ("don't create new methods") and #264 ("keep the Spark api surface small and lean"). |
| Trim and eject the overlapping mechanisms (three row gates, three load hooks, the custom-action gate) | It came with the new interfaces; D1 keeps the framework as it is. |
| `IsAllowedAsync` | §3.3. |
| Hide or show-disabled, a reason on a disabled action, a reason in the 403 | The owner: "this may drift too far from the ideology". The notification says why. |
| One `Notification` property on the query result, set in `OnQueryAsync` | A second place for queries; D1 puts it on the object `DisableActions` is on, for objects and queries alike, and as a list (`Add`). |
| `Notify` (the bell) | Dropped on a query response (§3.4); and the owner: "people won't click the notification bell". |

## 5. Design

- **P1 `AddNotification`** on the object `OnDisableActionsAsync` gets: `AddNotification(TranslatedString message,
  NotificationKind kind = Info)` and a `string` overload, beside `DisableActions` on `IDisablable`. `NotificationKind` is
  the existing one (Info, Success, Warning, Error; `ClientOperations/NotificationKind.cs`). The interface keeps its
  name: a rename would touch every override (6 in production, about 7 in tests) for a word, and it stays the object
  the disable hook gets; its doc says it now also carries the why.
  - `PersistentObject` implements it, so any hook holding the object adds one too: `OnLoadAsync`, `OnNewAsync`,
    `OnRefreshAsync`, `OnDisableActionsAsync`.
  - The query's collector implements it; its notifications go onto `QueryResult` with its disabled actions.
  - At submit the target is a collector and the answer is the 403: a notification added there is dropped.
- **P2 The wire:** `notifications: [{ message, kind }]` on `PersistentObject` and `QueryResult`. Output only: a
  posted object's notifications are ignored.
- **P3 The pages** draw one `<bs-alert>` per notification above their content, the colour from the kind (Info → info,
  Success → success, Warning → warning, Error → danger): `spark-po-create`, `spark-po-detail`, `spark-po-edit`, and the
  query list. The list's are drawn by the grid, which the list page and a detail page's sub-query cards share, so a
  sub-query shows its own.
- **P4 The disable holds wherever the operation is offered** (G2–G4): `/po/new` asks the disabled-actions gate, so a
  typed URL is refused and the create page (M0) shows no form; the create page shows a 403's or 429's message; the
  edit page draws no form when Edit is disabled.
- **P5 A counted quota is a soft limit** (G5), and the guide says so.

Mercator, after the merge:

```csharp
public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
{
    if (access.UserId is { } userId && await drawings.DrawingQuotaRefusalAsync(userId, CancellationToken.None) is { } refusal)
    {
        target.DisableActions("New");
        if (context.TargetKind == DisableActionsTargetKind.Query)
            target.AddNotification(refusal, NotificationKind.Warning);
    }
}
```
