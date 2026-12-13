# Attribute Grouping with Tabs and Groups

Spark supports a two-level attribute grouping hierarchy: **Tabs > Groups**. Tabs appear as horizontal tab navigation across the top of the detail and edit views. Each tab contains one or more groups, and each group contains related attributes rendered inside a card with an optional header. This keeps complex entity types with many attributes organized and navigable.

## Overview

The grouping hierarchy is:

```
EntityTypeDefinition
  +-- tabs[]          (top-level navigation)
  +-- groups[]        (cards within a tab)
  +-- attributes[]    (each attribute references a group via group ID)
```

- **Tabs** define the horizontal tab pages. Each tab has an `id`, `name`, `label`, and `order`.
- **Groups** define visual card sections within a tab. Each group references its parent tab via the `tab` field and has its own `id`, `name`, `label`, and `order`.
- **Attributes** reference a group via the `group` field (a GUID pointing to a group's `id`).

Attributes that don't reference any group, and groups that don't reference any tab, are placed on a default "General" tab automatically.

## Step 1: Define Tabs in the Model JSON

Add a `tabs` array to your entity's model JSON file. Each tab needs a unique `id` (GUID), a `name`, an optional `label` (translated string), and an `order` for sorting.

From `apps/HR/HR/App_Data/Model/Person.json`:

```json
{
  "tabs": [
    {
      "id": "a1b2c3d4-0001-0001-0001-000000000001",
      "name": "General",
      "order": 1
    },
    {
      "id": "a1b2c3d4-0001-0001-0001-000000000002",
      "name": "Employment",
      "order": 2
    }
  ]
}
```

A tab's label is the key `model.{Entity}.tabs.{Name}.label` in `translations.json`, and a group's is
`model.{Entity}.groups.{Name}.label` (#467): `model.Person.tabs.General.label` here. Without a
translation, the humanized name is shown. See [Translated strings](guide-translated-strings.md#keys-by-convention).

## Step 2: Define Groups in the Model JSON

Add a `groups` array. Each group references its parent tab by the tab's `id` via the `tab` field. Groups without a `tab` value are placed on the default tab.

```json
{
  "groups": [
    {
      "id": "b1b2c3d4-0002-0002-0002-000000000001",
      "name": "Personal",
      "tab": "a1b2c3d4-0001-0001-0001-000000000001",
      "order": 1
    },
    {
      "id": "b1b2c3d4-0002-0002-0002-000000000002",
      "name": "Contact",
      "tab": "a1b2c3d4-0001-0001-0001-000000000001",
      "order": 2
    },
    {
      "id": "b1b2c3d4-0002-0002-0002-000000000003",
      "name": "Career",
      "tab": "a1b2c3d4-0001-0001-0001-000000000002",
      "order": 1
    }
  ]
}
```

In this example, the "General" tab contains two groups (Personal Information, Contact), and the "Employment" tab contains one group (Career).

## Step 3: Assign Attributes to Groups

On each attribute, set the `group` field to the GUID of the group it belongs to:

```json
{
  "attributes": [
    {
      "id": "bf869c13-0807-4fe1-b82a-777ba92ce9ff",
      "name": "FirstName",
      "group": "b1b2c3d4-0002-0002-0002-000000000001",
      "dataType": "string",
      "isRequired": true,
      "order": 1,
      "showedOn": "PersistentObject"
    },
    {
      "id": "1211e36c-664f-45ec-9fb3-17dfda75e21a",
      "name": "Email",
      "group": "b1b2c3d4-0002-0002-0002-000000000002",
      "dataType": "string",
      "order": 3,
      "showedOn": "Query, PersistentObject"
    },
    {
      "id": "6364e69b-615c-4f2d-8a9b-76aaccc97254",
      "name": "Company",
      "group": "b1b2c3d4-0002-0002-0002-000000000003",
      "dataType": "Reference",
      "referenceType": "HR.Entities.Company",
      "query": "GetCompanies",
      "order": 5,
      "showedOn": "PersistentObject"
    }
  ]
}
```

Attributes without a `group` value (or with a `group` that doesn't match any defined group ID) are treated as ungrouped and placed on the default tab.

## Reordering attributes

`order` is seeded from the property's position in the C# class when synchronize first creates the
attribute, and after that **the JSON owns it** — edit the model file to reorder, not the class.
Moving a property in C# changes nothing for an attribute that already exists.

> ⚠️ **Never write `order: 0`.** Synchronize preserves a hand-set order only while it is positive:
> `existingAttr.Order = existingAttr.Order > 0 ? existingAttr.Order : order`. A `0` reads as
> "unset", so the next `--spark-synchronize-model` silently replaces it with the declaration-order
> value and the attribute jumps back. To put an attribute first, give it `1` and shift the ones
> above it down — the array is written sorted by *name*, so position in the file means nothing and
> only these numbers do.

**One `order` serves every surface.** `QueryResultProjector` gives it to a query result's columns
and `EntityMapper` to a persistent object's attributes, both straight from the same attribute
definition — so raising an attribute moves it in *every* query on that type and on the detail and
edit pages at once. There is no per-query column order in the model; a single grid needing a
different order is a client-side concern.

`order` is presentational: changing it never moves the model hash, so it cannot refuse startup.

## C# Data Model

The grouping structures are defined in `MintPlayer.Spark.Abstractions`:

```csharp
public sealed class AttributeTab
{
    public required Guid Id { get; set; }
    public required string Name { get; set; }
    public TranslatedString? Label { get; set; }
    public int Order { get; set; }
    /// <summary>Number of columns for the grid layout within this tab.</summary>
    public int? ColumnCount { get; set; }
}

public sealed class AttributeGroup
{
    public required Guid Id { get; set; }
    public required string Name { get; set; }
    public TranslatedString? Label { get; set; }
    /// <summary>References an AttributeTab.Id. Null = default tab.</summary>
    public Guid? Tab { get; set; }
    public int Order { get; set; }
}
```

On `EntityTypeDefinition`:

```csharp
public AttributeTab[] Tabs { get; set; } = [];
public AttributeGroup[] Groups { get; set; } = [];
```

On `EntityAttributeDefinition`:

```csharp
/// <summary>References an AttributeGroup.Id. Null = ungrouped.</summary>
public Guid? Group { get; set; }

/// <summary>Number of grid columns this attribute spans. 3 or more takes the whole row.</summary>
public int? ColumnSpan { get; set; }
```

## Angular Data Model

The TypeScript interfaces mirror the C# model:

```typescript
export interface AttributeTab {
  id: string;
  name: string;
  label?: TranslatedString;
  order: number;
  columnCount?: number;
  anchor?: string;    // the section id, served by the server (see "Section ids")
}

export interface AttributeGroup {
  id: string;
  name: string;
  label?: TranslatedString;
  tab?: string;       // references AttributeTab.id
  order: number;
  anchor?: string;    // the section id, served by the server (see "Section ids")
}

export interface EntityType {
  // ...
  tabs?: AttributeTab[];
  groups?: AttributeGroup[];
  attributes: EntityAttributeDefinition[];
}

export interface EntityAttributeDefinition {
  // ...
  group?: string;      // references AttributeGroup.id
  columnSpan?: number;
}
```

### A list across the whole row

An object page shows a label beside its value. A list with many columns then has too little room, and the user has to scroll it
sideways to reach its last columns and, on a form, its row buttons. With a `columnSpan` of 3 or more, the attribute takes the whole row and its label
stands above it. This is the same value that makes a dashboard's part take the row ([dashboards](guide-dashboards.md)).

```json
{ "name": "Features", "dataType": "AsDetail", "isArray": true, "columnSpan": 3 }
```

## How the UI Renders Grouping

The `spark-po-detail` and `spark-po-form` components both use `bs-tab-control` from `@mintplayer/ng-bootstrap` to render tabs:

```html
<bs-tab-control>
  @for (tab of resolvedTabs(); track tab.id) {
    <bs-tab-page [tabId]="tab.id">
      <ng-template bsTabPageHeader>{{ tab.label | resolveTranslation:tab.name }}</ng-template>
      <div [attr.id]="sectionIds ? (tab.anchor ?? null) : null" [attr.data-spark-tab]="tab.id" class="spark-section">
        <!-- tab content with groups -->
      </div>
    </bs-tab-page>
  }
</bs-tab-control>
```

Within each tab, groups are rendered as `bs-card` components with optional headers:

```html
@for (group of groupsForTab(tab); track group.id) {
  @if (attrsForGroup(group); as groupAttrs) {
    @if (groupAttrs.length > 0) {
      <bs-card class="m-3 spark-section" [attr.id]="sectionIds ? (group.anchor ?? null) : null">
        @if (group.label) {
          <bs-card-header>{{ group.label | resolveTranslation:group.name }}</bs-card-header>
        }
        <div class="p-3">
          @for (attr of groupAttrs; track attr.id) {
            <!-- render attribute -->
          }
        </div>
      </bs-card>
    }
  }
}
```

### Tab Resolution Logic

The components use a `resolvedTabs` computed signal that handles three scenarios:

1. **Entity has defined tabs**: Those tabs are used, sorted by `order`.
2. **Entity has ungrouped attributes or untabbed groups**: A default "General" tab (with `id: '__default__'`) is prepended before any defined tabs.
3. **Entity has no tabs at all**: Only the default tab is shown (backward compatible flat rendering).

```typescript
private static readonly DEFAULT_TAB: AttributeTab = {
  id: '__default__', name: 'Algemeen',
  label: { nl: 'Algemeen', en: 'General' }, order: 0
};

resolvedTabs = computed((): AttributeTab[] => {
  const et = this.entityType();
  const definedTabs = et?.tabs?.length
    ? [...et.tabs].sort((a, b) => a.order - b.order) : [];
  const hasUngroupedAttrs = this.ungroupedAttributes().length > 0;
  const hasUntabbedGroups = (et?.groups || []).some(g => !g.tab);

  if (hasUngroupedAttrs || hasUntabbedGroups || definedTabs.length === 0) {
    return [SparkPoFormComponent.DEFAULT_TAB, ...definedTabs];
  }
  return definedTabs;
});
```

### Group-to-Tab Mapping

Groups are filtered by their `tab` reference. Groups without a `tab` are placed on the default tab:

```typescript
groupsForTab(tab: AttributeTab): AttributeGroup[] {
  const groups = this.entityType()?.groups || [];
  if (tab.id === '__default__') {
    return groups.filter(g => !g.tab).sort((a, b) => a.order - b.order);
  }
  return groups.filter(g => g.tab === tab.id).sort((a, b) => a.order - b.order);
}
```

### Attribute-to-Group Mapping

Attributes are filtered by their `group` reference:

```typescript
attrsForGroup(group: AttributeGroup): EntityAttributeDefinition[] {
  return this.editableAttributes().filter(a => a.group === group.id);
}
```

## Section ids and `#fragment` links

Every group card, tab and sub-query card of an object page carries a DOM id, so a link can name a section:
`/po/person/people-1#career` opens the page on the Career card (#721,
[section_fragment_links_PRD.md](section_fragment_links_PRD.md)). The ids come from the model, so they stay the same across
languages and builds:

| Section | Its id | Example |
|---|---|---|
| A group card | the group's `name` in kebab case | `Career` → `career`, `PrSizeLabels` → `pr-size-labels` |
| A tab | the tab's `name` in kebab case | `Employment` → `employment` |
| A sub-query card | its query's alias (declared, else derived from the query's name) | `Company_People` → `company-people` |

- **The server computes the id** and sends it as `anchor` on each group and tab of the entity type (HTTP responses only;
  the model files never hold it). A sub-query entry that names its query by id is served by alias. The client renders
  what it receives.
- **Kebab case is acronym-aware:** `URLPath` → `url-path`, `Step2Details` → `step2-details`.
- **No id for** the default "General" tab (`__default__`) or the ungrouped attributes' card, which have no name of their
  own; nor anywhere on a page inside a modal or nested inside another form, where the ids would clash with the page
  behind it.

**The name must give a valid id.** It has to match `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` after the conversion, must not start
with `spark-` (the shell's ids) or `bs-` (the tab control's), must be at most 64 characters (the bound the sign-in hop
applies to a fragment it keeps), and no two sections of one type may give the same id. The
name is not stripped into shape: it is an identifier that translation keys use too, so a bad one is a model problem.
`--spark-verify-model`, the app's startup and `--spark-synchronize-model` all refuse it, naming each offender.

**Opening a section.** A link to a section on another tab opens that tab: the page listens for the bubbling `spark-reveal`
event (`SPARK_REVEAL_EVENT` in `@mintplayer/ng-spark/models`) and activates the tab that holds its target. Scrolling to the
section is the app's choice: see [Object URLs](guide-object-urls.md#section-links-fragment).

## Backward Compatibility

Entities that don't define any `tabs` or `groups` continue to work exactly as before. All attributes are rendered as a flat list on a single default "General" tab within a single card. No changes to existing model JSON files are required.

The backward-compatible behavior activates when:
- `tabs` is empty or absent
- `groups` is empty or absent
- No attributes have a `group` value

## Complete Example

See the HR demo app for a working example:
- `apps/HR/HR/App_Data/Model/Person.json` -- model JSON with tabs, groups, and group-assigned attributes
- `libs/node_packages/ng-spark/po-form/src/spark-po-form.component.html` -- form template with tab/group rendering
- `libs/node_packages/ng-spark/po-detail/src/spark-po-presenter.component.html` -- detail template with tab/group rendering
- `libs/node_packages/ng-spark/models/src/entity-type.ts` -- TypeScript interfaces for `AttributeTab`, `AttributeGroup`
- `libs/spark/MintPlayer.Spark.Abstractions/EntityTypeDefinition.cs` -- C# classes for `AttributeTab`, `AttributeGroup`
- `libs/spark/MintPlayer.Spark/Services/SparkSectionIds.cs` -- the section ids, their kebab case and their validation
