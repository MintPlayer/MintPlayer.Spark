# Client objects: persistent objects that live in the browser

Some forms edit things that never reach the database as a document: the properties of the shapes picked in a drawing, the
input of a calculator, a filter panel. Spark renders them with the same form as any persistent object, `spark-po-form`,
from `@mintplayer/ng-spark/client-objects`. The browser builds the object, reshapes it, and saves it. The server still
describes the type (its labels, groups, rules, lookups) and still decides who may do what, through `security.json`.

The design and its decisions are in [spark_client_objects_PRD.md](spark_client_objects_PRD.md) (#753). Mercator's
properties sidebar is the first user.

## The parts

| Part | Where | What it does |
|---|---|---|
| A **JSON-only virtual type** | `App_Data/Model/{Type}.json`, no C# class | Declares the attributes, groups, renderers, lookups and references, as any model file does. |
| Its **rights** | `App_Data/security.json` | `Query`, `Read`, `Edit` and `New` on the type, granted as for any type. |
| **Client actions** | `SparkClientActions`, in the app | The browser's counterpart of a server `{Name}Actions` class: `onLoad`, `onRefresh`, `onSave`, `onNew`, `customActions`. |
| The **form** | `<spark-client-object-form type="…">` | Fetches the type and the rights once, runs the client actions, renders `spark-po-form`. |

## Step 1: declare the type

Write the model file by hand, like a JSON-only virtual type on the server, and give it no C# class. Run
`--spark-synchronize-model` afterwards: it stamps `modelHashes.json` and keeps the translations' keys in step.

Declare `"runsOn": "client"` on it. `--spark-verify-model` refuses a `triggersRefresh` that nothing implements, and it
can't read the browser's `onRefresh`, so this line tells it where the refresh is. A type with a `clrType` can't declare it.

```json
{
  "$schema": "../../../../../schemas/model.schema.json",
  "persistentObject": {
    "id": "016c3268-50ca-41bf-ba29-829770f2780d",
    "name": "MercatorLayer",
    "runsOn": "client",
    "breadcrumb": "{Name}",
    "attributes": [
      { "id": "7f5c2e57-1f37-4b41-9aca-63647582c3a7", "name": "Name", "dataType": "string", "isRequired": true, "order": 1, "showedOn": "PersistentObject" }
    ]
  },
  "queries": []
}
```

- **Fixed lists** (modes, weights) are server lookups, `TransientLookupReference`s, translated like any other. The form
  fetches each one once.
- **Lists that depend on what the browser holds** (the drawing's layers, say) are a `Reference` or a lookup whose
  candidates the client action supplies as `options` (Step 3). The form then never asks the server for them.
- **Files that stay in the browser** (a folder the user gives, say) are an attribute drawn by the renderer
  `spark-local-files` ([guide-custom-attribute-renderers.md](guide-custom-attribute-renderers.md#built-in-renderers-you-register)):
  its value is `{ file, path }[]`, kept as it is, so `onRefresh` and `onSave` get the `File`s. Give it
  `"triggersRefresh": "ValueChanged"` to look into the files when they change.
- **A type with a C# class is refused.** A stored type's lifecycle stays on the server, where its rules and its
  authorization are enforced.

## Step 2: grant it

Grant the type in `security.json` as any other, and run `--spark-synchronize-model` and `--spark-verify-security`.

| Right | What the browser does with it |
|---|---|
| `Query/{Type}` | Fetches the type's description (`/spark/types/{type}`). Without it the form shows nothing. |
| `Read/{Type}` | Loads the object (`onLoad`). Without it the form renders nothing. |
| `Edit/{Type}` | Refreshes and saves it (`onRefresh`, `onSave`). Without it the form is read-only. |
| `New/{Type}` | Adds one from a Reference's Add new (`onNew`, then `onSave` with `isNew`). |
| `{Action}/{Type}` | Runs a client custom action (Step 5). |

These rights decide what the browser offers, in the vocabulary every other type uses. They are not a security boundary,
and they need not be: nothing a client action does reaches stored data. Anything that must be protected belongs on a
stored type, whose actions run on the server.

## Step 3: write the client actions

```ts
import { attributeOf, scaffoldPersistentObject, type SparkClientActions } from '@mintplayer/ng-spark/models';

interface CalculatorContext { input: { amount: number; vatRate: string }; apply(amount: number, vatRate: string): void }

export const calculatorActions: SparkClientActions<CalculatorContext> = {
  // Builds the object from the context: every attribute as the model declares it, with these values.
  onLoad: ({ entityType, context }) => scaffoldPersistentObject(entityType, { Amount: context.input.amount, VatRate: context.input.vatRate }),

  // Reshapes it when an attribute with triggersRefresh changes. It never writes.
  onRefresh: ({ entityType, object }) => {
    const answer = scaffoldPersistentObject(entityType);
    for (const sent of object.attributes) attributeOf(answer, sent.name).value = sent.value;
    attributeOf(answer, 'Reason').showedOn = attributeOf(answer, 'VatRate').value === '0' ? 'PersistentObject' : 'None';
    return answer;
  },

  // Writes the changed attributes. A refusal is shown under the field, as a server's validation error is.
  onSave: ({ object, changed, context }) => {
    const amount = Number(attributeOf(object, 'Amount').value);
    if (amount < 0) return { validationErrors: [{ attributeName: 'Amount', errorMessage: { en: 'Not below zero' }, ruleType: 'client' }] };
    context.apply(amount, String(attributeOf(object, 'VatRate').value));
    return undefined; // the host hands the form a new context, which loads the object again
  },
};
```

- **`onLoad`** starts from `scaffoldPersistentObject(entityType, values)` and changes what it decides per object:
  `showedOn`, `isReadOnly`, `isRequired`, `options` (a lookup's or a reference's candidates, `{ key, label? }`, the
  label translated per language) and `differsInBulkEditMode`.
- **`onRefresh` gets what the server's refresh gets**: the attributes' names, values and `isValueChanged`, nothing else.
  It answers the whole object, shaped again, as the server does. The form keeps what the user typed meanwhile.
- **`onSave`** gets the whole object and `changed`, the attributes the user changed. It answers the object as it is now,
  a refusal (`{ validationErrors }`), or nothing when the host hands the form a new context itself.
- **`onNew`** builds a blank object for Add new, with the `searchTerm` the user typed in the picker and the `parent` it
  is added from.

## Step 4: show the form

```html
<spark-client-object-form type="CalculatorInput" [context]="context()" [actions]="actions" />
```

| Input | Default | Meaning |
|---|---|---|
| `type` | required | The type's name, alias or id. |
| `context` | `undefined` | What the client actions load from. A new value loads the object again. |
| `actions` | `{}` | Client actions by type name, ahead of `withClientActions`. A component that owns the state hands its own. |
| `saveOn` | `'commit'` | `'commit'` saves each field as it is committed; `'manual'` saves when the host calls `save()` (a dialog's OK). |
| `layout` | `'compact'` | `'compact'`: no cards or tab strip, groups as headed sections, for a side panel. `'default'`: the edit page's layout. |

The output `saved` gives the object a save answered. The signal `dirty` says whether a field differs from what was
loaded or last saved, which is what `save()` would hand `onSave`; a dialog binds its OK to it. A refused save leaves it
dirty.

**A dialog with several forms** (one per tab, say) saves them all on OK, and each `onSave` adds its changes to a list the
dialog holds, which the dialog writes once every form saved. A form counts a field as saved as soon as `onSave` is
called, so a refusal from one form must not drop what the others gave: keep the list until OK succeeds or Cancel.

**What commits a field** (in `'commit'` mode, each is one save): the change event or Enter of a text or number field
(never the Enter that ends an input method's composition), a pick in a dropdown or a picker, a checkbox, and a
renderer's `valueChange`. A field equal to its value as loaded is not saved. A refused save puts the loaded value back
and shows the refusal under the field.

Actions can also be registered for the whole app, for types whose actions need no host:

```ts
provideSpark(withClientActions({ CalculatorInput: () => calculatorActions }))
```

### Many objects at once (bulk edit)

A form over several objects shows one value where they agree and **Varies** where they differ, as Vidyano's bulk edit
does. Set `differsInBulkEditMode` on each differing attribute (with a `null` value) and `isBulkEdit` on the object. The
field then shows "Varies" (an indeterminate checkbox for a boolean), hides its required star, and is not checked
against its rules until the user changes it. Only a changed field is saved, so the others keep each object's own value.

### Renderers

A virtual type's attributes take renderers like any other (`renderer` in the model file,
[guide](guide-custom-attribute-renderers.md)). A renderer only one lazily loaded component needs is better provided by
that component than in `provideSpark`, so that it and its imports stay in that component's chunk:

```ts
@Component({ providers: [provideAttributeRenderers([{ name: 'mercatorColorIndex', editComponent: ColorIndexRendererComponent }])] })
```

## Step 5: client custom actions

A custom action can run in the browser. Declare it in `actions.json` with `"runsOn": "client"` (the default is
`"server"`), give it its texts in `translations.json`, and grant it like any custom action
([guide](guide-custom-actions.md)):

```json
{ "CopyStyle": { "icon": "Copy", "showedOn": "detail", "runsOn": "client" } }
```

- **No C# class.** `/spark/actions/list` lists a client action without one, and only on a type without a C# class. It
  answers `"runsOn": "client"`.
- **The server never runs it.** `/spark/actions/execute` answers 400, even when a class shares its name.
- **New, Edit and Delete** are the framework's own and cannot run on the client: the server refuses such an entry when
  it loads `actions.json`.
- **In the browser,** implement it in `customActions` of the type's client actions, and run it through
  `SparkClientCustomActions`. It runs only when the server lists it for this caller and the app implements it:

```ts
const actions = inject(SparkClientCustomActions);
const available = await actions.list('MercatorShape', shapeActions);
await actions.run('MercatorShape', 'CopyStyle', { context: { copy, paste }, actions: shapeActions });
```

An action that runs outside the form (a menu, a gesture) gets the context its caller gives, not the form's. Type it with
the second type parameter: `SparkClientActions<ShapeContext, StyleCopyContext>` gives the hooks the form's
`ShapeContext` and the custom actions a `StyleCopyContext`. Without it, both take the form's.

The server's list is asked once per type and kept for the caller: a sign-in or sign-out (`SPARK_AUTH_STATE`, which
`withAuth()` provides) makes the next call ask again. So a gesture that runs an action costs no request after the first.
An app with its own sign-in and no `SPARK_AUTH_STATE` calls `clear()` when the caller changes. Whether an action is
enabled (Paste style before anything was copied) is the host's: it renders the menu and holds that state.

## Mercator's sidebar, as an example

`apps/Mercator/Mercator/ClientApp/src/app/viewer/shape-object.ts` maps the worker's property rows to a `MercatorShape`
and back. A row becomes an attribute of the same name. A value the picked shapes disagree on becomes
`differsInBulkEditMode`. The drawing's layers and linetypes become `options`. A property that can be ByLayer or ByBlock
becomes a mode and the field the mode shows (`docs/mercator_PRD.md` §5.55): the colour row is `ColorMode` (a server
lookup that triggers a refresh), `ColorIndex` and `TrueColor`, each field shown only in its mode, with renderers the
viewer provides; the linetype, lineweight and transparency rows are `LinetypeMode` and `Linetype`, and so on, the field
shown for Specific value only. The pairs come from one table in the snap library (`style-modes.ts`). A saved field goes to the worker as one row change, so it is one undo step. Adding a layer
from the Layer field's Add new runs `MercatorLayer`'s `onNew` and `onSave`, which add the layer to the drawing.

The Style dialog (`style-objects.ts`, `style-dialog.component.ts`) is the several-forms case: a `MercatorPointStyle`,
`MercatorLineStyle` and `MercatorPlaneStyle` form per tab, `saveOn="manual"`. OK calls `save()` on each `dirty` form,
each `onSave` hands its changes to the dialog's collector, and the dialog writes them all as one change. The plane's
`Fill` and `Border` attributes share the shape's mode groups through a name prefix.

A drift test (`libs/mercator/snap/src/properties-model.test.ts`) keeps the worker's rows and the model file in step:
every row has an attribute, every attribute a row, and each kind its data type.
