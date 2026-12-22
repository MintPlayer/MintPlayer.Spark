# Custom Attribute Renderers

Spark lets you replace the default display and editing of any PersistentObject attribute with your own Angular component. A **renderer** is identified by name in the model JSON and resolved at runtime from a global registry.

## Overview

Each attribute in a model JSON file can declare a `renderer` and optional `rendererOptions`:

```json
{
  "name": "PromoVideoUrl",
  "dataType": "string",
  "renderer": "video-player",
  "rendererOptions": { "width": 480, "height": 270 }
}
```

The Angular app registers components for that renderer name. Spark then uses those components automatically in the appropriate views.

A renderer registration has **three slots**, all optional (register only the slots you need):

| Slot | Used in | Purpose |
|---|---|---|
| `detailComponent` | PO detail page | Read-only display of the attribute value. When omitted, built-in rendering is used |
| `columnComponent` | Query list / sub-query / AsDetail sub-table cells | Compact cell display in data tables. When omitted, built-in rendering is used |
| `editComponent` | Create / Edit forms | Custom input control. When omitted, the default `<input>` for the attribute's `dataType` is used |

Renderer components declare only the inputs they need: Spark filters the input bag down to
what each component actually declares before handing it to `NgComponentOutlet`, so every
contract member is optional.

## Step 1: Configure the Model JSON

In your entity's model JSON file (e.g. `App_Data/Model/Car.json`), add `renderer` and optionally `rendererOptions` to the attribute:

```json
{
  "attributes": [
    {
      "name": "PromoVideoUrl",
      "dataType": "string",
      "renderer": "video-player",
      "rendererOptions": {
        "width": 480,
        "height": 270,
        "autoplay": false
      },
      "order": 8,
      "showedOn": "Query, PersistentObject"
    }
  ]
}
```

- `renderer` -- a string name that matches a registration in Angular (see Step 3)
- `rendererOptions` -- an arbitrary JSON object passed to the component as `options` input
- `dataType` -- preserved as-is; the renderer does not change validation or storage behavior

## Step 2: Create Renderer Components

### Detail Renderer (required)

Implement `SparkAttributeDetailRenderer`. This component is shown on the PO detail page.

```typescript
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { EntityAttributeDefinition } from '@mintplayer/ng-spark/models';
import { SparkAttributeDetailRenderer } from '@mintplayer/ng-spark/renderers';

@Component({
  selector: 'app-video-detail-renderer',
  standalone: true,
  imports: [/* your imports */],
  template: `
    @if (value(); as url) {
      <!-- your custom display -->
    } @else {
      <span class="text-muted">-</span>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VideoDetailRendererComponent implements SparkAttributeDetailRenderer {
  value = input<any>();                              // the attribute value
  attribute = input<EntityAttributeDefinition>();     // the attribute definition metadata
  options = input<Record<string, any>>();             // rendererOptions from the model JSON
  formData = input<Record<string, any>>({});          // all form data (for cross-field logic)
}
```

Every input is optional — declare only what you use. A detail renderer may also declare
`item = input<PersistentObject>()` to receive the full PersistentObject (ids and breadcrumbs
that the flattened `formData` drops).

### Column Renderer (required)

Implement `SparkAttributeColumnRenderer`. This component is shown in query list table cells. Keep it compact.

> **Breaking change (#327).** A column renderer receives **`column`**, not `attribute`. A query row is
> now a projection: the server sends the column metadata **once per result** instead of repeating a
> full attribute definition on every row, so there is no `EntityAttributeDefinition` to hand a cell
> any more. Detail and edit renderers are unaffected and keep `attribute` — those paths really are
> attribute-shaped. To migrate a column renderer, rename the input and change its type; the fields a
> cell actually reads (`name`, `label`, `dataType`, `isArray`, `renderer`, `rendererOptions`,
> `referenceType`, `lookupReferenceType`, `asDetailType`) are all on `SparkCellColumn`.

```typescript
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { SparkCellColumn } from '@mintplayer/ng-spark/models';
import { SparkAttributeColumnRenderer } from '@mintplayer/ng-spark/renderers';

@Component({
  selector: 'app-video-column-renderer',
  standalone: true,
  template: `
    @if (value(); as url) {
      <a [href]="url" target="_blank">{{ url }}</a>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VideoColumnRendererComponent implements SparkAttributeColumnRenderer {
  value = input<any>();
  column = input<SparkCellColumn>();
  options = input<Record<string, any>>();
}
```

A column renderer may also declare `item` to receive the row it belongs to (see
[Row context](#row-context-the-item-input) below).

`SparkCellColumn` is a small structural interface, and both `QueryColumn` (from a query result) and
`EntityAttributeDefinition` (from an AsDetail sub-table) satisfy it. That is what lets one cell
component serve the query grid and the detail page's nested tables without either side knowing about
the other's shape.

### Edit Renderer (optional)

Implement `SparkAttributeEditRenderer`. This component replaces the default `<input>` on create/edit forms.

Since Spark uses `NgComponentOutlet` to render these components, **outputs are not supported**. Instead, value changes are communicated via a **callback function** passed as the `valueChange` input.

```typescript
import { ChangeDetectionStrategy, Component, effect, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { EntityAttributeDefinition } from '@mintplayer/ng-spark/models';
import { SparkAttributeEditRenderer } from '@mintplayer/ng-spark/renderers';

@Component({
  selector: 'app-color-edit-renderer',
  standalone: true,
  imports: [FormsModule, /* your control component */],
  template: `
    <my-color-picker
      [ngModel]="currentColor()"
      (ngModelChange)="onColorChange($event)">
    </my-color-picker>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ColorEditRendererComponent implements SparkAttributeEditRenderer {
  value = input<any>();
  attribute = input<EntityAttributeDefinition>();
  options = input<Record<string, any>>();
  valueChange = input<(value: any) => void>(() => {});

  currentColor = signal<string>('#000000');

  constructor() {
    // Sync initial value from parent form
    effect(() => {
      const v = this.value();
      if (v) this.currentColor.set(v);
    });
  }

  onColorChange(newValue: string): void {
    this.currentColor.set(newValue);
    this.valueChange()?.(newValue);  // notify the parent form
  }
}
```

Key points:
- Call `this.valueChange()?.(newValue)` whenever the user changes the value
- Use an `effect()` to sync the initial value from the `value()` input into local state
- The parent form handles persistence — your component only needs to report changes
- Not declaring `valueChange` silently disables write-back (a read-only edit renderer) — it
  never throws

## Step 3: Register Renderers

In your `app.config.ts`, call `withAttributeRenderers()` with your registrations:

```typescript
import { withAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { VideoDetailRendererComponent } from './renderers/video-detail-renderer.component';
import { VideoColumnRendererComponent } from './renderers/video-column-renderer.component';
import { ColorDetailRendererComponent } from './renderers/color-detail-renderer.component';
import { ColorColumnRendererComponent } from './renderers/color-column-renderer.component';
import { ColorEditRendererComponent } from './renderers/color-edit-renderer.component';

export const appConfig: ApplicationConfig = {
  providers: [
    // ... other providers ...
    provideSpark(withAttributeRenderers([
      {
        name: 'video-player',                         // matches "renderer" in model JSON
        detailComponent: VideoDetailRendererComponent,
        columnComponent: VideoColumnRendererComponent,
        // no editComponent -- plain <input type="text"> is used on create/edit
      },
      {
        name: 'color-swatch',
        detailComponent: ColorDetailRendererComponent,
        columnComponent: ColorColumnRendererComponent,
        editComponent: ColorEditRendererComponent,     // custom color picker on create/edit
      },
    ])),
  ]
};
```

The `name` must match the `renderer` value in your model JSON exactly. `withAttributeRenderers` may be
listed more than once (an add-on's renderers beside the app's): every set is merged into one list.

### Renderers for one component: `provideAttributeRenderers`

Whatever `provideSpark` registers ends up in the app's initial bundle, together with everything the renderer imports. A
renderer that only one lazily loaded component needs can be provided by that component instead. It then applies to
every form, detail page and grid inside it, ahead of the app's renderers, and stays in that component's chunk (#753,
D26):

```typescript
import { provideAttributeRenderers } from '@mintplayer/ng-spark/renderers';

@Component({
  selector: 'app-properties-panel',
  providers: [provideAttributeRenderers([{ name: 'mercatorTrueColor', editComponent: TrueColorRendererComponent }])],
})
export class PropertiesPanelComponent {}
```

## Inputs Provided to Renderers

A renderer replaces the **value cell** only. The host keeps rendering the label, and with it the
[i] for the attribute's `description` (see [Attribute descriptions](guide-attribute-descriptions.md)),
so a renderer never has to draw help text itself. A renderer that declares `attribute` or `column`
receives the `description` on that object all the same.

Every input is **passed only when the component declares it** — declare exactly the subset
you need.

| Input | Type | Detail | Column | Edit | Description |
|---|---|---|---|---|---|
| `value` | `any` | Yes | Yes | Yes | The current attribute value (see [AsDetail values](#asdetail-values) for AsDetail attributes) |
| `attribute` | `EntityAttributeDefinition` | Yes | - | Yes | Full attribute metadata (name, dataType, label, rules, etc.). **Not passed to column renderers** -- see `column` |
| `column` | `SparkCellColumn` | - | Yes | - | The column being rendered: `name`, `label`, `dataType`, `isArray`, `renderer`, `rendererOptions`, `referenceType`, `lookupReferenceType`, `asDetailType` |
| `options` | `Record<string, any>` | Yes | Yes | Yes | The `rendererOptions` object from the model JSON |
| `formData` | `Record<string, any>` | Yes | - | - | All attribute values (detail page only, for cross-field logic); AsDetail keys carry the nested PO(s) |
| `item` | `PersistentObject \| Record<string, any>` | Yes | Yes | AsDetail cells only | The row/object this attribute belongs to (see [Row context](#row-context-the-item-input)) |
| `valueChange` | `(value: any) => void` | - | - | Yes | Callback to report value changes to the parent form. Omitting it disables write-back |
| `objectTypeId` | `string` | - | - | Yes (not AsDetail cells) | The entity type's `id`, for a renderer that talks to the server about the object (the file upload, #700) |
| `objectId` | `string \| undefined` | - | - | Yes (not AsDetail cells) | The id of the object being edited; undefined on a create page |

## AsDetail Values

For an **AsDetail** attribute the server intentionally sends no flat value — the data lives in
the nested PersistentObject(s). Renderers receive those instead:

- In **query-list**, **sub-query**, and **po-detail field** hosts, `value` is the nested
  `PersistentObject` (single) or `PersistentObject[]` (when `isArray`), i.e.
  `{ attributes: [{ name, value }, ...] }`.
- In **AsDetail sub-table cells** and **po-form** hosts, values are already flattened to plain
  dicts, so `value` is the flat cell/attribute value as before.

A renderer serving both kinds of host normalizes the shape, e.g.:

```typescript
import { PersistentObject } from '@mintplayer/ng-spark/models';

/** name→value dict from either a nested PO or an already-flat record. */
function toDict(v: PersistentObject | Record<string, any> | null | undefined): Record<string, any> {
  if (!v) return {};
  return Array.isArray((v as PersistentObject).attributes)
    ? Object.fromEntries((v as PersistentObject).attributes.map(a => [a.name, a.value]))
    : (v as Record<string, any>);
}
```

Note: when a query projection lacks the AsDetail property, the renderer sees a *scaffolded*
child (a structured PO with null values / empty arrays), never `undefined` — include the
property in the index/projection to get real data (see the index requirement below).

## Row Context: the `item` Input

A renderer that needs **other fields of the same row** (a name cell with an inline badge, a
`runId.attempt` composite, a sha that links using the repo's full name) declares `item`:

```typescript
export class RepoNameColumnRendererComponent implements SparkAttributeColumnRenderer {
  value = input<any>();
  item = input<SparkRow>();

  // One call, whatever shape the row is in. valueFor returns the CELL
  // ({ key, value, objectId, breadcrumb }) rather than the bare value, because a reference cell is
  // worth as much for its objectId as for its text.
  isPrivate = computed(() => valueFor(this.item(), 'IsPrivate')?.value === true);
}
```

`item` has **three shapes**, depending on the host — and `valueFor` reads all three, so a renderer
does not have to know which one it got:

| Host | `item` is |
|---|---|
| query-list / sub-query grid | a `QueryResultItem` — `{ id, breadcrumb, values }` |
| po-detail field | the full `PersistentObject` being displayed |
| AsDetail sub-table cell (detail and form) | a flat row record |

They are genuinely different objects rather than variations of one, which matters because a renderer
reused across a grid and an AsDetail table sees two of them. `valueFor` normalises all three onto the
same cell, deriving what each shape expresses differently — a `PersistentObject` reference has no
`objectId` field, for instance, because its *value* is the target's id.

Type `item` as `SparkRow` and use `valueFor`. Indexing into `values`, `attributes` or the record by
hand works for exactly one host and fails silently on the others.

**A grid row carries only the columns the grid draws** (#264: `isVisible` is gone, and with it the
old `"showedOn": "Query", "isVisible": false` trick of shipping a value without a column). A sibling a
renderer reads must therefore be a column itself — give it its own narrow renderer, as CodeCoverage
does with `Repository.IsPrivate` (a 🔒 column) — or be folded server-side into the value the renderer
already reads (CodeCoverage's `MyAccountRow` folds the account type into its avatar cell). A value
marked `"showedOn": "PersistentObject"` (or `"None"`) is not on the query wire at all and `valueFor` returns `undefined`
— that is the failure to check first when a renderer's sibling read comes back empty.

⚠️ **An option that names a sibling attribute only works if that attribute is on the query surface.**
A configurable renderer — one whose `rendererOptions` carry the *name* of another attribute —
splits the declaration in two: the renderer is written once, and the attribute it needs is chosen
per call site in the model JSON.

```jsonc
{ "renderer": "short-sha", "rendererOptions": { "titleAttribute": "Message" } }
```

Whoever writes that must also mark `Message` as `"showedOn": "Query"`. Forget it and the value is
simply absent — the renderer is fine, the model is fine, the tooltip just never appears.

The framework cannot check this: it has no way to know which option keys name attributes rather than
holding ordinary configuration. So it is on the author, and it is worth a second look precisely on
configurable renderers, where the two declarations are furthest apart.

## Using `rendererOptions`

Options are passed from the model JSON as-is. Access them in your component:

```typescript
template: `
  <video-player
    [width]="options()?.['width'] ?? 480"
    [height]="options()?.['height'] ?? 270">
  </video-player>
`
```

This lets the same renderer component behave differently for different attributes (e.g. different video sizes, different color picker sizes).

## RavenDB Index Requirement

When a rendered attribute appears in a **query list**, the attribute value must be included in the RavenDB index. If the index doesn't project the field, the query returns `null` and the renderer has nothing to display.

Add the property to both the index map and the projection class:

```csharp
public class Cars_Overview : AbstractIndexCreationTask<Car>
{
    public Cars_Overview()
    {
        Map = cars => from car in cars
                      select new VCar
                      {
                          // ...
                          PromoVideoUrl = car.PromoVideoUrl,  // include in index
                      };
        StoreAllFields(FieldStorage.Yes);
    }
}

[FromIndex(typeof(Cars_Overview))]
public class VCar
{
    // ...
    public string? PromoVideoUrl { get; set; }  // include in projection
}
```

## System.Drawing.Color Support

C# properties of type `System.Drawing.Color` are automatically detected as `dataType: "color"`. Values are serialized as `"#rrggbb"` hex strings in both RavenDB and the HTTP API. No manual `dataType` configuration is needed in the model JSON.

```csharp
public class Car
{
    public Color? Color { get; set; }
    public Color? InteriorColor { get; set; }
}
```

After synchronization, the model JSON will contain `"dataType": "color"` for these attributes. You can then add a `"renderer": "color-swatch"` to customize how they're displayed.

## Rendering Priority

Spark checks for a custom renderer before applying built-in rendering:

Every host (detail page, grid cell, AsDetail cells, edit form, dashboard tile, filter labels) finds the
renderer through one exported function, `resolveAttributeRenderer(registry, attr, slot)` from
`@mintplayer/ng-spark/renderers`: the registration **named** by `attr.renderer` that provides the slot,
else the first registration for the attribute's **`dataType`** that provides it, else none.

**Detail page / Query list:**
1. Custom renderer (`attr.renderer` by name, then a registration for the `dataType`)
2. Built-in rendering (boolean toggle, color swatch, Reference link, etc.)
3. Plain text

**Create / Edit form:**
1. Custom edit renderer (`attr.renderer` by name, then a registration for the `dataType`, with an `editComponent`)
2. Built-in input (boolean toggle, Reference selector, etc.)
3. Default `<input>` based on `dataType`. A stored-file attribute (`storesFile`) never falls back to it: without
   `withFileAttributes()` the form shows "File attributes are not enabled in this app." instead.

## A default renderer per data type (`dataType`)

A registration with `dataType` becomes the renderer of **every** attribute of that data type that does not name one
itself. An attribute's own `renderer` still wins, and a registration listed earlier wins: an app's
`withAttributeRenderers` comes before ng-spark's shipped sets (`SparkFeatureOrder.builtInRegistrations`), so an app can
replace a shipped data-type renderer.

```ts
withAttributeRenderers([
  { name: 'my-image', dataType: 'Image', editComponent: MyImageUploadComponent },
])
```

`withFileAttributes()` (`@mintplayer/ng-spark/files`) registers the file renderers this way for `BinaryFile` and `Image`;
see [File attributes](guide-file-attributes.md).

## AsDetail row renderers (`rowComponent`)

A registration can also carry a `rowComponent` (contract `SparkAttributeRowRenderer`): the attributes
of an AsDetail row type that name that renderer are then **not** drawn as columns, and the component
is drawn once per row, under the row's first cell, on the detail page and in both edit-form tables.
Its inputs (all optional, filtered to what it declares): `row` (the flat row record), `attributes`
(the row-type attributes carrying the renderer), `options` (the first one's `rendererOptions`) and
`ownerId` (the id of the object that owns the list). Contributions' `contributionAttribution`
("by Alice · 3 days ago · History (4)") is one; see `@mintplayer/ng-spark/contributions`.

```ts
withAttributeRenderers([
  { name: 'row-summary', rowComponent: RowSummaryComponent },
])
```

## Core renderers (no registration)

ng-spark ships these in `SPARK_ATTRIBUTE_RENDERERS` itself (`sparkCoreRenderers`), so every app has
them. An app's own registration of the same name wins.

- **`paragraph`** — a read-only string shown as body text on the detail page, **full width and
  without a label**: an explanatory text block, typically filled from a translation by the actions
  class (the passkeys page's description is one). Pair it with `"showedOn": "PersistentObject"`, so
  it never becomes a grid column. The value is **escaped**: markup shows as text, a blank line starts
  a new paragraph and a single newline is a line break. `"rendererOptions": { "sanitize": false }`
  renders it as HTML instead, through Angular's `[innerHTML]`, whose sanitizer still strips scripts,
  event handlers and `javascript:` URLs; nothing on this path bypasses the sanitizer.

  ```json
  { "name": "Description", "dataType": "string", "isReadOnly": true,
    "showedOn": "PersistentObject", "renderer": "paragraph" }
  ```

A registration of your own can draw across the whole row too: `fullWidth: true`.

## Built-in renderers you register

- `@mintplayer/ng-spark/contributions` → `sparkContributionRenderers`: `contributionAttribution` (row
  renderer) and `lineDiff`, a **generic** detail renderer that diffs an attribute's text line by line
  (LCS, no dependency) against a text of another object. Its `rendererOptions`: `compareType`; the id
  as `compareIdAttribute` or `compareIdPattern` + `compareIdReplacement` (a regex over this object's
  id); `compareAttribute`; for an AsDetail list `compareRowKeyPattern` + `compareRowKeyReplacement`
  and `compareRowAttribute` (for a single AsDetail object, `compareRowAttribute` alone).
- `@mintplayer/ng-spark/moderation` → `sparkModerationRenderers` (`spark-vote`).
- `@mintplayer/ng-spark/files` → `withFileAttributes()`: `spark-file` (`BinaryFile`) and `spark-image` (`Image`), each
  an upload edit renderer, a detail renderer and a grid cell, registered by data type (#700).
- `@mintplayer/ng-spark/files` → `sparkLocalFileRenderers`: `spark-local-files`, an edit renderer for files that **stay
  in the browser**, for a type that lives there too (`"runsOn": "client"`, [guide-client-objects.md](guide-client-objects.md)).
  It draws `<bs-file-upload>`: files chosen or dropped, folders too, each with its path in the folder. Its value is
  `{ file, path }[]`, or `null` for none, and the form keeps it as it is, so the client actions get the `File`s
  (`localFilesOf(value)`). Nothing is uploaded: `spark-file` is the one that sends files to the server.
  Its `rendererOptions`:
  - `folders`: offers the choice of a folder, and reads a dropped one.
  - `accept`: the file chooser's filter, as on `<input type="file">`.
  - `listed`: the extensions a folder's files are listed with (`["job", "rwcx"]`). Every file is still in the value;
    those not listed are counted. A file given on its own is always listed.

  It is named, never a data type's default, so register it where the form is:
  `providers: [provideAttributeRenderers(sparkLocalFileRenderers)]`. Mercator's *New project from a survey…* and *Open a
  point cloud…* use it (`docs/mercator_field_scans_PRD.md` D40).

## Query page URL scope

`query/:queryId` reads `?parentId=…&parentType=…` (both or neither) and every other query-string
parameter as a column filter (`?Language=en&Script=Latn`; repeat a name for several values). The grid
applies only filters that name an attribute of the query's entity type (values coerced to its type)
and ignores the rest; `deleted`, `queryId` and `parentDeleted` are never filters. The active ones show
as removable chips above the grid (`SparkQueryGridComponent.presetFilters` / `appliedPresetFilters`).

## Complete Example

See the Fleet demo app for working examples:
- `Demo/Fleet/Fleet/ClientApp/src/app/renderers/` -- all renderer components
- `Demo/Fleet/Fleet/ClientApp/src/app/app.config.ts` -- registration
- `Demo/Fleet/Fleet/App_Data/Model/Car.json` -- model JSON with `renderer` fields

## Detail panels and action slots (#460)

Renderers draw one attribute. To add a whole panel or a button to the pages `sparkRoutes()` routes to
(which are created by the router and take no templates), register a component through the
multi-provider tokens in `@mintplayer/ng-spark/panels`:

| Token | Where | The component's input |
|---|---|---|
| `SPARK_DETAIL_PANELS` (`withDetailPanels`) | below the attributes of `po/:type/:id` | `context = input.required<SparkDetailContext>()` |
| `SPARK_DETAIL_ACTIONS` (`withDetailActions`) | the detail page's action bar | `context = input.required<SparkDetailContext>()` |
| `SPARK_QUERY_LIST_ACTIONS` (`withQueryListActions`) | the query page's action bar | `context = input.required<SparkQueryListContext>()` |
| `SPARK_QUERY_ROW_ACTIONS` (`withQueryRowActions`) | every Spark grid's per-row `⋮` menu (query page and sub-query card) | not a component: a `SparkQueryRowAction` (`id`, `labelKey`, `isOffered(scope)`, `run(context)`; `run` executes in the grid's injection context, a rejection shows in the grid's alert) |
| `SPARK_QUERY_VIEWS` (`withQueryViews`) | instead of the selection bar and datatable of every Spark grid whose query it matches (`matches(query, entityType, host)`, `host` being `'page'` or `'card'`) | `context = input.required<SparkQueryViewContext>()` |

`SparkDetailContext` carries the route's `type` and `id`, the loaded `item`, its `entityType`, the
type-level `permissions` (`null` while loading), the `deleted` mode the row was loaded with, and
`reload()`. `SparkQueryListContext` carries the `query`, `entityType`, `permissions`, the current
`deleted` mode, `setDeleted(mode)` (written to the route as `?deleted=`) and `reload()`. A new context
object is passed whenever the page changes, so read it as a value. Each component checks its own
rights and renders nothing when it does not apply. Registering the same `id` again replaces an entry
in its original slot. `order` (panels) and `priority` (actions, default 60) sort them.

A query view draws a list its own way: Mercator's file manager over its drawings (#819). The first view
that matches wins. The grid keeps its spinner, its alert, the page notifications and every action.
`SparkQueryViewContext` gives the view:

- the `query`, `entityType`, `permissions`, `parent` and `deleted` mode;
- `offersCreate`, whether the toolbar offers New: the right, unless the last result withheld `New` (a quota, say). A
  view that makes rows its own way, as Mercator's upload does, follows it;
- `selectionMode`, and the `selection` with `setSelection(rows)`: the toolbar's selection rules, Edit,
  Delete and the custom actions act on it;
- `fetch`, Spark's own page fetch, which also records the result count, the withheld actions and the
  notifications;
- `reloadToken`, to fetch again when it moves: an action's `refreshOnCompleted`, a new search or filter;
- `columns` and `cellValue(row, column)`: the result's columns, and what the grid would draw in a cell (a
  lookup's label, a reference's breadcrumb, a `Date`);
- `showError(message)`, which shows a failure in the grid's alert;
- `rowLink(row)` and `openRow(row)`.

Two flags change the query page around it:

- `ownsSearch` hides Spark's search box.
- `ownsParentScope` keeps the URL's `?parentId=&parentType=` as the view's own state, an open folder.
  It is not shown under "Filtered by", and Clear keeps it. New creates inside it, which the server
  accepts only when the query is one of the parent type's sub-queries. A new parent keeps the grid and
  the view: only `context.parent` and `context.fetch` change.

A view does not follow a live query: the live pushes refresh the datatable it replaces.

`withQueryViews` sits in the app's configuration, so a view's component and everything it imports land in the first
bundle of every page. For a heavy view, register a small host whose template defers it:
`@defer (on immediate) { <app-my-view [context]="context()" /> }`. Mercator's file manager went from every page's first
bundle (134 kB) into a chunk of its own that only My drawings loads (`library-view-host.component.ts`).

`withHistory()` (`@mintplayer/ng-spark/history`) and `withSoftDelete()`
(`@mintplayer/ng-spark/soft-delete`) are built this way; see the History and SoftDelete package
READMEs.
