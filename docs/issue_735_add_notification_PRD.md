# #735: `AddNotification` on a PersistentObject or a query, drawn as a `<bs-alert>` on the page

Status: **design (2026-12-02).** Plan: [issue_735_add_notification_plan.md](issue_735_add_notification_plan.md).

## 1. Problem

- An app that withholds an action (`OnDisableActionsAsync` → `target.DisableActions("New")`) hides the button and
  refuses the submit (403), but cannot say why. Mercator's drawing quota is the case: past the limit, New is simply
  gone from "My drawings".
- Spark has no page notification. `PersistentObject` and `QueryResult` carry none
  (`libs/spark/MintPlayer.Spark.Abstractions/PersistentObject.cs`, `QueryResult.cs`), and nothing in ng-spark's
  `po-create`, `po-detail`, `po-edit` or `models` draws one.
- `IClientAccessor.Notify` is not it. It is an event, shown by the notification bell (#710 D1,
  `docs/notification_bell_PRD.md:16`); and a query response has no client-operation envelope
  (`libs/spark/MintPlayer.Spark/Endpoints/Queries/Execute.cs:43`, `Results.Json(result)`), so a `Notify` from a query
  hook is dropped.

## 2. Decisions

| # | Decision | Evidence |
|---|---|---|
| D1 | **`poOrQuery.DisableActions(...)` along with `poOrQuery.AddNotification(...)` is the established pattern** for "not now, and here is why". | Owner, 2026-12-02: "The established mechanism is definitely to let developers call AddNotification on a SparkQuery or PersistentObject. That probably means we can forget about the interceptor-hooks and make this the established pattern. poOrQuery.DisableActions(...) along with poOrQuery.AddNotification". The alternatives are recorded as rejected in `docs/issue_734_operation_guard_PRD.md` §4 (on branch `fix/734-refused-new`). |
| D2 | **A notification is drawn on the page as a `<bs-alert>`**: the create, detail and edit pages and the query list. The bell stays for `Notify` messages and live notifications. | Owner, 2026-12-02: "that's the notification bell, not a <bs-alert> that's shown on the spark-po-create, spark-po-detail and spark-query-list pages. Each of those should be allowed to render a <bs-alert> - people won't click the notification bell in the navbar when a create/update fails". Earlier: "A SparkQuery should certainly be able to render a notification, similar to how a PersistentObject does it. Vidyano supports it and it makes sense". |
| D3 | **Its own pull request**, before Mercator uses it. #734 (a refused New) is parked. | Owner, 2026-12-02: "No that will make the pull-request too large. refused-new (throwing exceptions) is currently out-of-scope [...] for now we just need to create a new feature branch for the AddNotification stuff on the PO and Query + pull-request - then switch to our mercator branch, and handle the quota like this: more than 5 ? => disableActions and AddNotification()". |
| D4 | **The message is a `TranslatedString`**, with a `string` overload that wraps it (`TranslatedString.Create`). A single text shows in every language: the server and the client fall back to the first translation there is. | `libs/model/MintPlayer.Spark.Model/TranslatedString.cs:22-34` (`GetValue`'s fallback), `:44` (`Create`); on the wire an object of translations, or a key string (`:92-110`). |
| D5 | **The kind is the existing `NotificationKind`** (Info, Success, Warning, Error), numeric on the wire like `Notify`'s. | `MintPlayer.Spark.Abstractions/ClientOperations/NotificationKind.cs`; `ng-spark/client-operations/src/operations.ts:8-13`. |

## 3. Findings (two read-only investigations, 2026-12-02; key lines read again by hand)

Server paths are under `libs/spark/MintPlayer.Spark/`, client paths under `libs/node_packages/ng-spark/`.

### 3.1 Where the object a hook touches reaches the client

| Path | The hook's instance is the one serialized? | Evidence |
|---|---|---|
| `/po/load` (detail, edit; also the live socket and share links) | yes: `OnLoadAsync`'s object, then `IAfterLoad`, then `OnDisableActionsAsync` with the object itself as target | `PersistentObjectReadPath.cs:55-66`, `Services/DisabledActionsEvaluator.cs:79-110` ("The object itself is the target"), `Get.cs:54`; live `Live/LiveSubscription.cs:227`, diffed by top-level field (`LiveDiff.cs:90`) |
| `/po/new` (create page, picker add-new, AsDetail rows) | yes: `OnNewAsync`'s args carry the object that is returned | `Endpoints/PersistentObject/New.cs:121-123`, `NewInvoker.cs:94` |
| `/po/refresh` | yes, a fresh scaffold the hook fills | `Refresh.cs:133`, `:182` |
| `/po/create`, `/po/update` | **no**: the response is a fresh reload (`OnLoadAsync` and the disable hook run again); a save hook's additions are lost | `SaveResponsePresenter.cs:48`, `:67` |
| `/queries/execute` and the live query push | the query's `DisabledActionSet` collector; its names become `QueryResult.DisabledActions` | `QueryExecutor.cs:356`, `:411`, `:455`; `DisabledActionsEvaluator.cs:120-139`; live `LiveSubscription.cs:262` through the same `QueryReadPath` |
| MCP tools | rebuild compact nodes and drop `DisabledActions` | `libs/mcp/.../SparkGenericTools.cs:175-183`, `SparkMcpResult.cs:49-73` |

### 3.2 Inbound and JSON

- `PersistentObject.DisabledActions` is getter-only (`PersistentObject.cs:76`), so a posted body never binds it; a
  getter-only `Notifications` is output-only the same way. The C# client (`libs/client/MintPlayer.Spark.Client`, no
  model copy) does not see it either, like `DisabledActions`.
- JSON is web defaults (camelCase, nulls written); `PersistentObject.DisabledActions` omits a null per property
  (`[JsonIgnore(WhenWritingNull)]`, `PersistentObject.cs:75`), `QueryResult.DisabledActions` sends `null`
  (`QueryResult.cs:45`).
- Only `PersistentObject` and `DisabledActionSet` implement `IDisablable`, so a new member breaks no app or test.
- The name `SparkNotification` is taken by the bell (`libs/notifications/MintPlayer.Spark.Notifications/ISparkNotifier.cs:27`).

### 3.3 The pages

| Page | Gets its object from | Keeps it? | Reads `disabledActions` |
|---|---|---|---|
| `po-create` | `sparkService.newObject` (`po-create/src/spark-po-create.component.ts:113`) | no: copies values into `formData` and the overlay | no |
| `po-detail` | `sparkObjectPage` → `sparkService.get` (`po-detail/src/spark-object-page.ts:62`, `:116-117`) | yes, `item`; live pushes replace it | yes (`spark-po-detail.component.ts:205`) |
| `po-edit` | `sparkService.get` (`po-edit/src/spark-po-edit.component.ts:257`) | yes, `item` (`:68`, `:263`); a `/po/refresh` answer reaches only `po-form`'s overlay | no |
| grid (query list, sub-query cards) | `executeQuery` or a live session; `toPage`/`applyPage` | the signals it reads off each result | yes (`grid/src/spark-query-grid.component.ts:411`, `:1418-1443`), and through a server render's page 1 (`PageExtra`, `:62-65`, `:824-828`) |

- Every page already renders `<bs-alert>` and imports `BsAlertComponent`. The colours used: `'info'`, `'success'`,
  `'warning'`, `'danger'`.
- `RefreshOverlay` is `Record<string, AttributeOverlay>` (`models/src/refresh-overlay.ts:38`): a refresh's notifications
  have no slot there.
- `NotificationKind` lives in `client-operations` (`operations.ts:8-13`), which imports from `models`; `models` cannot
  import it back.

## 4. Design

- **Server.**
  - `PageNotification(TranslatedString Message, NotificationKind Kind)`, a record in `MintPlayer.Spark.Abstractions`.
  - `IDisablable` gains `AddNotification(TranslatedString message, NotificationKind kind = Info)` and
    `AddNotification(string message, NotificationKind kind = Info)` (D4). Its doc: the target of the disable hook,
    which can also say why.
  - `PersistentObject` implements both **publicly**, so any hook holding the object calls them (`OnLoadAsync`,
    `OnNewAsync`, `OnRefreshAsync`, `OnDisableActionsAsync`). `DisableActions` stays explicit, as decided for it.
    `Notifications` is getter-only and omitted when null, like `DisabledActions`.
  - `DisabledActionSet` collects them too. The query path takes the whole set (names and notifications) instead of
    the names; `QueryResult.Notifications` is set where `DisabledActions` is, omitted when null. At submit the set is
    only asked for names: a notification added there is dropped, and the 403 is the answer.
- **Client.**
  - `NotificationKind` moves to `models` and `client-operations` re-exports it (§3.3).
  - `PageNotification { message: TranslatedString; kind: NotificationKind }`; `notifications?: PageNotification[]` on
    `PersistentObject` and `QueryResult`.
  - A new entry point `@mintplayer/ng-spark/page-notifications`: `<spark-page-notifications [notifications]>` draws
    one `<bs-alert>` per notification (Info → info, Success → success, Warning → warning, Error → danger), the
    message through `resolveTranslation`.
  - The pages draw it at the top of their content: `po-create` (from `/po/new`'s object), `po-detail` and `po-edit`
    (`item().notifications`), and the grid (a signal filled in `applyPage`, carried in `PageExtra`), so the query list
    and sub-query cards show a query's notifications.
- **Not in this pull request** (said in the guide):
  - Notifications from `/po/refresh` reach the client but are not drawn: the overlay has no slot.
  - A save hook's notification is lost: the response is a reload (§3.1). An event after a save stays `Notify`, the
    bell's.
  - MCP drops them, as it drops `DisabledActions`.
