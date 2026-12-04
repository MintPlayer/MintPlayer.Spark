# PRD: client-side persistent objects in `spark-po-form` (#753)

**Status:** Design (2026-12-04). Spikes S1–S6 next; no code yet. The plan and log are in
[spark_client_objects_plan.md](spark_client_objects_plan.md).

## 1. Goal

Show and edit an object that lives in the browser with Spark's own form, `spark-po-form`. Editing it makes no backend
round trip. The form must render the proper input for each attribute, as it does for a stored object:

- number, checkbox, date and colour inputs;
- a lookup as a dropdown or a modal picker;
- a custom renderer where an app needs one.

The first consumer is Mercator (apps/Mercator):

- its **properties sidebar** (on master);
- its **Style dialog** (PR #751, not merged yet).

Both hand-roll `<input type="text">` rows today and format and parse every value themselves.

**The owner's rule for this feature (2026-12-04): "reuse as many stuff and principles from the Spark/Vidyano framework as
possible."** Every concern below is mapped onto an existing Spark concept first (§3). A new one is designed only where
none exists, and then as the smallest extension of the nearest concept.

## 2. Research findings

From a three-agent investigation on 2026-12-04, plus checks by hand. Line numbers are at master `67206685d` unless the
finding says PR #751. [U] marks a claim not yet verified in code.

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

It builds the type in the browser because a virtual retry object has no `security.json` grant, so `getEntityTypes()`
would not return it. This is the precedent: a `PersistentObject` that is not a stored entity, shown in Spark's form.
The helpers are private to that component and are not exported.

### F3 — Spark has virtual types: declared in the model, never stored

- **The concept:** `libs/spark/MintPlayer.Spark.Abstractions/EntityTypeDefinition.cs:23-30` documents the "JSON-only
  virtual type": `ClrType` is null, the type is served only through `{Name}Actions.OnLoadAsync(id, parent)`, and
  "everything document-shaped 404s".
- **The shipped example:** `apps/Fleet/Fleet/App_Data/Model/ConfirmDeleteCar.json` is a model-declared object with typed
  attributes, scaffolded by `manager.GetPersistentObjectAsync` (`apps/Fleet/Fleet/Actions/CarActions.cs:156`) inside a
  retry round trip. It never touches the database. The analysis is `docs/issue_324_PRD.md` F3.
- **What's missing:** a way to deliver such a type's metadata to the browser without a round trip per object, and a way
  to edit its values without the server.

### F4 — Spark's refresh is Vidyano's "the object reshapes as you type"

- **Server side:** `libs/spark/MintPlayer.Spark/Actions/SparkRefreshArgs.cs` documents the refresh. The handler is handed
  "the in-progress object as the user currently has it on screen, and the attribute whose change asked for the refresh".
  The object "is not the persisted entity and may never become one", and mutating it "changes what the form renders;
  it does not write anything".
- **Client side:**
  - An attribute declares `triggersRefresh: 'None' | 'Auto' | 'ValueChanged' | 'Blur'` (`models/src/entity-type.ts:29`).
  - The form's `noteChange` (`:984-987`) asks `refreshDispatch(attr)`, and `RefreshCoordinator`
    (`po-form/src/refresh-coordinator.ts`) debounces and sends through `sparkService.refresh(objectTypeId, payload,
    triggeredBy)` (`:1015`).
  - There is no way to send it anywhere but the server, and without an `objectTypeId` it does nothing.
- **What this means for Mercator:** an edit in Mercator's sidebar has exactly this shape. The worker applies the change
  and answers the reshaped rows: change `endX` and `length` and `angle` follow. The worker plays the server's part.

### F5 — Lookups are `LookupReference` by name, fetched from the server

- **Model:** `models/src/lookup-reference.ts` declares `LookupReference {name, isTransient, displayType, values:
  {key, values: TranslatedString, isActive, extra?}[]}` and `ELookupDisplayType {Dropdown = 0, Modal = 1}`.
- **Server:** lookups are C# `TransientLookupReference` or `DynamicLookupReference` (`libs/model/MintPlayer.Spark.Model`),
  bound with `[LookupReference(typeof(...))]`, and served at `GET /lookupref/{name}`.
- **Client:** the form keeps `lookupReferenceOptions = signal<Record<string, LookupReference>>` (`:350`) and fills it by
  name from the server (`:636-658`).
- **The picker:** `SparkLookupPickerComponent` fetches nothing; it takes its options as an input.

A drawing's layers and linetypes exist only in the browser's worker, so they can never come from the server.

### F6 — Gaps in the form, against what Mercator's sidebar does today

| Gap | Evidence |
|---|---|
| No per-attribute change event | Native inputs mutate `formData()` in place (`formData()[name] = $event; onFieldChange(attr)`), so even the `model`'s change may not fire. Pickers and renderers copy and `.set()`. |
| A custom renderer never triggers a refresh | The renderer's `valueChange` callback only sets `formData`, without `noteChange` (`:720-735`). |
| Read-only attributes are hidden | `editableAttributes` filters out `isReadOnly` (`:440`). Mercator shows them (type, length, area, …) as read-only fields. |
| No mixed value | Several selected shapes with different values show as "varies" in Mercator (an empty field with a placeholder, written only when typed in). Spark has no such notion. [U] Vidyano's bulk edit has one: a single object for many rows, and only the attributes that changed are applied. |
| One layout only | Every tab and group is a `bs-card class="m-3"`, and every row is label `md=4` beside input `md=8`. `columnSpan`/`columnCount` are in the model but unused by the template. A 300 px dock pane gets a card in a card and cramped rows. |
| No per-attribute test hook | The template's only data hook is `data-spark-tab`. Mercator's E2E reads `[data-style-prop='color'] input`. |
| Validation comes from the server | `rules` (`ValidationRule`) exist, but the form evaluates none on the client. It shows the `validationErrors` input under the field. |

### F7 — Mercator's side

- **The row model** (`libs/mercator/snap/src/properties.ts`, on master): `PropertyRow {key, section: general|geometry,
  kind, value | null, varies, readOnly}`, with 10 kinds (`type`, `text`, `number`, `angle`, `bool`, `layer`, `color`,
  `linetype`, `lineweight`, `transparency`).
- **General rows,** for every shape: type, layer, colour, linetype, linetype scale, lineweight, transparency, thickness.
- **Geometry rows** appear only when the whole selection is one type. They exist for LINE, ARC, CIRCLE, ELLIPSE,
  LWPOLYLINE, POLYLINE, TEXT, MTEXT, INSERT, POINT and HATCH. Some are derived and read-only, others settable (a circle's
  area sets its radius).
- **Conversions** (PR #751's `property-text.ts`; inside the panel on master):
  - colour as an AutoCAD colour index 0–255, `#rrggbb`, ByLayer or ByBlock (stored as a number);
  - lineweight in mm from a fixed list, or ByLayer, ByBlock or Default;
  - transparency 0–90, ByLayer or ByBlock;
  - angles stored in radians and shown in the drawing's unit (deg or gon);
  - numbers rounded to 6 decimals, with a decimal comma accepted.
- **Edits:**
  - Each field commits on change as one undo step (`editProperty` → `modify('properties', …)`).
  - The worker answers new rows after every edit and every selection change (`refreshSelectionData`).
  - The Style dialog (PR #751) keeps its edits and applies them all on OK, as one undo step.
- **Tests:** E2E touches only the Style dialog (`MercatorDraftingTests.cs`, PR #751: `[data-style-tab]`,
  `[data-style-prop='color'] input`, `[data-style-ok]`); nothing tests the sidebar.
- **Bundle:** Mercator imports many ng-spark entry points but not `po-form`. The form reaches its bundle only through
  the lazy po-edit and po-detail routes.

## 3. Reuse map: each concern and the Spark concept that covers it

| Concern | Existing concept | Extension needed |
|---|---|---|
| The object and its values | `PersistentObject` with `PersistentObjectAttribute.value` | None: the app builds one in the browser |
| Its type: attributes, data types, labels, order, groups | `EntityType`; virtual types (F3) | How the browser gets it: S1 |
| Rendering each attribute | `spark-po-form`, `InputTypePipe`, renderer registry `editComponent` | Read-only display, a compact layout, a per-attribute hook (G4–G6) |
| Browser-built type from an object | The retry modal's `entityTypeFromPo` (F2) | Move it into the library and export it (G3) |
| Lookup lists | `LookupReference`, `ELookupDisplayType`, `SparkLookupPickerComponent` | Lookups the app supplies, by name (G1) |
| "This change reshapes the object" | `triggersRefresh`, `RefreshCoordinator`, `OnRefreshAsync`/`SparkRefreshArgs` | A refresh the app answers instead of the server (G2) |
| Several objects edited at once | [U] Vidyano's bulk edit | Mixed values (G5) |
| App-specific inputs (colour index, …) | The renderer registry (`withAttributeRenderers`) | `valueChange` must also trigger the refresh (G2) |
| Showing it in a dialog | `bs-modal` + `spark-po-form`, as the retry modal does | None |
| Labels in three languages | `TranslatedString` on the attribute; `model.{Name}.label` keys | None |

### The generic extensions (G)

- **G1 — App-supplied lookups.** A `lookups` input on `spark-po-form`, `Record<string, LookupReference>`, merged into
  `lookupReferenceOptions`. `loadLookupReferenceOptions` skips the names it holds. Such a lookup has `isTransient: true`
  and keeps the existing dropdown and modal displays.
- **G2 — A refresh the app answers.** A handler the app gives the form (an input, or a provider): `(object, triggeredBy)
  => Promise<PersistentObject>`. `RefreshCoordinator` sends to it instead of `sparkService.refresh`, with the same
  `triggersRefresh` timing (`ValueChanged` at once, `Auto` debounced, `Blur` on leaving the field). The answer merges into
  the form as a server refresh does. The renderer's `valueChange` path gets the `noteChange` it lacks.
- **G3 — Building a form from a `PersistentObject`.** `entityTypeFromPo`, `nestedPoToDict`, `dictToNestedPo` and
  `mergeAttributeMetadata` move from the retry modal into `@mintplayer/ng-spark/po-form` (or `models`) and are exported.
  The retry modal uses them from there.
- **G4 — Read-only attributes shown, disabled.** Opt-in (`readOnlyAttributes: 'hide' | 'show'`, default `'hide'`), so
  today's edit pages don't change.
- **G5 — Mixed values.** An attribute marked mixed shows no value and a "varies" placeholder. It is written, and its
  refresh fires, only once the user changes it. A boolean shows indeterminate. Modelled on Vidyano's bulk edit [U].
- **G6 — A compact layout and a per-attribute hook.**
  - The compact layout has no cards: groups become headed sections, the label stands above its field, and it fits a
    300 px pane. It is opt-in, so the existing specs keep their DOM.
  - Every row carries `data-spark-attribute="<name>"` for tests and styling.

## 4. Decisions

| # | Decision | Source |
|---|---|---|
| D1 | No parallel form model: the object is a `PersistentObject`, rendered by `spark-po-form`. Lookups are `LookupReference`s, a value that reshapes the object goes through `triggersRefresh` and the refresh flow, and app-specific inputs are attribute renderers. | Owner 2026-12-04 |
| D2 | A value and a drawing's lookup lists never go to the server. The browser builds the object, answers its refresh (Mercator: the worker) and supplies its lookups. | Owner 2026-12-04 ("would involve a backend request"); F5 |
| D3 | Generic behaviour (G1–G6) lands in ng-spark. Mercator only maps its rows and declares its renderers. | Repository rule: Spark is generic |
| D4 | One issue (#753) and one pull request for the ng-spark changes and Mercator's adoption. | Owner rule: one PR per task |
| D5 | The branch starts from master. The Style dialog, which exists only in PR #751, adopts the form after #751 is merged and this branch is rebased onto master. Master is never merged into it. | Owner 2026-12-04 ("switch to the master branch"); owner rule |
| D6 | The new APIs are additive and opt-in: today's edit, detail and retry pages render as before. ng-spark ships them as a minor version (major = Angular). | Versioning rule; F6 (specs assume the current DOM) |

## 5. Spikes

| # | Question | Done when |
|---|---|---|
| S1 | **Where is the type declared?** (a) A Mercator virtual type in the model: `[LookupReference]`, labels in `translations.json` and `--spark-synchronize-model`, as F3. Its metadata reaches the browser once, through `getEntityTypes()` with a grant, a dedicated endpoint or the app shell. (b) Built in the browser from Mercator's row definitions with G3. Or a split: the fixed style types declared in the model, the geometry rows built in the browser. | A prototype of `LineStyle` both ways. For (a): the requests it costs and where it is cached. For (b): how labels and translations resolve. Measured, then a decision (D7) with the owner. |
| S2 | **Can the refresh go to the app?** Is `RefreshCoordinator`'s `send` the only server seam? Does a returned `PersistentObject` merge into `formData` as a server refresh does, keeping focus and a half-typed value? Do the three timings hold? | A 3-attribute object whose handler doubles a value; spec-level evidence for each timing. |
| S3 | **Mixed values.** How does Vidyano's bulk edit mark and apply unchanged attributes (verify [U])? How do `input`, `bs-select`, the lookup picker and `bs-checkbox` show "varies", and does `bs-checkbox` have an indeterminate state? | The rendering of each in a prototype, and the rule for "written only once changed". |
| S4 | **Compact layout.** Does `bs-grid` with `xxs=12` stacking fit a 300 px pane and a phone? How do groups show without cards? | Screenshots at 300 px and 390 × 844 of a 15-attribute object with two groups. |
| S5 | **Lookups at scale.** A real survey drawing has hundreds of layers. A dropdown or the modal picker: time to open, search, and keyboard use. | Timings with 500 layers. A threshold that picks the display. |
| S6 | **Number entry.** Does `type="number"` accept a decimal comma in nl and fr, as Mercator's text fields do today? Does rounding to 6 decimals survive the round trip? What about `step`? | Behaviour in Chromium and Firefox per locale. A decision: `decimal` stays `type="number"` or gets a renderer. |

Evidence for each spike goes in §5.1 as it lands, with numbers and file:line.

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
  - `apply`, which sets the attribute overlay from the answer (`overlayFromResponse`: an answer can make an attribute
    read-only or hide it, as on the server) and merges the values.
- **A half-typed value survives.** `mergeRefreshValues(sent, current, response)` (`models/src/refresh-overlay.ts:105-122`)
  takes an answered value only where it differs from what was sent. Whatever the user typed after the request left is
  kept, unless the answer changed that same attribute.
- **So G2 is small:** an optional handler `(object: PersistentObject, triggeredBy: string) => Promise<PersistentObject>`.
  `send` calls it when it is set, and `canRefresh` accepts it in place of `objectTypeId`. Every write path still has
  to reach `noteChange` (F6).
- **Still to prove in a spec:** focus is kept when an answer re-renders the form, and the timings `ValueChanged`
  (debounced for free text), `Auto` and `Blur` hold with a handler that answers at once.

## 6. Scope

**In:**
- G1–G6 in ng-spark, with specs, a guide (`docs/guide-client-objects.md`) and the README entry-point table.
- The retry modal moved onto G3.
- Mercator's sidebar on the form:
  - rows mapped to a `PersistentObject`;
  - lookups for layers, linetypes and lineweights;
  - renderers for colour and transparency (and angle, if S6 says so);
  - the worker answering the refresh.
- Mercator's Style dialog on the form, after #751 (D5).
- E2E for a sidebar edit, and the Style dialog's existing selectors kept or migrated.

**Out:**
- Server-side changes to the refresh endpoint.
- Client-side evaluation of `rules` (F6) unless a spike needs it.
- Custom point, line and hatch styles (#752).

## 7. Risks

- **In-place mutation:** native inputs mutate `formData` in place (F6). A change event built on the `model` would miss
  them, so G2's event must come from every write path.
- **Bundle size:** `spark-po-form` brings CDK drag-drop, tree-select, tables and the pickers into Mercator's viewer
  chunk. Measure it in S4; if it is heavy, the sidebar loads it lazily.
- **Focus during a refresh:** the sidebar is live. An answer that reshapes the object must not steal focus or overwrite
  a field the user is typing in (S2).
- **Translations and goldens:** Mercator has no translations golden today (`tests/MintPlayer.Spark.Tests/Layering/Golden`
  holds CodeCoverage's and QnA's). If S1 moves labels into model keys (`model.{Name}.label`), check whether the layering
  tests start covering Mercator, and regenerate any golden in the same commit.
- **Published API:** ng-spark is on npm. G1–G6 are additive (D6), but their names are permanent once released.

## 8. Open questions

| # | Question | Leaning |
|---|---|---|
| Q1 | S1: model-declared virtual types, browser-built types, or the split? | The split: fixed types in the model (D1's spirit), geometry built in the browser (the rows differ per shape and are already defined once in `properties.ts`). Decided after S1. |
| Q2 | Layer and linetype: a strict lookup (Spark's way) or free text with suggestions (today)? The worker refuses unknown names anyway. | Strict lookup, with the modal picker above S5's threshold. |
| Q3 | Should the sidebar's read-only rows (length, area, type) stay as disabled fields (G4), or become a plain detail list? | Disabled fields: one form, one layout. |
