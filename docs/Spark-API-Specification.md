# MintPlayer.Spark HTTP API Specification

Reference for every HTTP endpoint the Spark framework exposes. All endpoints live under the `/spark/*` top-level prefix.

## Two things to know before reading the table

**Every persistent-object, query and action path is literal, and every such call is a `POST`.** There are no route variables: the entity type, the object id, paging, sorting and filters all travel in a JSON body. A Raven id contains slashes and nothing validates the character set of a type name or alias, so a scheme that kept either in the path was collision-free only by convention. The live-updates socket (`/spark/live`) is literal too: its ids travel in the JSON frames it carries.

**A top-level `objectTypeId` is not the same field as `persistentObject.objectTypeId`.** The first is the request parameter: the server resolves it, authorizes against it, and it is read in exactly one place. The second is part of the submitted document — the object declaring what it is — and is overwritten with the resolved type on the way in. A payload naming a different type changes nothing and buys no access. They now sit one line apart in the same document, which is why the distinction is stated here rather than left to be inferred.

**Anti-forgery:** the mutating endpoints require the `X-XSRF-TOKEN` header. The four reads (`po/load`, `queries/get`, `queries/execute`, `actions/list`) do **not**, despite being POSTs — the verb changed, what they do did not, and an anti-forgery token protects against a cross-site request causing a *change*.

**Response envelope:** mutating endpoints answer `{ result, operations }`, where `operations` is an array of typed side-effects (`navigate`, `notify`, `refreshQuery`, `retry`, …). See [`docs/prd/PRD-ClientOperations.md`](./prd/PRD-ClientOperations.md). The reads answer a bare object; only their `449` is enveloped, because a retry has nowhere else to live.

**CORS:** every endpoint below answers `Access-Control-Allow-Origin: *`, so a page on another origin may read it. That grants nothing new — a cross-origin request carries no cookies, so what it reads is the anonymous view, which any HTTP client could already fetch without a browser. ⚠️ The exception is a Spark app on a **private network**, where a public page a user visits gains a route it would not otherwise have; such a deployment opts endpoints out individually. See [CORS](guide-cors.md).

## Route Prefix Mapping

All endpoints are hierarchically organized under a single top-level prefix and group-based sub-prefixes:

| Group | Base Path | Full Route Prefix |
|-------|-----------|-------------------|
| **SparkGroup** (root) | `/spark` | `/spark` |
| **PersistentObjectGroup** | `/po` | `/spark/po` |
| **QueriesGroup** | `/queries` | `/spark/queries` |
| **ActionsGroup** | `/actions` | `/spark/actions` |
| **EntityTypesGroup** | `/types` | `/spark/types` |
| **LookupReferencesGroup** | `/lookupref` | `/spark/lookupref` |

Routes that declare `IMemberOf<SparkGroup>` directly append their Path to `/spark` without a group prefix (e.g., `GetAliases` at `/spark/aliases`).

---

## Endpoint Reference

### Health Check

**HealthCheck** — `MintPlayer.Spark/Endpoints/HealthCheck.cs`

- **Method**: `GET`
- **Route**: `/spark/`
- **Request**: none
- **Response**: `200 OK`, plain text `"Spark Middleware is active!"`
- **Auth**: anonymous

---

### PersistentObject Endpoints

#### Create PersistentObject

**`POST /spark/po/create`** — `Endpoints/PersistentObject/Create.cs`

- **Request body**: `{ objectTypeId, persistentObject, retryResults? }`
- **Response shapes**:
  - `201 Created` — the created `PersistentObject` (server-assigned `id`, `etag`)
  - `400 Bad Request` — `{ "errors": [...] }` on validation failure
  - `403 Forbidden` — `{ error, action: "New" }` when `OnDisableActionsAsync` withholds `New` (or `Save`) (#734). The
    rule is asked with the sub-query parent (`parentType`, `parentId`, `queryId` in the body) as `Parent`/`ParentType`,
    also for a type with no C# class, and before a picker's confirmation (which sees no parent)
  - `404 Not Found` — unknown type, denied type, or unreadable body (all identical by design — M-3)
  - `449` (retry) — see [Retry Action Protocol](#retry-action-protocol-449-status-code)
  - `401` / `403` on auth failure
- **Auth**: XSRF-TOKEN required; permission check via `IPermissionService`
- **Notes**:
  - `persistentObject.objectTypeId` is **overwritten** with the resolved type. It is never the authority.
  - `POST` is Create and never Edit: `id` is forced to null. A client posting an existing id used to flip the operation to Edit and overwrite a foreign record under the `New` right.
  - ⚠️ The body is read **before** authorization, because the body is where the type is. A malformed body is answered exactly as an unknown type, so a parse failure cannot be used to probe which types exist.

#### Load PersistentObject

**`POST /spark/po/load`** — `Endpoints/PersistentObject/Get.cs`

- **Request body**: `{ objectTypeId, id, deleted?, retryResults? }` — `deleted` (`exclude` default, `include`, `only`) is honoured through the soft-delete access rule for holders of `ViewDeleted/T` (#460), so a row can be opened from the recycle bin
- **Response shapes**:
  - `200 OK` — a bare `PersistentObject` (**not** enveloped); `disabledActions` lists what `OnDisableActionsAsync` withheld for the stored object, and `notifications` (`[{ message, kind }]`, omitted when none) what the hooks said for its page (#735)
  - `404 Not Found` — object unknown, type unknown, or denied — indistinguishable by design
  - `449` on retry, enveloped
  - `401` on auth failure where signing in could help
- **Auth**: **no** anti-forgery token; permission check on read access
- **Notes**:
  - `OnLoadAsync` can raise a retry — this is why the endpoint has a body at all. ⚠️ It is the load *seam*, not just this endpoint's hook: delete, refresh and delete-row all run it on their way elsewhere, so a retry there fires on every read of that type.

#### Update PersistentObject

**`POST /spark/po/update`** — `Endpoints/PersistentObject/Update.cs`

- **Request body**: `{ objectTypeId, id, persistentObject, retryResults? }`
- **Response shapes**:
  - `200 OK` — updated `PersistentObject` (new `etag`)
  - `400 Bad Request` — `{ "errors": [...] }` on validation failure; `{ "error" }` when `persistentObject.etag` is missing (#467, D16)
  - `404 Not Found` — type not found, or the row is readable but not editable
  - `409 Conflict` — `{ "error": "Concurrency conflict", "reason", "message": null }`. `reason` is `changed` on an etag mismatch and `deleted` when the object is gone, soft-deleted or no longer readable since it was loaded (#467, D15 — never a resurrection). Deliberately generic otherwise: the server-side change vector is a version side channel.
  - `449` on retry
  - `401` / `403` on auth failure
- **Auth**: XSRF-TOKEN required; permission check on edit access
- **Notes**:
  - The top-level `id` names the target; `persistentObject.id` and `.objectTypeId` are both overwritten from what the server loaded.
  - `etag` on the PO body is the optimistic-concurrency token, and is required: the version being edited. See [the concurrency guide](./guide-concurrency.md).

#### New PersistentObject (construct, unsaved)

**`POST /spark/po/new`** — `Endpoints/PersistentObject/New.cs`

- **Request body**: `{ objectTypeId, asDetailAttribute?, parentType?, parentId?, queryId?, parameters?, retryResults? }`
  - Without `asDetailAttribute`, `parentType` + `parentId` + `queryId` (all three) mean **a New
    started from a sub-query** (#460 M15, D19).
  - The parent is loaded through its gated read.
  - The query must be a sub-query of the parent's type and must list the constructed type;
    otherwise the answer is 404.
  - `OnNewAsync` receives `Parent`, `ParentType`, `Query` and `ParentReference`, and the base fills
    the reference to the parent.
  - The ng-spark create page calls this for every New.
- **Response shapes**:
  - `200 OK` — the constructed, unsaved `PersistentObject`, enveloped; `notifications` carries what `OnNewAsync` added (#735)
    and what `OnDisableActionsAsync` said. **When New is disabled for the caller the answer is still a 200** (#734): the
    rule is asked for the new object (Phase `Load`, an object target with no id and no entity, and the `Parent` the New
    started from), `disabledActions` holds `New` and `notifications` says why. A page shows the notifications and no
    form; the create is refused with a 403. Not asked for an `AsDetail` row (the owner's Edit rule holds its save).
  - `400 Bad Request` — `{ "errors": [...] }` when `OnNewAsync` refuses
  - `404 Not Found` — unknown type, or an `asDetailAttribute` the parent does not have
  - `449` on retry
- **Auth**: XSRF-TOKEN required
- **Notes**: writes nothing. For an AsDetail row the parent still owns the save. A present `parentId` is re-loaded server-side rather than trusted; an absent one means the hook is handed a null parent, which is the honest answer.

#### Refresh PersistentObject

**`POST /spark/po/refresh`** — `Endpoints/PersistentObject/Refresh.cs`

- **Request body**: `{ objectTypeId, persistentObject, triggeredBy, retryResults? }`
  - `triggeredBy` is the attribute's **name**. For a trigger inside a detail grid it is the path
    form the inline validation errors use: `Jobs[1].ProfessionId`.
- **Response shapes**:
  - `200 OK` — body: the reshaped `PersistentObject`, wrapped in the client-operation envelope
  - `404 Not Found` — entity type unknown, or a row the caller may not read
  - `449` on retry
  - `401` / `403` on auth failure
- **Auth**: XSRF-TOKEN required; permission check is `New` when the submitted object has no `id`,
  `Read` when it has one. For an existing row the load applies row security and attribute redaction.
- **Notes**:
  - **Writes nothing.** It answers "what should this form look like now", and is called far more
    often than any other endpoint here — potentially on every field blur.
  - The server rebuilds the object's metadata from the model and accepts only `value` and
    `isValueChanged` off the wire, so a client cannot assert that an attribute is optional, visible
    or writable when the model says otherwise.
  - A `triggeredBy` naming a detail-grid column dispatches to that **row's** type — a change to
    `CarreerJob.ProfessionId` reaches `CarreerJobActions.OnRefreshAsync` — and the response is the
    reshaped row, carrying its owner as `parent`. Authorization still uses the **request's**
    `objectTypeId`: nested AsDetail types are not in `security.json`.
  - An attribute triggers a refresh when its model declares `triggersRefresh` as `"Auto"`,
    `"ValueChanged"` or `"Blur"` (`ERefreshTrigger`); absent or `"None"` never does. The value only
    decides when the client calls; the server treats every non-`None` trigger alike.
  - See [TriggersRefresh & OnRefreshAsync](./guide-triggers-refresh.md).

#### Delete PersistentObject

**`POST /spark/po/delete`** — `Endpoints/PersistentObject/Delete.cs`

- **Request body**: `{ objectTypeId, id, etag, retryResults? }`. `etag` is required (#467, D14): the loaded object's `etag`, the version being deleted.
- **Response shapes**:
  - `204 No Content` — empty body
  - `400 Bad Request` — `{ "errors": [...] }` when an interceptor refuses for a business reason; `{ "error" }` without an `etag`
  - `404 Not Found` — object or type not found, or denied
  - `409 Conflict` — `{ "error": "Concurrency conflict", "reason": "changed" }`: the object changed since it was loaded
  - `449` on retry
  - `401` / `403` on auth failure
- **Auth**: XSRF-TOKEN required; permission check on delete access
- **Notes**: a delete always carries a body now. It used to be a `DELETE` that attached one *only* once there were retry answers to send, with the server sniffing `Content-Type` to decide whether to read it; that conditional went with the verb.

#### Delete a selection (bulk)

**`POST /spark/po/delete-many`**, implemented in `Endpoints/PersistentObject/DeleteMany.cs` (#460 M15, D18)

- **Request body**: `{ objectTypeId, items: [{ id, etag }], queryId, parentId?, parentType?, reason?, retryResults? }`
  - `items[].etag` is the row's `etag` from the query result (#467, D14). Required.
  - `queryId` is the query the rows were selected in (#467, D12). Required: the rows are fetched
    through it.
  - `reason` is recorded on every soft-deleted row (#467, D20).
- **Response shapes**:
  - `204 No Content`: every row was deleted, by one `SaveChanges`.
  - `400 Bad Request`: an item without an `etag`, no `queryId`, more than 200 items, or the `Delete`
    entry's selection rule refuses the count (default `>0`); or an interceptor refused with
    `{ "errors": [...] }` naming every refused row (D18).
  - `403 Forbidden` `{ error, action: "Delete" }`: the Delete row rule, or `OnDisableActionsAsync`
    withholding Delete on the query target or on rows; the message names the rows (D18).
  - `404 Not Found`: a row is missing, foreign, not readable, or not returned by the query, or the
    parent is. The request is refused whole, and such a row is never named (M-3).
  - `409 Conflict` `{ error, reason: "changed", message }`: rows changed since the list loaded;
    `message` names them.
  - `449` on retry.
- **Auth**: XSRF-TOKEN required, and `Delete/T`.
- **Notes**: all or nothing. A soft-deletable type is soft-deleted. There is no bulk Purge.

#### Delete AsDetail Row

**`POST /spark/po/delete-row`** — `Endpoints/PersistentObject/DeleteRow.cs`

- **Request body**: `{ objectTypeId, asDetailAttribute, parentType, parentId, rowKey, parameters?, retryResults? }`
- **Response shapes**:
  - `200 OK` — `{ removed: true }`, enveloped
  - `400 Bad Request` — `{ "errors": [...] }` when `OnDeleteRowAsync` refuses ("this invoice line has already been settled")
  - `404 Not Found` — unknown parent, attribute or row key
  - `449` on retry
- **Auth**: XSRF-TOKEN required
- **Notes**: **deletes nothing.** A `200` means the caller may splice the row out of the collection it is editing; the removal is persisted with the parent. The endpoint never reads a row from the body — a client asserting the row's state is simply ignored, because the refusal exists to doubt exactly that claim.

---

### Query Endpoints

#### List Queries

**`GET /spark/queries/`** — `Endpoints/Queries/List.cs`

- **Response**: `200 OK` — body: `SparkQuery[]` (filtered to queries the caller has `Query` permission on)
- **Auth**: filters by permission; queries without an `EntityType` are hidden.

#### Get Query

**`POST /spark/queries/get`** — `Endpoints/Queries/Get.cs`

- **Request body**: `{ queryId }` — Guid or alias
- **Response shapes**:
  - `200 OK` — body: `SparkQuery` (bare, not enveloped)
  - `404 Not Found` — `{ "error": "Query '{id}' not found" }` (also returned when the caller is unauthorized, and when the body is unreadable, to avoid leaking existence)
- **Auth**: **no** anti-forgery token — this is a read.

#### Execute Query

**`POST /spark/queries/execute`** — `Endpoints/Queries/Execute.cs`

- **Request body**:
  - `queryId` — Guid or alias
  - `sortColumns` — an **array** of `{ property, direction }`, direction `"asc"` / `"desc"`. Server allow-lists each property against the query's declared `SortColumns` plus the entity's attribute set.
  - `skip` — default `0`; negatives clamp to `0`
  - `take` — default `50`; clamped to `[1, 1000]`
  - `search` — passed to the query's search handler if declared
  - `parentId` + `parentType` — scoped-query context (requires both; `404` if the parent is not resolvable or not authorized)
  - `deleted?` — `exclude` (default) / `include` / `only`; honoured only for holders of `ViewDeleted/T` (#460, T2)
  - `retryResults?` — `OnQueryAsync` can prompt
- **Response shapes**:
  - `200 OK` — query result (bare): `{ columns, items, totalItems, skip, take, disabledActions, notifications? }`; `notifications` (`[{ message, kind }]`, omitted when none) is what `OnDisableActionsAsync` said for the query's page (#735). Each item is `{ id, breadcrumb?, etag?, values, typeHints? }`; `etag` is the change vector of the document behind the row — the document's, also for an index projection — which a delete from the list sends back (#467, D14). A row with no document behind it has none.
  - `400 Bad Request` — unknown sort columns
  - `404 Not Found` — query or parent not found
  - `449` on retry, enveloped
  - `401` / `403` on auth failure
- **Auth**: **no** anti-forgery token — this is a read.
- **Notes**:
  - ⚠️ `sortColumns` was `prop:asc,other:desc` in a query string — an encoding invented because a query string has no arrays. It is a real array now and the string form is gone, not kept as an alias. Column filtering (several columns, a multi-selection each) is what the shape exists to accommodate next.
  - Sort-column allow-listing prevents reflection-based side-channel info leaks: without it a caller could order by any public property on the projection type, including fields never exposed as attributes.
  - Authorization runs **before** the sort parse, or the parser answers questions on the caller's behalf — an unauthorized caller could otherwise enumerate attribute names by watching 400-vs-404.
  - Parent-not-found returns `404`, not silent empty results, to prevent data leakage.

#### Distinct Values

**`POST /spark/queries/distinct-values`** — `Endpoints/Queries/DistinctValues.cs`

The value list behind one column's filter panel (#431).

```json
{
  "queryId": "<guid or alias>",
  "column": "Manufacturer",
  "search": "alf",
  "columns": [ { "name": "Region", "includes": ["eu"], "excludes": [] } ],
  "parentId": null,
  "parentType": null,
  "querySearch": "rome"
}
```

`search` narrows the listed values themselves (the panel's own box). `querySearch` is the grid's
search, the `search` of `/spark/queries/execute`: the values are drawn only from the rows it matches,
so a searched grid's panel lists what the grid shows (#460 M15).

Responds with two buckets and a truncation flag:

```json
{
  "matching":  [ { "value": "AlfaRomeo", "label": "Alfa Romeo" } ],
  "remaining": [],
  "hasMore": false
}
```

`value` is the raw stored value and is the only thing that travels back in a filter's `includes` /
`excludes`; `label` is presentation only, and for a reference column it is the resolved breadcrumb
while the value is the document id. A `null` value is a real, selectable entry meaning "no value".

`remaining` is always empty from this server: the client component snapshots the list when a
selection is first made and derives both buckets itself.

⚠️ **An empty result means either "nothing matches" or "you may not enumerate this column"**, and the
two are deliberately indistinguishable — the difference is a fact about the caller's rights.
`hasMore` must be honoured: the panel re-queries only when it is set or the search term widens.

### Live Updates (WebSocket)

**`GET|CONNECT /spark/live`** — `Endpoints/Live/LiveSocket.cs`

One multiplexed socket per browser tab for every `"live": true` object and query, and for the application's own channels
(`ISparkLiveChannel`). It replaces
`GET /spark/queries/{id}/stream` and `isStreamingQuery`. The full protocol is in
[guide-live-updates.md](guide-live-updates.md#the-protocol); in short:

- **Protocol**: WebSocket upgrade; `CONNECT` is the HTTP/2 (RFC 8441) form of the same upgrade. Protected by `UseSpark()`'s same-origin check.
- **Client → server** (one JSON object per text frame): `subscribe`, `update`, `unsubscribe`, each naming its subscription in `sub`. A `po` subscription's body is exactly that of `POST /spark/po/load`; a `query` subscription's is exactly that of `POST /spark/queries/execute`; a `channel` subscription's is `{ kind, key }`.
- **Server → client**: `po`, `poPatch`, `gone`, `result`, `patch`, `open` and `message` (a channel), `error` (`unavailable` / `invalid` / `limit` / `failed`), `ping`. Every push of an object or a query re-runs the matching HTTP read under the viewer's principal; a channel's access is asked again at least every `Revalidate`.
- **Non-matching requests**: `400 Bad Request` if the request isn't a WebSocket upgrade.
- **Close codes**: `4401` re-authenticate (ticket expiry, `MaxSocketLifetime`, or the sign-in session ended), `4429` too many sockets for this user, `1009` frame too large.

---

### Custom Action Endpoints

#### List Custom Actions

**`POST /spark/actions/list`** — `Endpoints/Actions/ListCustomActions.cs`

- **Request body**: `{ objectTypeId }`
- **Auth**: **no** anti-forgery token — this is a read. Answers `200` with the **empty list** for an unknown or denied type, never a refusal: the client shell asks it for every type it renders, so refusing would bounce an anonymous visitor to sign-in merely for opening a page.
- **Response**: `200 OK` — body: array of action-metadata objects:
  ```json
  [
    {
      "name": "CarCopy",
      "label": { "en": "Copy Car", "nl": "Auto kopiëren" },
      "icon": "Copy",
      "description": { "en": "Creates a copy of the selected car" },
      "showedOn": "query",
      "selectionRule": "=1",
      "refreshOnCompleted": true,
      "confirmation": { "en": "Are you sure?" },
      "offset": 0
    }
  ]
  ```
  Texts are resolved on the server from `translations.json` (`actions.{Name}.label|description|confirmation`). `isDefault: true` marks the built-in New, Edit and Delete.
- **Filtering**: the composed `actions.json` catalogue, narrowed to actions whose security-json resource `{ActionName}/{EntityTypeName}` is authorized AND — for a custom action — whose C# implementation is registered via the source generator.
- **Sort**: by `offset` (ascending).

#### Execute Custom Action

**`POST /spark/actions/execute`** — `Endpoints/Actions/ExecuteCustomAction.cs`

- **Request body**: `CustomActionRequest` — `{ objectTypeId, actionName, parent?, selectedItemIds?, parentId?, parentType?, queryId?, retryResults? }`
- **Response shapes** (all enveloped `{ result, operations }`):
  - `200 OK` — `result` is what the action passed to `CustomActionArgs.SetResult` (#460, T5), `null` otherwise
  - `400 Bad Request` — selection breaks the `selectionRule`, or more than 200 ids
  - `403 Forbidden` — `{ error, action }`: the action is disabled by `OnDisableActionsAsync` on the parent, the query or a selected row (#460, D13); only after the row gate
  - `404 Not Found` — entity type or action not registered, or a parent / row the caller may not see (401 for an anonymous caller when signing in could help)
  - `449` on retry (see protocol) — `result` is always `null`
  - `500 Internal Server Error` — `{ "error": "..." }` from unhandled action exception (logged server-side)
  - `429` (no envelope) when the optional rate limiter refuses the request
- Update, delete and create answer the same `403 { error, action }` when `Edit`/`Save`, `Delete` or `New`/`Save` is disabled for the stored object.
- **Auth**: XSRF-TOKEN required; permission check via `IPermissionService.EnsureAuthorizedAsync({actionName}, {EntityTypeName})`

---

### Entity Type Endpoints

#### List Entity Types

**`GET /spark/types/`** — `Endpoints/EntityTypes/List.cs`

- **Response**: `200 OK` — body: `EntityTypeDefinition[]` (filtered by `Query` permission per type)
- **Note**: this is the metadata clients render *from*, including on detail pages — a type missing here renders blank, not merely unlisted. It stays list-scoped (`Query`); a `Read`-only type reaches it because **`Read` implies `Query`** (see [Authorization](./guide-authorization.md)).

#### Get Entity Type

**`GET /spark/types/{id}`** — `Endpoints/EntityTypes/Get.cs`

- **Route params**: `{id}` (entity type id)
- **Response shapes**:
  - `200 OK` — body: `EntityTypeDefinition`
  - `404 Not Found` — either not registered, or caller is unauthorized (existence hidden)
- **Auth**: `Query` permission on the type (a `Read` grant satisfies it through the implication)

---

### Lookup Reference Endpoints

#### List Lookup References

**`GET /spark/lookupref/`** — `Endpoints/LookupReferences/List.cs`

- **Response**: `200 OK` — body: array of lookup-reference objects
- **Auth**: anonymous

#### Get Lookup Reference

**`GET /spark/lookupref/{name}`** — `Endpoints/LookupReferences/Get.cs`

- **Route params**: `{name}`
- **Response shapes**:
  - `200 OK` — body: lookup reference
  - `404 Not Found` — `{ "error": "LookupReference '{name}' not found" }`
- **Auth**: anonymous

#### Add Lookup Reference Value

**`POST /spark/lookupref/{name}`** — `Endpoints/LookupReferences/AddValue.cs`

- **Request body**: `LookupReferenceValueDto` — `{ key, values: TranslatedString, isActive, extra? }`
- **Response**: `201 Created` — body: updated lookup reference
- **Auth**: XSRF-TOKEN required

#### Update Lookup Reference Value

**`PUT /spark/lookupref/{name}/{key}`** — `Endpoints/LookupReferences/UpdateValue.cs`

- **Request body**: `LookupReferenceValueDto`
- **Response**: `200 OK` — updated lookup reference
- **Auth**: XSRF-TOKEN required

#### Delete Lookup Reference Value

**`DELETE /spark/lookupref/{name}/{key}`** — `Endpoints/LookupReferences/DeleteValue.cs`

- **Response**: `204 No Content`
- **Auth**: XSRF-TOKEN required

---

### Miscellaneous Endpoints

#### Get Aliases

**`GET /spark/aliases`** — `Endpoints/Aliases/GetAliases.cs`

- **Response**: `200 OK` — body:
  ```json
  {
    "entityTypes": { "<guid>": "alias", ... },
    "queries":     { "<guid>": "alias", ... }
  }
  ```
- **Filtering**: only aliases the caller has `Query` permission on are included.

#### Get Culture

**`GET /spark/culture`** — `Endpoints/Culture/Get.cs`

- **Response**: `200 OK` — body: `CultureConfiguration`
- **Auth**: anonymous

#### Get Translations

**`GET /spark/translations`** — `Endpoints/Translations/Get.cs`

- **Response**: `200 OK` — body: all localized strings
- **Auth**: anonymous

#### Get Permissions

**`GET /spark/permissions/{entityTypeId}`** — `Endpoints/Permissions/GetPermissions.cs`

- **Route params**: `{entityTypeId}`
- **Response shapes**:
  - `200 OK` — body:
    ```json
    { "canRead": bool, "canCreate": bool, "canEdit": bool, "canDelete": bool,
      "canRestore": bool, "canPurge": bool, "canViewDeleted": bool, "canViewHistory": bool, "canRevert": bool }
    ```
    The last five (#460) answer the `Restore`, `Purge`, `ViewDeleted`, `History` and `Revert` rights; clients should treat them as optional (older servers omit them).
  - `404 Not Found` — unknown entity type

#### Get Program Units

**`GET /spark/program-units`** — `Endpoints/ProgramUnits/Get.cs`

- **Response**: `200 OK` — body: `ProgramUnitsConfiguration` (navigation tree of Program Unit Groups and their Program Units, filtered per caller).
- **Filtering** — by the right the unit's click will demand: `query` units require the `Query` right on the target's entity type, `persistentObject` units require `Read`, `url` units are always visible. Groups whose units all filtered away are dropped. Fail-closed: a typed unit whose target can't be resolved is hidden.
- **Unit shape** — `type` is canonicalized by the loader to exactly `query` / `persistentObject` / `url`; a `persistentObject` unit may carry `objectId` (deep link to one object — for a model-only type, the composed page served by the type's name-resolved Actions class via `OnLoadAsync(id, parent)`; see `guide-program-units.md`); a `url` unit carries `url`.

### Endpoints mapped by add-on packages (#460)

These are mapped only when the package is added, follow the same literal-route convention (ids in the `POST` body, antiforgery on mutating routes — the two mail routes are explicitly exempt, since a relay or a mail provider posts them without a browser session) and are specified in each package's README:

| Package | Routes | Reference |
|---|---|---|
| `MintPlayer.Spark.SoftDelete` | `POST /spark/po/restore`, `POST /spark/po/purge` | [README](../libs/soft_delete/MintPlayer.Spark.SoftDelete/README.md) |
| `MintPlayer.Spark.History` | `POST /spark/po/revisions`, `/spark/po/revision`, `/spark/po/revert` | [README](../libs/history/MintPlayer.Spark.History/README.md) |
| `MintPlayer.Spark.MailManager` | `POST /spark/mail/bounces` (opt-in, bearer secret; `503` while disabled), `/spark/mail/unsubscribe` (one-click `List-Unsubscribe`) | [README](../libs/mail/MintPlayer.Spark.MailManager/README.md) |
| `MintPlayer.Spark.Moderation` | `POST /spark/moderation/{vote, votes, flag, lock, unlock, status, reputation, reputation/history, cases, case, case/decide, suspend, unsuspend, merge, audit}` | [README](../libs/moderation/MintPlayer.Spark.Moderation/README.md) |
| `MintPlayer.Spark.Authorization` | `/spark/auth/*` including the account routes `manage/password`, `manage/profile`, `manage/2fa/authenticator-uri`, `manage/personal-data`, `DELETE manage/account`, `confirm-email` | [README § Identity Endpoints](../libs/authorization/MintPlayer.Spark.Authorization/README.md#identity-endpoints) |

Refusals from these and from the core write endpoints are told apart by status code: `404` (not visible — a hidden row is never disclosed), `400` (`SparkValidationException`, e.g. locked or suspended), `403 { error, action }` (a disabled action), `409` (stale `etag`), `429` (`SparkThrottledException`, with `Retry-After` and envelope `retryAfterSeconds`; the rate limiter's own `429` has an empty body).

---

## Global Specifications

### CSRF / Anti-Forgery

Double-submit token pattern.

- **Token generation** — every response emits an `XSRF-TOKEN` cookie (`HttpOnly=false`, `SameSite=Strict`, `Secure` when HTTPS).
- **Token validation** — on mutating requests (POST/PUT/PATCH/DELETE), the client must send the token in the `X-XSRF-TOKEN` header; the server checks that header value matches the cookie value.
- **Configuration** — `services.AddAntiforgery(opt => opt.HeaderName = "X-XSRF-TOKEN")`.
- **Why a custom middleware** — ASP.NET Core's built-in anti-forgery middleware *validates* but never *rejects*: it records the outcome on `IAntiforgeryValidationFeature` and calls the next delegate either way, leaving rejection to whatever binds the form. An endpoint that binds no form has no such consumer. It also skips `DELETE` entirely. Spark's gate covers POST/PUT/PATCH/DELETE and answers 400 itself. (It does **not** skip JSON bodies — the built-in middleware filters by HTTP method, not content type.)
- **Enforcement** — two ways, and explicit metadata always wins:
  - `RequireAntiforgeryTokenAttribute(true)` on an endpoint's `Configure(builder)` method, or `[RequireAntiforgeryToken]` on a controller action.
  - Since 11.0.0, by default, for any mutating request inside `SparkAntiforgeryOptions.PathPrefixes` that carries an **ambient** credential. A caller authenticated by a non-ambient scheme (bearer token, API key, client certificate) is exempt — it cannot be made to send that credential by a third-party page.
- **Opting out** — `RequireAntiforgeryTokenAttribute(false)` or `DisableAntiforgery()`.
- **Failure mode** — `400 Bad Request` when the token is missing or invalid.
- **Affected endpoints** — deliberately not listed here; the list drifted and this document went stale for three releases. The authoritative, executable inventory is `tests/MintPlayer.Spark.Tests/Extensions/XsrfSurfaceTests.cs`, which enumerates the live route table and asserts the exact membership of *required*, *explicitly exempt* and *unstated*.
- ⚠️ **`/spark/auth/csrf-refresh` is exempt and must stay exempt.** A token is bound to a principal, so a client that has just signed in or out holds a stale one; the endpoint that replaces it cannot demand a valid one first.

### Retry Action Protocol (449 Status Code)

A hook can stop mid-request and ask the caller something. **Nine endpoints can do this** — not just
actions: `po/load`, `po/create`, `po/update`, `po/delete`, `po/refresh`, `po/new`, `po/delete-row`,
`queries/execute` and `actions/execute`. Every one of their request bodies implements
`IRetryableRequest`, and a single middleware catch emits the response.

**Server → client (`HTTP 449`)** — one element of the ordinary `{ result, operations }` envelope,
with `type: "retry"`:
```json
{
  "result": null,
  "operations": [
    {
      "type": "retry",
      "step": 0,
      "title": "Delete Car",
      "message": "Type the license plate to confirm deletion of ABC-123.",
      "options": ["Delete"],
      "defaultOption": null,
      "cancellable": true,
      "persistentObject": { /* optional scaffold PO for a form */ }
    }
  ]
}
```

Non-retry operations accumulated before the prompt travel in the same envelope and are dispatched
first, so a `notify` raised on the way to the question is shown before the question.

**Client → server** — the **original request, resent whole**, with one more answer attached:
```json
{
  "objectTypeId": "car",
  "id": "Cars/35778693-…",
  "persistentObject": { /* unchanged from the first attempt */ },
  "retryResults": [
    { "step": 0, "option": "Delete", "persistentObject": null }
  ]
}
```

Three properties of this protocol are easy to get wrong and were confirmed on the wire (S1,
2026-09-13, a real Fleet host driven through a browser and through `SparkClient` side by side):

- **The whole body is resent, not a delta.** The server replays the hook from the top on every
  attempt and feeds it the accumulated answers; a request carrying only the answers would have
  nothing to replay. Across a three-attempt conversation the browser's body was byte-identical but
  for a `retryResults` array that grew by one each time.
- **Answers accumulate.** Every attempt carries all prior answers, oldest first.
- **`step` is the server's, echoed back — never counted by the client.** A hook may skip a step,
  asking its second question only when the first was answered a particular way. A locally
  incremented counter agrees with the server right up until that happens, and then answers a
  different question than the one that was asked.

`"Cancel"` is never one of the `options`, which are labels shown as given. A hook that wants a Cancel
passes `cancellable: true` (`IRetryAccessor.Action`); the operation then carries `"cancellable": true`,
the client adds its own Cancel button labelled in the user's language (`common.cancel`), and it
answers that button, and the modal being dismissed, with `"option": "Cancel"`. A hook that reads it
typically returns without acting. Without `cancellable`, a dismissal abandons the request: nothing is
sent.

When every prompt has been answered, the endpoint returns its normal success response.

### Authorization Model

`IPermissionService` checks permissions per resource:

- **Read**, **Create** (`New`), **Edit**, **Delete** — standard CRUD permissions per entity type.
- **Query** — can the caller execute a query returning this entity type.
- **Custom actions** — permission strings formatted as `{ActionName}/{EntityTypeName}`.

**Failure modes**:

- Unauthenticated → `401 Unauthorized`
- Authenticated but unauthorized → `403 Forbidden`
- Some endpoints return `404 Not Found` instead of `403` to hide resource existence (currently: `GetEntityType`, `GetQuery`).

**List/read filtering**: authorized-but-denied items are either silently omitted (`ListEntityTypes`, `ListQueries`, `ListPersistentObjects`) or `404`-hidden (`GetEntityType`, `GetQuery`).

---

## Core DTOs

### `PersistentObject`

```csharp
{
  "id": string?,                 // null on create; server-assigned
  "name": string,                // required
  "objectTypeId": Guid,          // server forces to route param on mutations
  "breadcrumb": string?,
  "etag": string?,               // optimistic-concurrency token (RavenDB change vector)
  "attributes": PersistentObjectAttribute[]
}
```

### `PersistentObjectAttribute`

```csharp
{
  "id": string?,
  "name": string,
  "label": TranslatedString?,
  "value": object?,              // typed per dataType
  "dataType": string,            // "string" | "number" | "boolean" | "date" | "AsDetail" | ...
  "isArray": bool,
  "isRequired": bool,
  "isReadOnly": bool,            // there is no isVisible (#264): hiding from a group is a security.json deny
  "isValueChanged": bool,        // change tracking
  "order": int,
  "query": string?,              // for Reference attributes — the query that backs selection
  "breadcrumb": string?,
  "showedOn": string,            // flags enum as a string: "None" | "Query" | "PersistentObject" | "Query, PersistentObject";
                                 // layout only — the runtime value an action sets wins over the model's
  "rules": ValidationRule[],
  "group": Guid?,                // attribute grouping
  "renderer": string?,           // custom frontend renderer
  "rendererOptions": object?
}
```

Detail-type attributes (`dataType == "AsDetail"`) carry nested `PersistentObject`s in `object` (single) or `objects` (array) fields.

### `PersistentObjectRequest` (mutation wrapper)

```csharp
{
  "persistentObject": PersistentObject,
  "retryResults": RetryResult[]?
}
```

### `RetryResult`

```csharp
{
  "option": string,              // button label the user clicked
  "step": int,                   // 0-based
  "persistentObject": PersistentObject?
}
```

### `CustomActionRequest`

```csharp
{
  "parent": PersistentObject?,           // context PO
  "selectedItems": PersistentObject[],   // selected rows from a query (can be empty)
  "retryResults": RetryResult[]?
}
```

### `LookupReferenceValueDto`

```csharp
{
  "key": string,
  "values": { "<culture>": "<localized text>" },   // TranslatedString
  "isActive": bool,
  "extra": { "<key>": any }?
}
```

### `SparkQuery` (metadata)

```csharp
{
  "id": Guid,
  "name": string,
  "description": TranslatedString?,
  "source": string,                       // "Database.PropertyName" | "Custom.MethodName"
  "alias": string?,
  "sortColumns": SortColumn[],
  "renderMode": string,                   // SparkQueryRenderMode enum
  "indexName": string?,
  "entityType": string?,                  // result entity type name
  "live": bool                            // omitted when false; see guide-live-updates.md
}
```

### Error response shape

Most errors follow:

```json
{ "error": "Human-readable message" }
```

Validation errors (`400`) follow:

```json
{ "errors": [ { "property": "Name", "message": "Field is required" } ] }
```

Concurrency conflicts (`409`) follow the standard error shape with a descriptive message.

---

## Notable Cross-Cutting Behaviors

1. **Hierarchical IDs** — PersistentObject IDs can contain slashes (e.g., `company/123/department/456`). The `{**id}` catch-all route supports them; the server URI-decodes before database lookup.
2. **Optimistic concurrency** — Update operations honor the `etag` field (RavenDB change vector). A stale etag returns `409 Conflict`.
3. **Sort-column allow-listing** — Query execute allow-lists sort properties against the query's declared `SortColumns` plus the entity's attribute set, preventing reflection-based side-channel enumeration.
4. **Permission leakage mitigation** — `GetQuery` and `GetEntityType` return `404` for unauthorized access rather than `403` to avoid leaking resource existence.
5. **Live updates** — Queries and entity types marked `"live": true` are followed over one multiplexed WebSocket, `/spark/live`. The server sends a first state, then patches (`poPatch` / `patch`) only when what the viewer can see changed, re-running the HTTP read path for each push. See [guide-live-updates.md](guide-live-updates.md).
6. **Anti-forgery on JSON bodies** — Spark's custom middleware validates XSRF tokens on JSON bodies (not just form-encoded), patching a gap in ASP.NET Core's built-in middleware.
7. **Retry state** — request-scoped `RetryAccessor.AnsweredResults` holds the `retryResults[]` from the current request body, so action handlers can inspect prior prompt answers without re-parsing.
8. **Content-Type over Content-Length** — the DELETE endpoint detects body presence via `Content-Type: application/json`, which correctly handles chunked transfer-encoding (retry resubmissions on DELETE).

---

## Worked Examples

### Create a PersistentObject

**Request**:
```http
POST /spark/po/ca18ba09-6e1e-4d00-8ed3-0a0011de2f3a HTTP/1.1
X-XSRF-TOKEN: AbCd1234...
Content-Type: application/json

{
  "persistentObject": {
    "name": "John Doe",
    "objectTypeId": "ca18ba09-6e1e-4d00-8ed3-0a0011de2f3a",
    "attributes": [
      { "name": "email", "value": "john@example.com", "dataType": "string" }
    ]
  }
}
```

**Response (`201 Created`)**:
```json
{
  "id": "persons/12345",
  "name": "John Doe",
  "objectTypeId": "ca18ba09-6e1e-4d00-8ed3-0a0011de2f3a",
  "etag": "A:1-abcdef123456",
  "attributes": [
    { "id": "attr/001", "name": "email", "value": "john@example.com", "dataType": "string" }
  ]
}
```

### Execute a Query with sort override

**Request**:
```http
GET /spark/queries/e5c2f1a8-9f0d-4b2e-8a1f-3c0b5d9a2e1c/execute?skip=0&take=10&sortColumns=name:asc,age:desc HTTP/1.1
```

**Response (`200 OK`)**:
```json
{
  "items": [
    { "id": "persons/1", "name": "Alice", "age": 30 },
    { "id": "persons/2", "name": "Bob", "age": 28 }
  ],
  "totalCount": 2
}
```

### Retry round-trip on a delete

**Request (initial)**:
```http
POST /spark/po/delete HTTP/1.1
X-XSRF-TOKEN: AbCd1234...
Content-Type: application/json

{ "objectTypeId": "ca18ba09-6e1e-4d00-8ed3-0a0011de2f3a", "id": "persons/12345" }
```

**Response (`449`)** — the prompt is an *operation inside the envelope*, not the body itself:
```json
{
  "result": null,
  "operations": [
    {
      "type": "retry",
      "step": 0,
      "title": "Delete Person",
      "message": "This person has 5 related orders. Delete them as well?",
      "options": ["Delete All"],
      "defaultOption": null,
      "cancellable": true,
      "persistentObject": null
    }
  ]
}
```

**Request (resubmission)** — same endpoint, same target, plus the answer:
```http
POST /spark/po/delete HTTP/1.1
X-XSRF-TOKEN: AbCd1234...
Content-Type: application/json

{
  "objectTypeId": "ca18ba09-6e1e-4d00-8ed3-0a0011de2f3a",
  "id": "persons/12345",
  "retryResults": [ { "option": "Delete All", "step": 0, "persistentObject": null } ]
}
```

**Response**: `204 No Content` (empty body)

⚠️ **Answers accumulate.** A second prompt is resubmitted with **both** entries in `retryResults`; the
server re-runs the hook from the top and keys on `step`. A hook must therefore check whether its own
step has already been answered before prompting again, or it prompts forever — the Angular client
resubmits with no depth limit.
