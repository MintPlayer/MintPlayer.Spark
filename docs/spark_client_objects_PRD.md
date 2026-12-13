# PRD: client-side persistent objects in `spark-po-form` (#753)

**Status:** Design, grilled with the owner (2026-12-04): decisions D1–D16 are settled. Spikes next; no code yet. The
plan and log are in [spark_client_objects_plan.md](spark_client_objects_plan.md).

## 1. Goal

Show and edit an object that lives in the browser with Spark's own form, `spark-po-form`. Editing it makes no backend
round trip. The form must render the proper input for each attribute, as it does for a stored object:

- number, checkbox, date and colour inputs;
- a lookup as a dropdown or a modal picker;
- a reference, with Add new;
- a custom renderer where an app needs one.

The first consumer is Mercator (apps/Mercator):

- its **properties sidebar** (on master);
- its **Style dialog** (PR #751, built on these client objects: `docs/mercator_PRD.md` §5.55).

Both hand-roll `<input type="text">` rows today and format and parse every value themselves.

**The owner's rule for this feature (2026-12-04): "reuse as many stuff and principles from the Spark/Vidyano framework as
possible."** Every concern below is mapped onto an existing Spark concept first (§3). A new one is designed only where
none exists, and then as the smallest extension of the nearest concept.

**The shape of the answer, in one paragraph.**
- **The type** is a Spark model file with no C# class: a JSON-only virtual type. The browser fetches it once.
- **Its behaviour** comes from *client actions*: `onLoad`, `onRefresh`, `onSave` and `onNew`. They mirror the server's
  actions class and are gated by the same `security.json` verbs.
- **The data:**
  - The object's values, and the lists that depend on the open drawing, come from those client actions.
  - Fixed lists are ordinary server lookups.
- **How it renders:** the form shows the object as it shows any persistent object. A lookup that triggers a refresh
  reshapes the form, as on the server (Fleet's `ShapeForStatus`).
- **The rule that keeps it safe:** client actions exist only for virtual types, so nothing a client action does reaches
  stored data.

## 2. Research findings

From two rounds of investigation on 2026-12-04 (five agents, plus checks by hand). Line numbers are at master
`67206685d` unless the finding says PR #751. [U] marks a claim not yet verified in code.

### F1 — The form needs no server for plain attributes

`libs/node_packages/ng-spark/po-form/src/spark-po-form.component.ts`:

- **Inputs (`:115-116`):** `entityType = input<EntityType | null>` and `formData = model<Record<string, any>>`.
- **Init effect (`:487`):** runs `loadReferenceOptions`, `loadAsDetailTypes` and `loadLookupReferenceOptions`. Each
  returns at once when the type has no attribute of its kind. With only string, number, boolean, date or colour
  attributes the form calls the server zero times.
- **Server calls:** only for lookups (`getLookupReference`, `:647`), references (`executeQueryByName`), AsDetail
  (`getEntityTypes`/`getPermissions`, `:595`, `:616`), refresh (`sparkService.refresh`, `:1015`), and new and deleted
  rows.

`InputTypePipe` (`pipes/src/input-type.pipe.ts`) maps:

| Data type | Input |
|---|---|
| `number`, `decimal` | `number` |
| `boolean` | checkbox (`bs-checkbox` in the template) |
| `datetime` | `datetime-local` |
| `date` | `date` |
| `color` | `color` |
| `url`, `Image`, `BinaryFile` | `url` |
| anything else | `text` |

### F2 — The retry-action modal already renders a browser-built type

`retry-action-modal/src/spark-retry-action-modal.component.ts:180` `entityTypeFromPo(po)` builds an `EntityType` from a
`PersistentObject`: `clrType: ''`, no tabs, groups or queries, and attributes via `attrToDefinition` (`:193`). It then
renders `<spark-po-form [entityType] [(formData)] [showButtons]="false">` in a `bs-modal`:

- **Seeding:** `nestedPoToDict` fills the form data from the object's attribute values.
- **Result:** `dictToNestedPo` plus `mergeAttributeMetadata` (`:221`) turn the form data back into a
  `PersistentObject`.

The helpers are private to that component and are not exported.

### F3 — JSON-only virtual types are first-class

- **The concept:** `libs/spark/MintPlayer.Spark.Abstractions/EntityTypeDefinition.cs:23-30` documents the "JSON-only
  virtual type": `ClrType` is null, the type is served only through `{Name}Actions.OnLoadAsync(id, parent)`, and
  "everything document-shaped 404s".
- **The shipped example:** `apps/Fleet/Fleet/App_Data/Model/ConfirmDeleteCar.json` has typed attributes and no C# class.
  `manager.GetPersistentObjectAsync` scaffolds it (`apps/Fleet/Fleet/Actions/CarActions.cs:156`) inside a retry round
  trip. The analysis is `docs/issue_324_PRD.md` F3.
- **Synchronizing:** `--spark-synchronize-model` regenerates nothing for such a file. It only re-stamps
  `modelHashes.json` (`libs/spark/MintPlayer.Spark/Extensions/SparkDevelopmentExtensions.cs:240-246`: "that file is the
  source of truth for its own shape").
- **Creating and refreshing:** the New endpoint scaffolds one without a class (`Endpoints/PersistentObject/New.cs:313-315`),
  and the Refresh endpoint routes one to its actions class by name (`Refresh.cs:189-191`, #649).
- **Getting the type:** `sparkService.getEntityType(id, purpose)` (`services/src/spark.service.ts:122-125`) is
  `GET /spark/types/{id}`. It is gated by the catalogue: "a type the caller may not query" answers 404, or 401 to an
  anonymous caller (`Endpoints/EntityTypes/Get.cs:30-35`).

### F4 — Spark's refresh is Vidyano's "the object reshapes as you type"

- **Server side:** `libs/spark/MintPlayer.Spark/Actions/SparkRefreshArgs.cs` documents the refresh. The handler is handed
  "the in-progress object as the user currently has it on screen, and the attribute whose change asked for the refresh".
  Mutating it "changes what the form renders; it does not write anything".
- **Client side:**
  - An attribute declares `triggersRefresh: 'None' | 'Auto' | 'ValueChanged' | 'Blur'` (`models/src/entity-type.ts:29`).
  - The form's `noteChange` (`:984-999`) dispatches through `RefreshCoordinator` (`po-form/src/refresh-coordinator.ts`).
  - The coordinator host's `send` (`:1015-1017`) is the only server call.
- **A lookup dispatches at once:** a lookup is a discrete editor (`isDiscreteEditor`, `refresh-coordinator.ts:214-218`),
  so each trigger resolves to `immediate`.
- **An answer is a whole new shape, not a diff:**
  - `apply` replaces the whole overlay (`refreshOverlay.set(overlayFromResponse(response))`, `:1028`).
  - The attribute list re-filters on it (`editableAttributes`, `:436-442`).
  - An attribute absent from the answer falls back to its model definition.
  - A hidden attribute keeps its value in `formData`, is still in the refresh payload, and its rules are skipped.
- **Rows keep their identity:** they are tracked by `attr.id` (`html:20,35`), so a row that stays keeps its focus.
- **Values typed meanwhile survive:** `mergeRefreshValues(sent, current, response)` (`models/src/refresh-overlay.ts:105-122`)
  takes an answered value only where it differs from what was sent.
- **What an overlay can change** (`AttributeOverlay`, `refresh-overlay.ts`): `isRequired`, `isReadOnly`, `showedOn`
  (where the attribute is drawn: the way to hide one), `rules`, `query`, `options` and `canAddNewReference`.
- **The server-side precedent:**
  - Fleet's `CarActions.cs:97-112` `ShapeForStatus` toggles `PoliceReportNumber.ShowedOn` between PersistentObject and
    None on `Status == Stolen`, and sets `IsReadOnly` on two attributes.
  - The same function runs from `OnLoadAsync`, `OnNewAsync` and `OnRefreshAsync` (`:72-95`). `Status` is a lookup with
    `triggersRefresh`.
  - Other examples: `apps/CodeCoverage/CodeCoverage/Actions/SetUpFeaturesActions.cs:32-33` and
    `apps/HR/HR/Actions/CarreerJobActions.cs:43`.

### F5 — Options in an answer replace a lookup's or a reference's candidates

`applyRefreshedOptions` (`:1078-1120`):

- **A lookup attribute** gets its options turned into a transient `LookupReference` for that lookup name.
- **A `Reference` attribute** gets them turned into the picker's rows (an id and a breadcrumb). It is then added to
  `hookReplacedReferences`: "the hook's list is now the whole candidate set, so the pickers stop querying for these".
- **Where lists normally come from:**
  - Lookups are C# `TransientLookupReference` or `DynamicLookupReference` (`libs/model/MintPlayer.Spark.Model`), served
    at `GET /lookupref/{name}`.
  - The TypeScript shape is `LookupReference {name, isTransient, displayType, values: {key, values, isActive, extra?}[]}`
    (`models/src/lookup-reference.ts`).
  - A dropdown shows each value's `TranslatedString`, and it always shows a hard-coded empty option, "Select…"
    (`html:82`).

### F6 — Add new for a reference goes to the server

- **The trigger:** `canAddNewReference` gives the reference picker a [+] (`spark-reference-picker.component.ts:112-122`).
- **What runs:** `addNewReference` (`spark-po-form.component.ts:203-217`) opens `SparkPoNewModalService`. The modal calls
  `getEntityTypes`, `getEntityType(…, 'new')` and `newObject` (`spark-po-new-modal.component.ts:118-121`), then `create`
  (`:162`).
- **What comes back:** the created row, labelled by its breadcrumb.

### F7 — Gaps in the form

| Gap | Evidence |
|---|---|
| A refresh can't reach the app | `canRefresh` needs `objectTypeId()` (`:1006-1008`), and `send` calls the server. |
| A custom renderer never refreshes | Its `valueChange` callback only does `formData.set` (`:729-733`), without `noteChange`. A lookup never reaches a custom renderer: the lookup branch comes first in the template (`html:65` before `:415`). |
| Read-only attributes vanish | `editableAttributes` drops `isReadOnly` (`:440`). An answer that sets it removes the field rather than greying it out. |
| No mixed value | No notion of "several objects, different values". [U] Vidyano's bulk edit has one. |
| One layout only | Every tab and group is a `bs-card class="m-3"`, and every row is label `md=4` beside input `md=8` (`html:47-55`). `columnSpan`/`columnCount` are in the model but unused by the form. |
| No per-attribute hook | The only data hook is `data-spark-tab`. |
| The empty option can't go | "Select…" is hard-coded, even for a required lookup. |
| Validation comes from the server | `rules` are not evaluated on the client for display. The form shows `validationErrors` under the field. |

### F8 — `security.json`, rights and Spark's existing browser-side concept

- **Rights:** a right is `"<Verbs>/<Type>"` per group, e.g. `QueryReadEdit/Drawing` or `History/Drawing`, a custom
  action. `wellKnown` defines the `anonymous` and `authenticated` groups (`apps/Mercator/Mercator/App_Data/security.json`).
- **Anonymous visitors use Mercator:** "Anonymous visitors get nothing from the model; they draw with a draft in
  IndexedDB (D15)."
- **The browser learns its rights** from `getPermissions(type)`: `canQuery`, `canRead`, `canCreate`, `canEdit` and
  `canDelete` (`models/src/entity-permissions.ts`).
- **Custom actions:**
  - They are declared in `App_Data/actions.json` (icon, `showedOn`, `selectionRule`, `confirmation`, …).
  - `POST /spark/actions/list` lists them, already filtered by rights; `/actions/execute` runs them
    (`Endpoints/Actions/`).
- **Client methods** (`client-operations/src/client-methods.ts`) are Spark's existing browser-side concept:
  - They are named steps registered with `withClientMethods`, as a closed set: "the server can only name a method the app
    registered".
  - They are subordinate to a server action: "authorization, state and the follow-up all stay inside that one action".

### F9 — Mercator: rows, layers and planes

- **The row model** (`libs/mercator/snap/src/properties.ts`): `PropertyRow {key, section: general|geometry, kind,
  value | null, varies, readOnly}`, 10 kinds.
  - **General rows,** for every shape: type, layer, colour, linetype, linetype scale, lineweight, transparency,
    thickness.
  - **Geometry rows** appear only when the whole selection is one type.
  - The distinct keys match the 42 `app.prop*` labels in `translations.json`.
- **Edits:**
  - Each sidebar field commits on change as one undo step (`editProperty` → `modify('properties', …)`).
  - The worker answers new rows after every edit and every selection change.
  - The Style dialog (PR #751) applies everything on OK, as one undo step.
- **Layers are drawing records, not Spark objects** (`docs/mercator_PRD.md` D32: "every object with a handle is one JSON
  record").
  - The Spark model has only `Drawing.json` and `ImportReport.json`.
  - A layer added in the Layers panel exists in the worker at once and reaches the server through Mercator's autosave.
  - Anonymous drafts never reach the server (D15).
- **Planes:**
  - In PR #751 a plane is a HATCH or a SOLID, styled by fill only (`styles.ts:6,21`).
  - A hatch's border is its boundary entities: `Hatch.isAssociative` and `HatchBoundaryPath.entities`
    (`libs/mercator/cad/src/generated/entities/hatch.ts:78,130`).
  - The reader fills them (`generated/io/documentbuilder.ts:923`), and both writers keep them (DWG
    `objectwriter.ts:1642`, DXF `dxfentitywriter.ts:1210`).
- **Colour:**
  - It is stored as one number: AutoCAD Color Index 0–256, with 256 = ByLayer and 0 = ByBlock, or a true colour.
  - ng-bootstrap's only colour component is `bs-color-picker` (hex value, `ngModel`, inline, resizable; touch and
    keyboard). It has no palette or swatch grid.
  - Fleet already wraps it as a Spark edit renderer (`apps/Fleet/Fleet/ClientApp/src/app/renderers/color-edit-renderer.component.ts`).
  - Mercator's Layers panel uses it too.
- **Tests:** E2E touches only the Style dialog (PR #751: `[data-style-tab]`, `[data-style-prop='color'] input`,
  `[data-style-ok]`).
- **Bundle:** Mercator does not import `po-form` today.

## 3. Reuse map: each concern and the Spark concept that covers it

| Concern | Existing concept | Extension |
|---|---|---|
| The object's type | JSON-only virtual types (F3) | None (D7) |
| Getting the type to the browser | `getEntityType` (F3) | Cache per session (D8) |
| Behaviour: load, reshape, save, create | `{Name}Actions`: `OnLoadAsync`, `OnRefreshAsync`, `OnSaveAsync`, `OnNewAsync` | The same lifecycle as client actions (G1, D11) |
| Who may do what | `security.json`, `getPermissions` | None: client actions use the same verbs (D11) |
| Rendering each attribute | `spark-po-form`, `InputTypePipe`, renderer registry | Read-only shown, compact layout, hooks (G4, G6) |
| A value that reshapes the form | `triggersRefresh`, overlay, `ShapeForStatus` (F4) | The refresh answered by the app (G2) |
| The drawing's lists | Answer `options` on lookups and references (F5) | Applied on load too, with no server fetch (G2) |
| Fixed lists | `TransientLookupReference` | None |
| Creating a referenced object | Add new (F6) | Routed to client actions for a virtual type (G7) |
| Several objects edited at once | [U] Vidyano's bulk edit | `isValueMixed` (G5, D15) |
| Actions the user invokes | `actions.json`, `/actions/list`, client methods (F8) | `runsOn: client` (G8, D16) |
| App-specific inputs | The renderer registry | `valueChange` reaches refresh and save (G2) |

### The generic extensions (G)

- **G1 — Client actions for JSON-only virtual types.**
  - **Registration:** by type name (`withClientActions`, a closed set like `withClientMethods`), or provided per
    component, so a Mercator viewer can hand its own worker to them.
  - **The hooks** (`SparkClientActions` in `@mintplayer/ng-spark/models`): `onLoad`, `onRefresh`, `onSave`, `onNew` and
    `customActions`. Each takes one argument object, `{ entityType, context, … }`: `onRefresh` adds `object` and
    `triggeredBy`, `onSave` adds `object`, `changed` and `isNew`, `onNew` adds `parent` and `searchTerm`. Each answers a
    `PersistentObject` (or a promise of one); `onSave` may answer a refusal (`{ validationErrors }`) or nothing.
  - **The wrapper** is `spark-client-object-form` in the new entry point `@mintplayer/ng-spark/client-objects`, with
    `withClientActions`, `SparkClientMetadata` (D8) and `SparkClientCustomActions` (G8).
  - **A thin wrapper around `spark-po-form`** runs the lifecycle:
    - fetches the type (D8) and the permissions;
    - calls `onLoad`, with a loading state so nothing renders before the first answer;
    - applies answers;
    - saves in one of two modes: **per committed field** (the sidebar, D12) or **on OK** (a dialog).
  - **The wrapper refuses a type that has a `clrType`** (D11).
- **G2 — The form's seams.**
  - The coordinator's `send` goes to the app's handler when one is given, and `canRefresh` accepts that handler in place
    of `objectTypeId`.
  - A load answer is applied like a refresh answer, `options` included. Lookups and references whose options came with
    the object are not fetched from the server.
  - Every write path reaches `noteChange` and the commit: native inputs, both pickers, and a renderer's `valueChange`.
- **G3 — Dropped (D19).** It moved the retry modal's helpers that build an `EntityType` from a `PersistentObject`. Since
  D8 the type comes from the server, so the wrapper needs none of them.
- **G4 — Read-only attributes shown, disabled.** Opt-in, default unchanged.
- **G5 — Mixed values (D15), with Vidyano's names (D18).**
  - **The flags:** `differsInBulkEditMode` on `PersistentObjectAttribute` (and in the refresh overlay), and `isBulkEdit`
    on `PersistentObject`. TypeScript only (D18).
  - **How each input shows it:** "Varies" (`common.varies`) as the placeholder of text and number fields and both
    pickers, in place of "Select…" in a dropdown, and an indeterminate checkbox. No required star while it varies.
  - **Writing:** only a field the user changes is written. Choosing "Varies" is never a value, and a field that still
    varies is never checked against its rules.
- **G6 — Layout and hooks.**
  - A compact layout (`layout="compact"`, opt-in): a single tab without a tab strip, no cards, and groups as headed
    sections (`section[data-spark-group]`).
  - `data-spark-attribute="<name>"` on every row.
  - No empty option for a required lookup once it holds a value.
  - The `committed` output (D12, D23): a field is committed by its change event, by Enter (not one that closes an
    input method's composition), by a pick in a dropdown or picker, and by a renderer's `valueChange`.
- **G7 — Add new for a virtual target type.** The New modal asks the target type's client actions (`onNew`, then
  `onSave`) instead of `newObject` and `create`. A refusal from `onSave` shows the way a server validation error does.
- **G8 — Client custom actions (D16).**
  - **Declaration:** in `actions.json` with `"runsOn": "client"`, granted in `security.json`.
  - **Listing:** by `/actions/list` as today.
  - **Execution:** `/actions/execute` refuses a client-run action, and the browser runs an action only when it is listed
    and registered.
  - **Built:** `ActionDefinition.RunsOn` (`server` by default; `client` is refused on New, Edit and Delete by the
    catalogue loader). `/actions/list` lists a client action without a C# class, and only on a type without a
    `ClrType`; it says `"runsOn": "client"`. `/actions/execute` answers 400 for one, whatever class shares its name.
    `runsOn` is in the schema (`ActionsFileEntry`) and in `actions.json`'s structural hash (D24).

## 4. Decisions

| # | Decision | Source |
|---|---|---|
| D1 | No parallel form model. The object is a `PersistentObject`, rendered by `spark-po-form`. Lists are lookups or references, reshaping goes through `triggersRefresh` and the refresh flow, and app-specific inputs are attribute renderers. | Owner 2026-12-04 |
| D2 | A value, and a list that depends on the open drawing, never go to the server. The browser builds the object, answers its refresh and save, and supplies those lists. | Owner 2026-12-04 |
| D3 | Generic behaviour lands in ng-spark (and the Spark server, for G8). Mercator only declares its types, implements its client actions and registers its renderers. | Repository rule: Spark is generic |
| D4 | One issue (#753) and one pull request for the ng-spark changes and Mercator's adoption. | Owner rule: one PR per task |
| D5 | The branch starts from master, and **this pull request merges first: #751 is then rebased onto master** and adopts the form there. That covers the Style dialog (the three style types, plane Fill and Border) and Copy and Paste style as client custom actions in the shape menu, all of which need #751's code. So #753 ships G8 with a spec as its consumer, and #751 is its first app consumer. Master is never merged into either branch. | Owner 2026-12-04 ("we will rebase #751 onto this work after this pull-request is merged"); owner rule |
| D6 | The new APIs are additive and opt-in: today's edit, detail and retry pages render as before. ng-spark ships them as a minor version (major = Angular). | Versioning rule; F7 (specs assume today's DOM) |
| D7 | **Mercator's types are JSON-only virtual types**: hand-authored files in `App_Data/Model`, with no C# class. After an edit, `--spark-synchronize-model` re-stamps their hash. That is the one exception to "never hand-edit model JSON" (F3). Labels are model keys in `translations.json`. A test keeps the attribute names in step with `properties.ts`'s keys. | Owner, grill Q1 ("model-json files that aren't backed by a C# entity") |
| D8 | **The browser fetches each type once** with `getEntityType`, and the permissions with `getPermissions`, and caches them for the session. After that, nothing about the object goes to the server (D2). Each type needs a Query grant. | Owner, grill Q2 |
| D9 | **Four types for the two surfaces**, plus the types they reference (D13): **`MercatorShape`** for the sidebar, and **`MercatorPointStyle`, `MercatorLineStyle`, `MercatorPlaneStyle`** for the Style dialog. <ul><li>`MercatorShape` holds every distinct property key, in groups General and Geometry. The client actions hide what the selection lacks, through `showedOn`.</li><li>`MercatorPlaneStyle` has two groups. **Fill:** colour, transparency, pattern scale, pattern angle. **Border:** colour, linetype, linetype scale, lineweight, transparency.</li></ul> | Owner, grill Q3 ("planes should have both a fill-style and border-style properties"; the cut delegated to me) |
| D10 | **A plane's border is its associative boundary entities** (F9). A plane without any (non-associative, or a SOLID) shows the Border group read-only, with "no border". Creating a border is a separate issue. S7 measures how common each case is in the survey corpus. | Owner, grill Q4 |
| D11 | **Client actions and `security.json`.** <ul><li>(1) Client actions exist only for JSON-only virtual types; the wrapper refuses a stored type, whose lifecycle stays on the server.</li><li>(2) Their hooks use the standard verbs and rights from `getPermissions`: `onLoad` needs Read, and `onRefresh` and `onSave` need Edit; `onNew` needs New. Without Read nothing renders; without Edit the form is read-only.</li><li>(3) Client custom actions (G8) are declared, granted and listed like server ones.</li><li>(4) Browser checks keep one vocabulary and gate the UI; they are not a security boundary. The boundary is (1) plus D2. Anything that must be authoritative stays a server action, with client methods for its browser steps.</li><li>(5) Mercator grants its types to signed-in users and to the anonymous group, because anonymous visitors draw too.</li></ul> | Owner, grill Q5 ("security.json can still be the backbone"; delegated to me) |
| D12 | **A sidebar edit is a save.** Each committed field (on change or Enter, never when unchanged) calls `onSave` with that one change: one undo step. Its answer is the reloaded object. A refresh only reshapes and never writes. The Style dialog saves on OK, with every change, as one undo step. | Owner, grill Q6 |
| D13 | **Layers are a client-side `Reference`** to the JSON-only `MercatorLayer` type, with `canAddNewReference`. `onLoad` gives the candidates as `options` (F5). Add new runs `MercatorLayer`'s client actions (G7): its `onSave` adds the layer to the document, and autosave persists it. A duplicate name comes back as a validation error. **Linetype** is a `Reference` to `MercatorLinetype`, without Add new. **Lineweight** is a server `TransientLookupReference`, a fixed list. | Owner, grill Q7 (owner's idea, refined: layers are drawing records, F9) |
| D14 | **Colour has four modes.** `ColorMode` is a server lookup (ByLayer, ByBlock, Index colour, True colour) that triggers a refresh. The client actions' `shape(object)`, mirroring Fleet's `ShapeForStatus`, shows `ColorIndex`, with a 255-colour grid renderer kept in Mercator, or `TrueColor`, with a `bs-color-picker` renderer like Fleet's. Index colours stay index colours. | Owner, grill Q8 |
| D15 | **A generic mixed state** (G5). | Owner, grill Q9 |
| D16 | **Client custom actions ship in #753** (G8). In Mercator, Copy style and Paste style become client custom actions on `MercatorShape`, granted to signed-in and anonymous users. The right-click shape menu takes its entries from `/actions/list`, and the Ctrl(+Shift)+double-click gestures run the same actions by name, only when listed. They land with the Style dialog (D5). | Owner, grill Q10; the placement is mine (no new buttons) |
| D17 | **Fixed lists are server lookups**: `ColorMode` and Lineweight are `TransientLookupReference`s in Mercator, translated, fetched once like the types (D8). Lists that depend on the drawing come from `onLoad` (D2). | Mine, from D8 and D13 |

Decided while building (2026-12-04), each from the code it rests on:

| # | Decision | Evidence |
|---|---|---|
| D18 | **Vidyano's names for the mixed state**: `differsInBulkEditMode` on the attribute and `isBulkEdit` on the object, in place of `isValueMixed`. **TypeScript only**: no server path sets or reads them in #753, since a client object never reaches the server. A server-side bulk edit would add the C# members with the behaviour. | Vidyano sets `DiffersInBulkEditMode = true` and `Value = null` per differing attribute (`PersistentObject.cs:1164-1196`) and saves only `IsValueChanged` attributes (`1PersistentObjectActions2.cs:919`); its label hides the required star in bulk edit (`persistent-object-attribute-label.scss:84`). |
| D19 | **G3 is dropped.** | D8: the wrapper fetches the type, so nothing builds one from an object. |
| D20 | **`onRefresh` receives what the server's refresh receives**: the posted values, as name, value and `isValueChanged` (`buildRefreshPayload`, `spark-po-form.component.ts`). It answers the whole object, shaped again. | The coordinator is shared with the server path (S2); a client refresh that got more than the server's would diverge from it. |
| D21 | **A new layer is a command of the head.** `layerAddCommand` (`libs/mercator/cad/src/layer-add.ts`) copies layer 0's record without its extension dictionary, reactors and extended data, names it, and appends it to the layer table, so every layer index the renderer holds stays valid (`DrawContext.indexOf`, §5.24). It is undoable and saved like the LINK mode's records (`withAppId`, `setLinkMode`). The worker pushes the layers after any change to the table (a command, an undo, a redo, another tab's save). A name that is empty, has a DXF-invalid character, is longer than 255 or is taken (ignoring case) is refused, and the New popup shows why. | `PartialDocument.load` made a new `Table` for a table put again, while the document kept the old one, so `document.layers` never saw a new entry. `load` now puts the new table in the document's member of the same handle and re-owns its entries (`records.ts`, tested in `layer-add.test.ts`). |
| D22 | **The drift test lives in the snap lib** (`libs/mercator/snap/src/properties-model.test.ts`), reading `MercatorShape.json`, which is a declared input of its `test` target. It checks every row key against an attribute, every attribute against a row key, and each kind against its data type, reference or lookup. | The Mercator app has no unit runner (its `test` target runs `production-build.test.mjs`). `quickSelectProperties` already lists every row key and kind. |
| D23 | **What a commit is.** A text or number field: its change event or Enter. A dropdown, a picker or a checkbox: the pick. A renderer: its `valueChange`. The true-colour renderer reports only when the interaction ends (pointer up, a slider's change, a key up), so a drag is one change and one undo step. | `bs-color-picker` has no "interaction ended" output, only `valueChange` per step (`mintplayer-ng-bootstrap-color-picker.d.ts`). |
| D24 | **`runsOn` is structural** in `actions.json`'s hash, beside `showedOn` and `selectionRule`: it decides whether the server runs an action. No existing hash moves, since a field enters the hash only when an action states it. | `ConfigFileShape.Describe` (`ConfigFileShape.cs:171-176`). |
| D26 | **Renderers can be provided per component**: `provideAttributeRenderers([...])` in `@mintplayer/ng-spark/renderers` puts a component's renderers ahead of the app's for everything inside it. A lazily loaded component keeps its renderers, and whatever they import, in its own chunk. | S4: registering Mercator's two in `provideSpark` moved `bs-color-picker` into `main` (+28 kB); provided by the panel, `main` grows 4 kB. `SPARK_ATTRIBUTE_RENDERERS` is injected by every host (`spark-po-form`, `spark-po-presenter`, the grid, dashboards), so one provider serves them all. |
| D25 | **Transparency is a server lookup too** (D17's rule), and **`MercatorLinetype` is read-only**, with Query and Read only: a linetype comes with its definition, which the sidebar cannot make. Each of Mercator's three types is granted to signed-in and anonymous users, with New on `MercatorLayer` only. | `security.json` rights `…0030`–`…0037`; `securityPosture.txt`. |
| D27 | **A virtual type's model says where an attribute is drawn; the client action hides it per object.** Every `MercatorShape` attribute is `showedOn: PersistentObject` in the model. `shapeObject` sets `showedOn` on each attribute (`None` without a row, the colour fields per mode), as Fleet's `ShapeForStatus` does on the server. | CI run 47422208554: `HiddenAttributesStayProtectedTests` refuses any writable attribute a model marks `showedOn: None` unless it is allow-listed. With the model at `None`, 34 attributes failed it. The model hash does not include `showedOn`, so the synchronize left `modelHashes.json` as it was. |
| D28 | **A virtual type says in its model file that it runs in the browser: `"runsOn": "client"`** (#813, 2026-12-13), the word `actions.json` uses for a custom action (G8). <ul><li>`--spark-verify-model` then takes the type's refresh triggers as implemented by `onRefresh`, which it can't read. Without it the triggers of a type with no `{Name}Actions` override still fail, so a virtual type that nothing refreshes is still found.</li><li>On a type with a `clrType` it is refused (D11 (1)).</li><li>It is no write gate, so the model hash leaves it out.</li><li>Mercator's three types declare it.</li></ul> | Mercator's model check exited 3 on master over `MercatorShape`'s nine triggers, and no run showed it, because CI's hand-kept app lists left Mercator out (#814, #821). CI now finds the apps by their `modelHashes.json`. Rejected: skipping every virtual type (it loses the second case), and reading the TypeScript. |

## 5. Spikes

| # | Question | Done when |
|---|---|---|
| S2 | **The refresh to the app.** Focus kept when an answer re-renders, and the three timings with a handler that answers at once (by reading: done, §5.1). | A spec with a 3-attribute object, for each timing. |
| S3 | **Mixed values.** How Vidyano's bulk edit marks and applies unchanged attributes (verify [U]). Whether `bs-checkbox` has an indeterminate state, and how the lookup and reference pickers can show "Varies". | Each input rendered in a prototype, and the write rule settled. |
| S4 | **The compact layout.** A 15-attribute object with two groups in a 300 px pane and at 390 × 844. The bundle size `spark-po-form` adds to the viewer chunk. | Screenshots and the chunk size; lazy loading if it is heavy. |
| S5 | **References at scale.** 500 layers in the reference picker: open time, search, keyboard. | Timings, and the display settled (dropdown or modal). |
| S6 | **Number entry.** `type="number"` with a decimal comma in nl and fr (Chromium, Firefox), rounding to 6 decimals, `step`. | A decision: `decimal` stays `type="number"` or gets a renderer. |
| S7 | **Associative hatches** in the survey corpus (`D:\Papa\Opmetingen`, DWGs first; never into the repository). | Counts per file of associative and non-associative hatches, and SOLIDs. |
| S8 | **The metadata path.** `getEntityType` and `getPermissions` for an anonymous visitor with the anonymous grant; the requests a first sidebar open costs; where the cache lives (ng-spark, given #320). | Request counts, and the cache's place decided. |

S1 (where the type is declared) was settled by the grill instead: D7 and D8. Evidence for each spike goes in §5.1 as it
lands, with numbers and file:line.

### 5.1 Spike evidence

**S2, by reading (2026-12-04): the refresh has a single server seam. The behaviour still needs a prototype.**

- **The seam.** The form builds its `RefreshCoordinator` with a host (`po-form/src/spark-po-form.component.ts:1015-1033`).
  The host's `send` is the only call to the server: `sparkService.refresh(objectTypeId, buildRefreshPayload(),
  triggeredBy)`. The host contract is `RefreshCoordinatorHost` (`refresh-coordinator.ts:4-13`), "so it can be tested
  without mounting a form".
- **The gate.** `canRefresh` (`:1006-1008`) also needs `objectTypeId()`. With an app handler it must accept the handler
  instead.
- **Reused unchanged:**
  - sequencing, with superseded answers dropped (`refresh-coordinator.ts:114-133`);
  - the busy state;
  - `apply`, which sets the attribute overlay from the answer and merges the values.
- **A half-typed value survives.** `mergeRefreshValues(sent, current, response)` (`models/src/refresh-overlay.ts:105-122`)
  takes an answered value only where it differs from what was sent. Whatever the user typed after the request left is
  kept, unless the answer changed that same attribute.
- **So the refresh half of G2 is small:** an optional handler `(object: PersistentObject, triggeredBy: string) =>
  Promise<PersistentObject>`. `send` calls it when it is set, and `canRefresh` accepts it in place of `objectTypeId`.
- **Still to prove in a spec:** focus is kept when an answer re-renders the form, and the timings `ValueChanged`
  (debounced for free text), `Auto` and `Blur` hold with a handler that answers at once.
- **Built (2026-12-04):** `refreshHandler` on `spark-po-form`; `spark-po-form-client.spec.ts` proves the handler answers
  instead of the server and that its answer reshapes the form, and that `canRefresh` accepts it. The coordinator's
  timings are its own and unchanged (`refresh-coordinator.spec.ts`).

**S3, from Vidyano's source (2026-12-04): bulk edit marks a differing attribute and writes only what changed.**

- **Marking:** the server sets `DiffersInBulkEditMode = true` and `Value = null` on each attribute whose objects differ
  (`PersistentObject.cs:1164-1196`); the object carries `IsBulkEdit`.
- **Writing:** the save applies only attributes with `IsValueChanged` (`1PersistentObjectActions2.cs:919`), so a field
  left alone keeps each object's own value.
- **Display:** the label hides the required star in bulk edit (`persistent-object-attribute-label.scss:84`).
- **Spark's inputs:** `bs-checkbox` has an `indeterminate` model input; the lookup and reference pickers took a
  `placeholder` input, which shows "Varies".
- **So:** D18's names, and G5 as built.

**S4, the bundle (2026-12-04): the sidebar on Spark's form costs 13.6 kB in the editor's lazy chunk and 4.2 kB in
`main`.**

- **Baseline:** master `67206685d`'s deploy build (run 47354967356): `main` 664.34 kB, the editor's chunk 594.47 kB.
- **First cut:** with the two colour renderers registered in `provideSpark`, `main` grew to 692.61 kB, because the
  renderers and `bs-color-picker` went into every page's initial bundle.
- **So D26:** the renderers are provided by the panel itself. Rebuilt: `main` 668.49 kB (+4.15 kB, the new
  `client-objects` registry and metadata in the app's shared Spark code), the editor's chunk 608.02 kB (+13.55 kB), and
  `bs-color-picker` only in the editor's chunk.
- `spark-po-form` itself was in `main` already: the app's Spark pages (My drawings, the account pages) use it.
- **The layout, seen** (2026-12-04): screenshots from the E2E host with a picked line, on the desktop viewport and at
  390 × 844.
  - On the desktop the sidebar shows labels beside fields, General and Geometry as headed sections, and the read-only
    Type disabled.
  - At 390 × 844 the labels stack above their fields, and the true-colour picker fits.
  - **One defect, fixed:** the index grid's 24 tracks (`repeat(24, 1fr)`) could not shrink below the swatches'
    `min-width`, so the last hues were cut off at the panel's edge. With `minmax(0, 1fr)` tracks and square swatches, the
    grid takes the field's width.

**S5, by reading (2026-12-04): 500 layers go in the reference picker's modal, searched and paged in memory.**

- With options supplied, the picker's candidates are the list itself (`applyRefreshedOptions`: an id and a breadcrumb
  per option) and no query runs (`loadReferenceOptions` skips a supplied attribute).
- The picker opens a modal with a datatable over those rows, searchable and paged in the browser. A dropdown of 500
  entries would be the worse display. Not timed: the E2E drawing has a handful of layers.

**S6, by reading (2026-12-04): a decimal stays `type="number"`, with `step="any"`.**

- `step="0.01"` made the browser flag a coordinate such as 152004.125 as invalid, so the step is now `any`.
- A decimal comma is the browser's to accept, per locale. ~~Not verified in Firefox with nl or fr [U]; the old panel
  accepted a comma in text, so a surveyor who types one in Firefox may need the point.~~ **Checked (2026-12-05, #751):**
  a page as the form renders it (`<html lang>`, which ng-spark's language service sets, and `<input type="number"
  step="any">`), with "0,27" and "0.27" typed.
  - Chromium 158 (browser locale nl-NL) reads both as 0.27 under nl, fr and en.
  - Firefox 150 reads both under nl and fr. It refuses the comma under en, where the form says "Enter a value".
  - `type="number"` stays.

**S7, measured (2026-12-05, #751): most planes in the survey corpus have no border.** Our DWG reader over the
corpus's DWGs (384 files, 27 s; 2 are no DWG version it knows), counts per file, nothing copied into the repository:
- 24,156 hatches in 374 of the 382 drawings read. 6,120 (25%) are associative, and all but one of those name their
  boundary entities (11,724 handles in all). The other 18,036 (75%) are not associative.
- 14,231 of the hatches are solid fills, and 4,259 SOLIDs are spread over 22 drawings.
- The associative ones sit in 27 drawings, one of which holds 4,176 of them.

So D10's read-only Border with its note ("no border", #751's `data-style-no-border`) is the common case, not an edge
one. Creating a border (D10, its own issue) would serve three planes in four.

**S8, by reading (2026-12-04): a first sidebar open costs two requests and one per lookup, and the cache is the
app's.**

- `SparkClientMetadata` asks `GET /spark/types/{type}` and `getPermissions` once per type for the app's lifetime, as
  `SparkService.getQueryByName` keeps the query catalogue. A failed fetch is not kept.
- The form fetches each server lookup once per mount (`loadLookupReferenceOptions`): `MercatorColorMode`,
  `MercatorLineweight` and `MercatorTransparency`.
- **Anonymous:** `/spark/types/{id}` is Query-gated (`SparkCatalogue.GetEntityTypeAsync`), which D25's grants give
  anonymous visitors. A lookup bound to a type the caller may Read is readable without signing in (#453,
  `LookupReferences/Get.cs`, `IsBoundToReadableTypeAsync`).

## 6. Scope

**In: ng-spark and the Spark server.**
- G1, G2 and G4–G8, with specs (G3 dropped, D19).
- `runsOn` with the execute endpoint's refusal (G8). No C# mirror of the mixed state (D18).
- A guide (`docs/guide-client-objects.md`), with D11's rules spelled out, and the README's entry-point table.

**In: Mercator, in #753.**
- **Types and grants:**
  - the model files for `MercatorShape`, `MercatorLayer` and `MercatorLinetype`;
  - their grants for signed-in and anonymous users (D25);
  - translations for their model keys;
  - the `ColorMode`, Lineweight and Transparency lookups;
  - the drift test between the model and `properties.ts` (D22).
- **Client actions:** the three types', with the mapping between the worker's rows and the object, and the colour modes.
- **Adding a layer** from the Layer field's Add new (D13, D21).
- **Renderers:** the 255-colour grid and the true-colour picker.
- **The sidebar on the wrapper:** saving per field.
- **E2E:** a sidebar edit (colour mode, end point, length read back).

**In: Mercator, in #751 after this merges (D5).** The three style types, the Style dialog on the wrapper (three tabs,
the plane's Fill and Border, saving on OK), Copy style and Paste style as client custom actions in the shape menu, S7,
and the Style dialog's E2E, its selectors kept or migrated.

**Out:**
- Creating a plane's border (D10; its own issue).
- Server-side changes to the refresh endpoint.
- Client-side evaluation of `rules` beyond what the form does.
- Custom point, line and hatch styles (#752).

## 7. Risks

- **In-place mutation:** native inputs mutate `formData` in place (F7). G2's commit must come from every write path, not
  from the `model`'s change.
- **Whole-shape answers:** an answer is the whole new shape (F4). Mercator's `shape()` must set every attribute's
  `showedOn` each time; an omission falls back to the model.
- **Bundle size:** `spark-po-form` brings CDK drag-drop, tree-select, tables and the pickers into the viewer chunk (S4).
- **Focus:** an answer must not steal focus or overwrite a field being typed in (S2).
- **The Query grant** on types with no collection has odd semantics. If the types are ever put in a program unit, they
  would show up as queries that list nothing.
- **Translations and goldens:** Mercator has no translations golden today (`tests/MintPlayer.Spark.Tests/Layering/Golden`
  holds CodeCoverage's and QnA's). Check whether new model keys bring Mercator under the layering tests, and regenerate any
  golden in the same commit.
- **Published API:** ng-spark is on npm, and the Spark packages on NuGet. G1–G8 and `isValueMixed` are additive (D6),
  but their names are permanent once released.

## 8. Grill record (2026-12-04)

| Q | Question | Answer |
|---|---|---|
| Q1 | Where are Mercator's types declared? | Model JSON files without a C# class (D7) |
| Q2 | How does the browser get a type? | Fetched once with Spark's own mechanisms, then browser-only (D8) |
| Q3 | How many types? | Delegated: four, with the plane's Fill and Border (D9) |
| Q4 | A plane's border when it has none? | Boundary entities only; otherwise read-only (D10) |
| Q5 | The contract between app and form? | Client actions; `security.json` stays the backbone (D11) |
| Q6 | Does a sidebar edit refresh or save? | Save (D12) |
| Q7 | Layer and linetype? | A client-side Reference with Add new (D13) |
| Q8 | Colour? | Four modes, with the index grid and the true-colour picker (D14) |
| Q9 | Several shapes with different values? | A generic mixed state (D15) |
| Q10 | Client custom actions in #753? | Yes, with Copy and Paste style (D16) |
