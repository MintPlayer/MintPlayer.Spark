# PRD and plan: tool windows a user arranges, over presets (#822)

**Status (2026-12-12):** built, M0–M7; §7 has each milestone's state, and §9 what was measured. D1–D4 and D23–D27 (§4)
are the owner's decisions. D5–D22 are Claude's, taken from the evidence in §2 and open to the owner's override.

This file is both the PRD and the plan. It amends, with a pointer there:

- `docs/mercator_PRD.md` §5.50–§5.54 (the tool windows, the Windows menu, the saved arrangement);
- `docs/mercator_point_on_shape_PRD.md` D12 (the re-group map becomes the content of a preset);
- `docs/mercator_shortcuts_PRD.md` D23 (the settings document gets two more members).

One pull request for the whole of #822, on the branch `feat/822-customizable-tool-windows`.

**Amended 2026-12-18 by `docs/mercator_command_ui_PRD.md`:** the sets keep their ids and every command, but their content is tidied. Most
of the windows below hold nothing as shipped, and show only when a user has put something in them. A button can hold variants (a flyout,
D9 and D19 there), a group has a name and folds (D10), and a button can belong to some situations only (D8).

## 1. Goal

The owner, while grilling #804 (2026-12-11):

> Perhaps we should instead check if we can let the user modify the UI AKA show/hide buttons - move buttons around -
> create tabs/groups/...

- **A user chooses a tool set** (a preset, such as AutoCAD's or Pythagoras') and changes it: show or hide a button, move
  it, and create, rename, move and remove groups and windows.
- **The changes are kept as a diff over the preset**, so a later improvement to the preset still reaches the user.
- **Reset** brings the preset back, for one window or for all.
- **It works on a desktop, a tablet and a phone**, with a mouse, a finger or only the keyboard.
- **Whatever is generic is a library of its own** (D2), so another project can use it without extracting code first. That
  includes the keyboard shortcut engine, which is generic and sits in Mercator's library today (D27).

**"Tab" in this document:** the dock already shows windows dropped on each other as tabs. So "create a tab" is: create a
window, and drop it on another one. No second kind of tab is added inside a window.

## 2. Findings

Read on 2026-12-12 at `992fbfc16` unless noted. Paths are under `apps/Mercator/Mercator/ClientApp/src/app/` when they
start with `editor/`, `viewer/` or `keymap/`.

### F1 — The windows are fixed in code, and their groups have no names

- `editor/tool-windows.ts:79-103` lists ten panes. Nine hold tools; the tenth, `styles`, shows a panel.
- A group is a bare array of command ids. It has no id and no label, so nothing can refer to it.
- The comment above the list says it: "Every command a window shows is in exactly one."
- **A pane and a command can share a name:** `select`, `properties`, `measure` and `ucs` are each both. Ids in a diff need
  a prefix or a path to stay apart (D8).

### F2 — A saved arrangement is all or nothing

- The dock's layout is kept per browser, in `localStorage` under `mercator.toolWindows` (`editor/editor.component.ts`).
- `restoreToolLayout` (`editor/tool-windows.ts:330-368`) returns null, and the whole arrangement is lost, when:
  - the layout holds a pane this version doesn't know;
  - or it lacks a pane this version has.
- With user-made windows both become normal. Every new window, or a second computer, would throw the arrangement away.

### F3 — The settings arrive after the dock is drawn

- The editor restores the layout in `afterNextRender`, and an effect writes every later layout back.
- The user's settings come from the server (`GET /api/mercator/settings`), so they arrive later.
- **The trap:** if the layout is restored before the diff is known, the user's own windows look unknown, are dropped, and
  the effect writes the poorer layout back. The arrangement is then lost for good. D14 prevents it.

### F4 — A failed load looks like "no changes"

- `KeymapService.reload()` (`keymap/keymap.service.ts:84-97`) answers a failed request with the default settings.
- The shortcuts page then shows the preset without the user's changes. Saving from that state would store an empty diff
  over the real one. Read in the code, not reproduced.
- The tool windows must not copy this, and D15 fixes it for both.

### F5 — Delete would erase shapes while a user edits buttons

- The viewer listens for keys on `document` in the **capture** phase (`viewer/drawing-viewer.component.ts:1193`), so it
  sees a key before any button does.
- `Delete` is bound to `erase` (`libs/mercator/core/src/keymap-presets.ts:22`), and it acts unless a field has the focus
  or a dialog is open (shortcuts D15).
- ng-bootstrap's button bar has no Delete key of its own (its `button-bar/index.mjs`, 1.14.0: no match).
- **The trap:** a user customizing the bars presses Delete on a focused button, expecting the button to go. The selected
  shapes go instead. D16 prevents it.

### F6 — ng-bootstrap now has the widgets

Asked for in MintPlayer/mintplayer-ng-bootstrap#483, and published in `@mintplayer/ng-bootstrap` 22.39.0 with
`@mintplayer/ui-core` 1.14.0. Checked in the published packages:

- **`bs-button-bar`**
  - It is drawn from data: a catalog (`commands`) and `groups` of placements.
  - A command takes `title`, `icon`, `category`, `pressed` and `disabled`.
  - `mode="customize"` gives each group a header (rename, move, remove), "Add a command", "Add a group", "Reset" and
    "Done", and each button a menu ("Move to…", "Remove").
  - Bars with the same `connect` key exchange buttons and groups.
  - **It applies nothing.** It reports each change (`customizeChange`), and `applyButtonBarChange(groups, change, create?)`
    applies it. A group keeps any extra field, so it can carry an id.
  - The same command may be placed several times.
- **Every move has a keyboard and a touch way:** Alt with the arrows, Alt+Page Up and Page Down between lists, Space to
  pick up, and "Move to…" by menu, which needs no drag at all.
- **`stack`** gives each group its own line with a rule between, and `--mp-button-bar-btn-padding-x: 0.375rem` fits six
  20 px icons in 202 px. That is today's palette (`editor/tool-palette.component.scss`: six columns of 32 px).
- **`reconcileDockLayout(saved, { panes, place, paneOptions, viewport })`** keeps what is still valid in a saved layout,
  drops unknown panes, and places new ones. It answers F2.
- **`showDockPane`** does what `withToolPaneShown` (`editor/tool-windows.ts:282`) does by hand.
- **One breaking change:** the dock's toolbars clip instead of scrolling. Mercator is the only app here that uses the
  dock, and its own bars wrap already (`.pane-bar__content`).

### F7 — Two parts of the same idea already exist here

- **The keymap** (`libs/mercator/core/src/keymap.ts`, `keymap/keymap-draft.ts`): a preset in code, plus add and remove
  changes. It is a **set** diff: it has no order, so it can't say where a button stands.
- **Boards** (`libs/boards`, `BoardLayout`): a default plus a user's tiles, removals (tombstones) and positions, resolved
  on the server. Its positions are grid cells, not an order.
- Neither can be reused as it is. What both show is the rule to follow: removals are remembered, and what the user never
  touched keeps following the default.

### F8 — What depends on today's palette

- **The E2E tests** find tools by `[data-tool-window='x'] [data-tool='y']`, about 20 times in four classes, and check
  `disabled` and `aria-pressed` on that element. The button bar puts `data-tool` on nothing, and it marks a disabled
  button with `aria-disabled`, not `disabled`.
- **Two commands are for touch only** (`touchOnly`: Add and Remove). CSS hides them for a fine pointer.
- **Two commands are for style drawings only** (`hotspot`, `snapPoint`, `STYLE_DRAWING_COMMANDS`).
- **The default windows' places** are computed from the groups' sizes (`paletteHeight`, `placed`).
- **The top bar has a toggle per window**, and the Windows menu an entry per window.

## 3. Scenarios

**Choosing and changing**

- **SC1:** A user who never chose sees the tool set of Q1's answer, and their saved arrangement as it was.
- **SC2:** A user chooses the AutoCAD tool set. The windows follow at once.
- **SC3:** With changes of their own, choosing another set asks first, and says that the changes and the user's own
  windows go.
- **SC3a:** A user with windows of their own changes the keyboard preset. Their windows and buttons stay as they are, and
  nothing is offered (D24).
- **SC4:** A user removes `break` from Modify. It stays away after a reload and on another computer. `BR`, Ctrl+K and the
  menus still start it.
- **SC5:** A user moves `trim` to the front of its group, then into Draw.
- **SC6:** A user adds `line` to a group of their own, and it stays in Draw too (D25).
- **SC7:** A user creates a window "My tools" with one group and five buttons, and drops it on Draw. The two are tabs.
- **SC8:** A user renames a preset's group and a preset's window, and removes the Annotate window.
- **SC9:** Reset in one window brings back that window's groups. Reset all brings back the preset.
- **SC10:** Done ends customizing in every window at once.

**Later versions**

- **SC11:** A new version adds a command to a group that the user changed. It appears where the preset has it.
- **SC12:** A new version adds a command to a group or window that the user removed. It stays out, and is in the catalog.
- **SC13:** A new version drops a command from a preset. Nothing breaks, and the user's other changes hold.
- **SC14:** An older tab meets a newer version's change. It ignores it, and doesn't lose it when it saves.

**Devices and people**

- **SC15:** On a phone, the user customizes in the strip below the drawing, with "Move to…" instead of a drag.
- **SC16:** With only the keyboard: move a button within a group, to another group and to another window, and remove it.
- **SC17:** Delete on a focused button while customizing does not erase shapes (F5).
- **SC18:** A letter typed in "Add a command" goes to its filter, not to the command line.
- **SC19:** On a second computer, the user's own window is there. That browser's arrangement stays as it was, with the new
  window placed in it.
- **SC20:** A visitor sees the default set and no Customize.
- **SC21:** The settings fail to load. The preset shows, Customize is not offered, and neither the stored changes nor the
  saved arrangement is overwritten.
- **SC22:** A style drawing shows Hotspot and Snap point where the set has them. An ordinary drawing doesn't.
- **SC23:** Two tabs are open. A change saved in one shows in the other.

## 4. Decisions

### The owner's

- **D1 — Nothing is removed from Mercator, and the user chooses what they see** (#804 D15, 2026-12-11).
- **D2 — Everything generic lives in its own library** (2026-12-11). "That's the whole idea of this repository. If other
  projects also want to use a feature, we don't want to have to extract code first."
- **D3 — The widgets are ng-bootstrap's** (2026-12-11): #483 there, published in 22.39.0 (F6).
- **D4 — The model is shortcuts D13's** (#822): a preset is data in code, and a user's customization is a diff over it.
- **D23 — Three tool sets** (Q1, A, 2026-12-12):
  - "All tools" is today's map, and what a user sees who never chose. So no button disappears when this ships.
  - AutoCAD and Pythagoras each leave out the other's line tools.
  - The trap the owner accepts: a user may never notice the two smaller sets.
- **D24 — The tool set and the keyboard preset are two separate choices** (Q2, A, 2026-12-12). The owner: "indeed changing
  the keyboard-shortcuts shouldn't reset the entire customized layout".
  - **Neither choice changes or resets the other.** The keyboard page never touches the tool set or its changes, and the
    tool set never touches the keys.
  - **An offer, only when nothing can be lost** (Claude's, from the owner's reason). Choosing a preset resets the changes
    over it (D20). So after choosing AutoCAD or Pythagoras on one side, Mercator offers the other side's preset only when
    the two differ **and** the other side has no changes of its own.
  - "All tools" has no keyboard preset beside it, so choosing it offers nothing.
- **D25 — A command may stand in more than one place** (Q3, A, 2026-12-12). "My tools" holds favourites while Draw stays
  complete.
  - Each place is a button with an id of its own (D8), so moving or removing one leaves the others alone.
  - The trap the owner accepts: hiding a command means removing it everywhere it stands.
  - The presets themselves keep one place per command, as the re-group map has it. A unit test checks that.
  - "Add a command" should show where a command already stands. Whether the bar can do that is part of S2. What is
    missing goes into one ng-bootstrap issue, together with the Delete key of D16, and #822 doesn't wait for it.
- **D26 — `@mintplayer/preset-diff` is published to npm from this pull request on** (Q4, A, 2026-12-12), versioned on its
  own from `1.0.0`.
  - It gets what `@mintplayer/webhooks-receiver` has: a build to `dist`; its build, artifact path and push step in
    `dotnet-build-master.yml`; and its place in the suites of `test.yml`.
  - **The owner's part:** the first publish is by hand, because npm offers a trusted publisher only for a package that
    exists. Then the trusted publisher, approved with a passkey. It expires when no release uses it within two days, so
    both are done right before a release.
  - **The route is untested.** On 2026-12-12 `@mintplayer/webhooks-receiver` was not on npm (`npm view`: E404) and had no
    version tag, so no release has pushed it yet. Until their first publish, the npm step may fail for both packages.
- **D27 — The keyboard shortcut engine becomes `@mintplayer/keymap`, in this pull request, and is published too** (Q5, B,
  2026-12-12: "B - also publish"). D26's terms hold for it as well, so the owner does three first publishes by hand:
  `preset-diff`, `keymap` and `webhooks-receiver`.
  - **What moves** to `libs/node_packages/keymap`: `libs/mercator/core/src/keymap.ts` (the grammar, the platforms, the keys
    a browser keeps, resolving, clashes and labels) and the app's `keymap/keymap-draft.ts` (editing a preset, and the
    diff).
  - **What stays Mercator's:** `keymap-presets.ts` (the base keys, the two presets, when a command acts, what a double
    click acts on), the settings service, the dispatch and the settings page.
  - **What the engine must stop doing:** it imports Mercator's data in four places (`PRESETS`, `BASE_BINDINGS`, `whenOf`
    and `gestureTargetOf`, `keymap.ts:1`). Those become its input (§5.4).
  - **Nothing changes for a user.** The stored changes keep their form, and the engine's tests keep their assertions: the
    generic ones move along, and the ones about Mercator's presets stay with the presets.
  - The trap the owner accepts: a bigger pull request, which touches every shortcut in production.

### Claude's proposals (the owner may override)

**The engine**

- **D5 — A new library, `@mintplayer/preset-diff`**, in `libs/node_packages/preset-diff`.
  - It is plain TypeScript: no Angular, no Mercator, no dependency.
  - It handles **an ordered tree**: nodes with an id, a parent, a place among their siblings, and data it doesn't read.
    Mercator's tree is windows → groups → buttons. Another app's may be a menu, a sidebar or a list of columns.
  - §5.1 has its API and its rules.
- **D6 — The diff is computed from the result, not recorded as a log.**
  - After each change the library compares the user's tree with the preset and writes the shortest diff.
  - Undoing a change by hand therefore leaves no trace, and the diff never grows with use.
  - Rejected: storing the bar's `customizeChange` events. They are positions in a list at one moment, so they go wrong
    when the preset changes, and the list grows with every drag.
  - Rejected: storing the whole tree. Then no improvement to a preset reaches the user, which D4 asks for.
- **D7 — A place is "after this sibling, before that one".**
  - When the first is gone the second counts, and when both are gone the node goes to the end.
  - Only the nodes that really moved are written (the longest run that kept its order stays untouched). One drag gives one
    change, not a change per button it passed.
- **D8 — Every window, group and button has a stable id.**
  - A window: its pane name, as today (`draw`), so saved arrangements keep working.
  - A group: its window's name and its own (`draw/circles`).
  - A button of a preset: `cmd:` and its command (`cmd:line`). The prefix keeps F1's shared names apart.
  - Anything the user makes: `u-` and a random part, as Boards does.
  - **An id that shipped is never reused or renamed.** A unit test compares the presets with a checked-in list of ids.

**What can be changed**

- **D9 — The nine windows with tools can be changed.**
  - The Styles window (Layers) is a panel, so it can be moved and closed as today, but not edited.
  - The toolbar, the status bar, the layouts and the drafting aids stay as they are (§7).
- **D10 — A command's behaviour never depends on where its button stands.** The catalog is the list of viewer commands that
  have an icon. Hidden commands keep their keys, aliases, and places in Ctrl+K.
- **D11 — A new command follows its group** (SC11, SC12):
  - in a group the user still has, it appears where the preset puts it;
  - in a group or window the user removed, it stays out. It is in the catalog.
- **D12 — A button that can't be used here is left out, but not while customizing.**
  - Touch-only commands show for a coarse pointer, and Hotspot and Snap point in a style drawing, as today (F8).
  - While customizing, all of them show. The bar reports positions, and those must be positions in the user's own tree.

**Storage**

- **D13 — Two new members on `MercatorUserSettings`**: `ToolPreset` and `ToolChanges`, beside the keyboard's (F6 of the
  shortcuts PRD). One set per user, on every device.
  - The server checks the shape and the sizes: at most 500 changes, ids by a strict pattern, names of at most 40
    characters, and at most 20 windows of the user's own.
  - It keeps an unknown command id (SC14), as shortcuts D23 does.
  - "Download my data" gets both, and deleting the account removes them with the document.
  - Absent means "never chose", so no data migration is needed.
- **D14 — The arrangement stays in the browser**, because it depends on the screen.
  - It is restored through `reconcileDockLayout`, with the panes of **the user's** tree (F2).
  - A window this browser doesn't know yet opens where `withToolPane` would open it (SC19).
  - **It is restored only after the settings have loaded, and nothing is written back before that** (F3). Until then the
    drawing and its bars show, without windows.
- **D15 — Loading has three states: loading, loaded and failed** (F4, SC21).
  - After a failed load the preset shows, Customize is not offered, and neither the settings nor the arrangement is
    written.
  - The keyboard page gets the same state, and refuses to save until it has loaded.

**Customizing**

- **D16 — While customizing, keys in a tool window belong to that window** (F5, SC17).
  - The viewer's dispatcher treats the focus in a customizing bar as it treats an open dialog: no shortcut acts, and the
    command line takes no letters.
  - **Delete and Backspace on a focused button remove it**, since that is what the user means. If the bar can't offer
    that, it is asked for in an ng-bootstrap issue, and until then the keys do nothing.
  - **As built:** the bar couldn't at first (S3), so the two keys did nothing. They remove the button since
    `@mintplayer/ng-bootstrap` 22.40.0 (ng-bootstrap#485), and a group's name asks first when it has buttons. The bar's
    instructions for screen readers name Delete (`barInstructions`).
  - The guard is `keepsKeys` (`viewer/command-line.component.ts`): it holds in anything marked `data-own-keys`, which is a bar
    while it is customized, and in a bar's open menu.
- **D17 — Customizing happens in the windows themselves**, not on a settings page. The user sees the result at once, and it
  is the mode ng-bootstrap offers. The drawing stays visible, and running a tool waits until Done.
- **D18 — A "Customize" window holds what belongs to no single window** (§5.3):
  - the tool set, "New window", every window with Show, Rename and Remove, "Reset all" and Done;
  - it is an ordinary dock pane, so on a phone it is a tab like the others;
  - it is never kept in the saved arrangement, and closing it means Done;
  - the Windows menu opens it, with "Customize…";
  - **a window's name in the list brings that window to the front** (added while building, from S2). Customizing makes the
    windows taller, so one can cover another in the same column, and a drag needs both in sight.
- **D19 — A change is saved by itself**, about a second after the last one.
  - A save that fails says so and is tried again at the next change and at Done. The change stays on the screen.
  - Another open tab follows through the settings' `BroadcastChannel`, as the keymap's does (SC23). The last save wins.
- **D20 — Choosing a set clears the changes, after a question** (SC3), as the keyboard's presets do (shortcuts D13). Without
  changes it asks nothing.
- **D21 — A window of the user's own takes its icon from its first button.** There is no icon picker.

**The rest of the code**

- **D22 — `app-tool-palette` goes, and `bs-button-bar` takes its place.**
  - A floating window, or one docked beside the drawing: `stack`, six icons a line.
  - A window docked above or below the drawing (a phone): one row. What doesn't fit goes into "More", instead of today's
    sideways scroll. While customizing it takes at most 32% of the screen's height and scrolls: without that limit a
    phone's drawing had no height left (S2).
  - `data-tool` moves to the icon inside the button, and the tests' helper finds the button from there (F8).

### Questions for the owner

| # | Question | Options and my recommendation | Answer |
|---|---|---|---|
| Q1 | Which tool sets, and what does a user see who never chose? | **A (recommended):** three sets. "All tools" is today's map and stays the default; AutoCAD and Pythagoras each leave out the other's line tools. **B:** two sets, following the keyboard's preset. That one is Pythagoras by default, so TRIM, EXTEND, BREAK and LENGTHEN would vanish for everyone who never chose. **C:** two sets with every tool, in a different order. | **Answered: A** (D23) |
| Q2 | Is the tool set paired with the keyboard preset? | **A (recommended):** two separate choices. Choosing one offers the other ("Use AutoCAD's keys too?") only when they differ. **B:** one choice sets both. A user who likes Pythagoras' keys and AutoCAD's windows then can't have them. | **Answered: A**, with the offer narrowed (D24) |
| Q3 | May a command stand in more than one place? | **A (recommended):** yes, so "My tools" can hold favourites while Draw stays complete. **B:** no; adding a command moves it. Simpler to explain, but a window of favourites then empties the others. | **Answered: A** (D25) |
| Q4 | Is `@mintplayer/preset-diff` published to npm from this pull request on? | **A (recommended):** yes, versioned on its own from `1.0.0`, like `@mintplayer/webhooks-receiver`. D2 asks that another project can use it at once. The first publish is by hand, by you, and then its trusted publisher. **B:** private in this workspace until a second project wants it. | **Answered: A** (D26) |
| Q5 | The keymap engine (`libs/mercator/core/src/keymap.ts`, 515 lines) is generic too. Does it move out now? | **A (recommended):** no; its own issue, so this pull request stays about the windows. Its diff has no order, so it gains nothing from D5. **B:** in this pull request, as `@mintplayer/keymap`. | **Answered: B**, and published (D27) |

## 5. Design

### 5.1 The library

```ts
interface PresetNode<D> {
  readonly id: string;
  readonly data: D;
  readonly children?: readonly PresetNode<D>[];
}

type TreeChange<D> =
  | { readonly op: 'remove'; readonly id: string }
  | { readonly op: 'place'; readonly id: string; readonly parent: string | null;
      readonly after: string | null; readonly before: string | null; readonly data?: D }
  | { readonly op: 'set'; readonly id: string; readonly data: Partial<D> };

function resolveTree<D>(preset: readonly PresetNode<D>[], changes: readonly TreeChange<D>[]):
  { readonly tree: readonly PresetNode<D>[]; readonly unused: readonly TreeChange<D>[] };

function diffTree<D>(preset: readonly PresetNode<D>[], tree: readonly PresetNode<D>[], options?:
  { readonly unused?: readonly TreeChange<D>[]; readonly equal?: (a: D, b: D) => boolean }): readonly TreeChange<D>[];
```

`place` with `data` is a node the user made; without it, a node of the preset that moved.

**The rules, each a test:**

- **R1 — Round trip.** For any preset `p` and any tree `t`: resolving `diffTree(p, t)` over `p` gives `t`. Checked on
  generated trees, with a fixed seed.
- **R2 — Shortest.** An unchanged tree gives no change, and one moved node gives one.
- **R3 — A new node of the preset** appears after the same neighbour the preset gives it, between the user's own nodes.
- **R4 — A removed node takes its children along**, also those the preset adds later (D11). A child the user moved out
  first stays.
- **R5 — A change that fits nothing** (an id or a parent that isn't there) is ignored and returned in `unused`. Passing
  `unused` to `diffTree` writes it back, so nothing is lost (SC14).
- **R6 — Bad input can't hurt.** A node placed inside itself, an id used twice, or a chain of any length ends in `unused`,
  never in a loop or an exception.
- **R7 — Pure.** The input isn't touched, and a part that didn't change keeps its identity, so the bars don't redraw.

### 5.2 Mercator's side

- **`editor/tool-presets.ts`:** the sets of Q1 as data: windows, groups (id, label key, commands), icons. Today's
  `TOOL_PANES` becomes the first. Every group gets a name in English, French and Dutch.
- **`editor/tool-set.service.ts`:** holds the set and the changes; resolves, saves and follows other tabs (D13, D15, D19).
- **`editor/tool-tree.ts`:** the user's tree as the bars draw it, and the tree after a bar's change. Pure.
- **`preferences/user-settings.service.ts`:** loads and saves the settings document for the keyboard and the tool windows
  alike, with the three states of D15.
- **`editor/tool-windows.ts`:** keeps the panes' options, the default places and the titles, computed from the resolved
  tree instead of the constant. `arrangedLayout` replaces `restoreToolLayout`: it reconciles a kept arrangement with the
  user's windows, and says which of the user's own it lost.
- **`editor/tool-commands.ts`:** the catalog for the bars: each command's label, icon, category, and whether it is pressed
  or disabled.
- **`editor/tool-bar.component`** draws one window, and **`editor/customize-panel.component`** is the Customize window.
- **A change from a bar** becomes a new tree through `applyButtonBarChange` on every window, with `create` giving a group
  its id; then `diffTree` gives what is stored.

**The stored form** (`ToolChanges`):

```jsonc
[
  { "op": "remove", "id": "cmd:break" },
  { "op": "place", "id": "cmd:trim", "parent": "modify/edges", "after": null, "before": "cmd:offset" },
  { "op": "place", "id": "u-19c2a7", "parent": null, "after": "draw", "before": "annotate", "data": { "name": "My tools" } },
  { "op": "place", "id": "u-5d10be", "parent": "u-19c2a7", "after": null, "before": null, "data": { "name": "Daily" } },
  { "op": "place", "id": "u-7f3a90", "parent": "u-5d10be", "after": null, "before": null, "data": { "command": "line" } },
  { "op": "set", "id": "modify/edges", "data": { "name": "Edges and corners" } }
]
```

The server writes an absent member as `null`, so the library reads `null` as absent.

### 5.3 What the user sees

1. **Windows menu → "Customize…"** (signed in only, SC20). The Customize window opens, and every open window switches to
   the bar's customize mode.
2. **In a window:** drag a button, or open its menu for "Move to…" and Remove. "Add a command" opens the catalog, grouped
   as the keyboard shortcuts page groups it, with a filter. "Add a group" and each group's header do the rest. Reset is for this window.
3. **In the Customize window:** the tool set, "New window", the list of windows, "Reset all" and Done.
4. **Done**, in any window, ends it everywhere.

### 5.4 The keymap library

```ts
interface Preset<Id extends string = string> { readonly id: Id; readonly bindings: readonly Binding[] }

/** What an app knows of its commands. Without it, every command acts during a prompt but not while typing. */
interface KeymapRules {
  readonly whenOf?: (command: string) => 'field' | 'prompt' | 'idle';
  readonly gestureTargetOf?: (command: string) => string;
}

function resolve(input: {
  readonly commands: readonly { readonly id: string; readonly aliases: readonly string[] }[];
  readonly base?: readonly Binding[];
  readonly preset: Preset;
  readonly changes?: readonly Change[];
  readonly platform: Platform;
  readonly rules?: KeymapRules;
}): Keymap;

function clashes(bindings: readonly Binding[], ids?: Iterable<string>, rules?: KeymapRules): Clash[];
```

- `parseBinding`, `formatBinding`, `strokeOf`, `refusal` and `label` keep their signatures. They know nothing of Mercator.
- A preset is passed as an object, not by its id. Finding it, and the fallback for an unknown id, becomes Mercator's.
- `@mintplayer/mercator-core` no longer exports the engine. The app imports it from `@mintplayer/keymap`.
- It has no dependency on `@mintplayer/preset-diff`: shortcuts have no order (F7).

## 6. Spikes

- **S1 — The bar looks and measures like today's palette.**
  - In a floating window: six 32 px buttons a line, the same width, the pressed look, light and dark.
  - In the phone's strip: one row with "More".
  - Done when: screenshots of both, beside today's, are in this file's log as numbers (width, height, columns).
- **S2 — Customize mode in a window 214 px wide, and in a phone's strip.**
  - Do the group headers, "Add a command" and the menus fit, and does the window grow with them (`size: 'auto'`)?
  - Dragging between two floating windows, and from a window to a background tab.
  - Done when: each works, or an ng-bootstrap issue describes what doesn't.
- **S3 — The keys (D16).** Alt with the arrows, Space, Enter, Escape, Delete and letters, on a focused button of a
  customizing bar, with a shape selected. Done when: the selection and the command line never change.
- **S4 — The reconcile.** Arrangements of today's shape, of one before the re-group, and one with a user's window, each
  through `reconcileDockLayout`. Done when: none loses a window the user still has, and the bars stay in their trays.

## 7. Plan

Building started after pull request #823 (#804) was merged: it changed `tool-windows.ts`, `MercatorUserSettings` and its
service too. This branch was then rebased onto master.

| M | What | Needs | Tests |
|---|---|---|---|
| M0 | Done (`5713c1613`). ng-bootstrap `^22.39.0` in the root `package.json`; the grill (Q1–Q5) | — | The apps' type-check |
| M1 | Done (`36190d1c8`, `e45aa4b22`, `f6b468d5a`). `@mintplayer/preset-diff` (§5.1), with its README, its Nx targets and its place in CI and the release workflow | Q4 | R1–R7 |
| M1b | Done (`5713c1613`, `e45aa4b22`). `@mintplayer/keymap` (§5.4, D27): the move, Mercator's presets passed in, its place in CI and in the app images' builds | M0 | The engine's tests moved, with their assertions unchanged; Mercator's preset tests |
| M2 | Done (`7a64fef08`). The presets as data with ids and names; the checked-in id list (D8) | Q1, Q3, M1 | Every id stable; every command known; every name in three languages |
| M3 | Done (`7a64fef08`). `ToolPreset` and `ToolChanges`: entity, validation, "Download my data" (D13) | Q2 | Server: merge, refusals, export, deletion; a keyboard change leaves the tool set alone (D24) |
| M4 | Done (`7a64fef08`). The service with its three states; the keyboard page's fix (D15, D19) | M2, M3 | Loading, failed load, retry, another tab |
| M5 | Done. `bs-button-bar` in the windows; the reconcile (D14, D22) | S1, S4, M4 | Unit: places, filters. E2E: today's window test on the new bar |
| M6 | Done. Customize: the mode, the Customize window, the keys (D16–D21) | S2, S3, M5 | E2E: SC4–SC10, SC16, SC17, SC19, SC21; a phone run of SC15 |
| M7 | Done. Docs: the pointers named at the top, this file's log | all | The one build and test run |

## 8. Out of scope

- **The toolbar, the status bar, the layouts and the drafting aids** as customizable bars. The same bar could draw them
  later.
- **Sharing a tool set** with a colleague or an organisation, and more than one set of one's own.
- **The saved arrangement per user** instead of per browser (D14).
- **A generic preferences store in Spark.** Mercator is the only app that needs one today.
- **The keyboard settings page as a component of a library.** The engine moves (D27); its page stays Mercator's.
- **Own icons** for commands or windows, and macros as buttons (stage 9 of the plan).

## 9. Log

- **2026-12-11:** Issue #822 from the grill of #804. Three investigators read Mercator, ng-bootstrap and Spark. The owner
  decided D2 and D3.
- **2026-12-12:** ng-bootstrap 22.39.0 was published with the widgets. F1–F8 were read in the code and in the published
  packages. This file was written. The owner answered Q1–Q5 (D23–D27); Q5 adds the keymap library.
- **2026-12-12, the spikes,** in the running app at 1520×860 and 390×844, signed in, with one line in the drawing:
  - **S1 passes.** A floating window is 214.2 px wide (about 216 before), its buttons are 33.6×31.6 px, and six stand on a
    line. Draw is 339 px high, Modify 281, Select and Properties 100. Nothing scrolls. On the phone a window is one row of
    43.6 px, with 9 of Modify's 22 buttons and "More". The running tool has its blue frame, in light and in dark.
  - **S2 passes, with limits.** Between two visible windows a button can be dragged, and a whole group by its header. One
    drag is stored as one `place`. "Move to…" reaches a window in the background, and "Add a tool" filters. The windows
    keep their width, and grow to 244–758 px high.
    - **Not possible:** holding a button over the tab of a window in the background doesn't bring that window to the front.
      The ways around it are a click on its name in the Customize window, and "Move to…".
    - The drag's ghost shows a cut-off label ("C…") instead of the icon, and the catalog doesn't show where a command
      already stands (D25). All three are in MintPlayer/mintplayer-ng-bootstrap#485, with D16's Delete key.
    - **Since 22.40.0 (2026-12-13)** a button held over a tab for half a second brings that window forward, and the ghost
      shows the icon. Mercator needed no change for either. Checked in Chromium: Move, dragged from Modify and held over
      Annotate's tab, landed in Annotate's bar; its ghost was 34 by 32 px with the 18 px icon, as the button is.
    - The catalog can show a `note` per command, which Mercator doesn't give yet.
    - **One gap is left in ng-bootstrap:** for a second after a move with Alt and an arrow, the moved button takes the focus
      back. Delete on another button within that second removes the right one, but the focus goes to the moved button
      (`followFocus` in ui-core's sortable). 1.3 s after the move it went to the next button, as it should.
  - **S3 passes.** With a line selected and the focus on a customizing button, these left the selection, the undo list and
    the command line alone: Delete, Backspace, `l`, F3, Ctrl+Z, Ctrl+K, Alt with the arrows, Enter, Space and Escape.
  - **S4 passes.** No arrangement lost a window the user still has, and the bars stayed in their trays. A window without a
    kept width can land almost outside a smaller screen, so Mercator keeps it inside itself (ng-bootstrap#485).
    Since 22.40.0 the dock draws such a window inside from its first frame, so Mercator's own correction (`inside` in
    `tool-windows.ts`) can go once that has been looked at on a smaller screen.
- **2026-12-12, found while building:**
  - **The keyboard page would have saved the preset over the user's changes** after a failed load (F4, read in the code and
    not seen in production). M4 fixes it, and its tests cover the three states.
  - **A closed pane keeps its content in the page**, hidden. The Customize window is therefore drawn only while customizing,
    or its half-answered questions would still be there the next time.
  - **A visitor is most often the user, signed out or offline** (F3). So when the kept arrangement holds windows of a
    user's own that a visitor doesn't have, it is shown without them, and not written back.
  - **Customizing covers part of a neighbour** on a 1280 px screen: Properties lies over the lower half of Modify. A click on
    Modify's name in the Customize window brings it forward (D18), and the browser test does the same.
- **2026-12-12, the one test run (M7), locally:** the app's 309 unit tests, of which three were wrong in the test and were
  corrected; `Mercator.Tests`, 93 passed; and 11 browser tests: the five of `MercatorToolWindowsTests` (SC2–SC10, SC15–SC19,
  SC21, SC23) and the existing ones that use a tool window most. The rest is for the pull request's checks.
- **Not checked:** a real touch screen, Alt+Left in a real browser, and a screen reader.
