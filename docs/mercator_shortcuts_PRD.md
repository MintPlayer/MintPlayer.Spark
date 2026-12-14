# PRD and plan: keyboard shortcuts per user, with AutoCAD and Pythagoras presets (#761)

**Status (2026-12-05):** design grilled with the owner. Decisions D1–D12a and D35 (§8) are the owner's; D13–D34 are
Claude's, taken from the evidence below and open to the owner's override. The six spikes (S1–S6) are closed, and M1–M8
are built (§6, §8): pull request #763. The E2E tests were compiled but not run locally; CI runs them. One pull request
for the whole of #761, the bug fixes B1–B3 included (branch `feat/761-mercator-shortcuts`).

This file is both the PRD and the plan. It amends `docs/mercator_PRD.md` §5.53 (Pan), §5.54 (the style gestures, the
command strip on demand) and §5.39 (the drafting toggles' function keys); those sections get a pointer here when the
work lands.

## 1. Goal

Issue #761 names four keys, "mostly Pythagoras-based" (owner): Ctrl+C copy, Ctrl+V paste, Ctrl+H pan, Ctrl+M move. The
owner's brief (2026-12-05):

- "The more shortcuts the merrier."
- **A signed-in user changes the shortcuts they are used to.** They can reset them to the **AutoCAD** or the
  **Pythagoras** defaults, then change each definition as they wish.
- **A visitor who is not signed in** gets one fixed default.
- **The keys work alike on AZERTY and QWERTY** (Ctrl+1 is the key printed 1, which types `&` on Belgian AZERTY), **and
  on Windows and macOS.** On a Mac it is ⌘: "Ctrl is pretty much reserved for linux/unix commands".

The owner also found that **Ctrl+Shift+double click does not seem to copy a shape's style, and Ctrl+double click does
not seem to paste it** (§5.54). That fix is part of this pull request (B1).

## 2. Findings

Three investigators ran on 2026-12-05, plus checks by hand. Line numbers are at master `d8c69d6f4`. **[A]** marks a
fact an investigator reported that was not re-read by hand. DV is
`apps/Mercator/Mercator/ClientApp/src/app/viewer/drawing-viewer.component.ts`.

### F1 — Keys are hard-coded in one listener, and plain keys belong to the command line

- **`editKey` (DV:1976)** is one `document` keydown listener, gated only by `state() === 'ready'`.
  - Function keys without modifiers: F3 OSNAP, F4 LINK, F7 GRID, F8 ORTHO, F9 SNAP, F10 POLAR, F11 OTRACK, F12 DYN
    (`AID_KEYS`, DV:224, from `drafting-aids.ts:25-42`) [A].
  - With no tool armed, no palette and no field: Escape lets go of the window, then the selection. Delete runs
    `erase`.
  - Ctrl+K (palette) and Ctrl+1 (properties) work from text fields too.
  - Not from a text field: Ctrl+A (Select All, no tool), Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z (redo), Ctrl+Shift+A (groups
    select whole).
  - Alt combinations and every other Ctrl combination are ignored, so the browser's Ctrl+C/V/X/S/P/O/H still act.
- **`measureKey` (DV:1952)** is attached only while a tool is armed: Escape ends it, Enter finishes or answers, Space
  cycles a hot grip's modes.
- **The command line takes every printable key** typed outside a field, without Ctrl, Meta or Alt
  (`command-line.component.ts:100`; `dynamic-input.component.ts:49` does the same for its fields). That is how `L`,
  `PL` or `-5,3` get typed with the cursor on the drawing.
- `typesItself(target)` (`command-line.component.ts:14`) means an `INPUT`, `TEXTAREA`, `SELECT` or `contentEditable`.

### F2 — Commands run by id through one entry point; aliases are fixed and exact

- `VIEWER_COMMANDS` (DV:161-179) adds the page's own commands to the libraries' drafting, modify, selection, organise
  and node commands. `CommandRegistry` (`libs/mercator/core/src/commands.ts:37`) holds them.
  - `find` (`:57`) matches an id or an alias exactly, ignoring case. There is no prefix match.
  - The constructor throws when two commands share a name (`:44-53`) [A].
- **`runCommand(id)` (DV:1571, public)** is the single entry point. It ends a running command, checks the edit lease for
  editing commands, records the last command, and logs the name [A].
- **Aliases today are AutoCAD's** (L, PL, C, A, M, CO/CP, RO, SC, MI, O, TR, EX, F, E, LA, MA, DI, AA, ID, PR, U, ZE,
  QSELECT…). The full table is in the inventory below.
- **Not commands today**, so a key cannot reach them: Pan and Select (`choosePointer`, DV:998, protected), Select All
  (`selectAll`, DV:2027), groups select whole (`toggleGroupSelection`, DV:1105), the properties toggle
  (`toggleProperties`, DV:1185; the `properties` command only opens), the palette, the command strip
  (`toggleCommandLine`, DV:1627), the Style dialog (`openStyle`, DV:1347), Copy/Paste style, Export, and the drafting
  toggles (`setAid`) [A].
- **Missing altogether:** a shape clipboard (copy, cut, paste), Duplicate, "save now" as a command (saving is
  automatic), Open, Print, Regen, Text, Hatch [A].

### F3 — Where shortcuts are shown today

- Only three places show a key [A]:
  - the group-selection button's tooltip, `' (Ctrl+Shift+A)'`, hard-coded at `drawing-viewer.component.html:208`;
  - the shape menu, `Ctrl+Shift+2×` and `Ctrl+2×` (DV:1314);
  - the drafting toggles, from `AID_TOGGLES[].key`.
- Aliases show in the Draw/Modify menus (html:336, 355), the tool palettes' tooltips (`tool-palette.component.html:3`)
  and the command palette.
- `translations.json` mentions Ctrl once: `app.styleNothingCopied` (lines 2710-2712).

### F4 — Ctrl+1 does not work on Belgian AZERTY

`editKey` compares `e.key.toLowerCase()` with `'1'` (DV:1995, 2002). On AZERTY the digit row types `& é " ' ( § è ! ç à`
without Shift, so Ctrl on that key gives `e.key === '&'`. The research cites MDN: "match digit shortcuts on `code`"
(`761-research.md` §5). That is B2.

### F5 — Why the style gestures seem dead (B1)

The path exists: the canvas's `dblclick` (DV:2482-2485) calls `styleClick` (DV:1383), which runs the client custom action
`CopyStyle` or `PasteStyle` (`runShapeAction`, DV:1338). The action runs when the server lists it
(`client-custom-actions.ts:52-62`), and `security.json` grants both to signed-in and anonymous callers
(`securityPosture.txt:31-51`). Two faults remain, found by reading the code and not yet reproduced:

1. **A grip swallows Ctrl+double click.**
   - With Select armed, the first click of the double click selects the shape. Ctrl toggles, and the selection draws
     its grips.
   - The second click runs `pick` (DV:1935), which calls `gripClick(shift)` before the selection (DV:1946).
   - Without Shift, a click within `GRIP_HIT` (7 px, DV:189) of a grip makes it hot: `startDrafting('grip', …)`
     (DV:1455) sets `this.tool`.
   - Then `dblclick` fires, and `styleClick` returns at once because `this.tool !== undefined` (DV:1384).
   - So **Paste style fails on every survey point (its grip is the point itself), on a line near its ends or middle,
     and on a polyline near a vertex.**
   - Copy (Ctrl+Shift) survives that, because Shift only adds the grip to the pending-hot list (DV:1441-1444) and
     starts no tool.
   - The E2E test (`MercatorDraftingTests.cs:400-416`) double-clicks one unit (about 30 px) from the middle line's
     midpoint, so it never meets a grip.
2. **The only confirmation goes to a hidden strip.**
   - Copy says "Style copied from LINE" on the command lines, and "No style copied yet" is said there too.
   - Since #750 the command strip is hidden by default (`mercator_PRD.md` §5.54, line 6438), and it shows by itself
     only while a command prompts.
   - A copy that worked therefore looks like nothing happened.
   - The test reads `[data-viewer-command-lines]`, which is in the DOM while hidden, so it passes.

### F6 — Per-user settings already exist, server-side, and are deleted with the account

- **`MercatorUserSettings/{userId}`** is a RavenDB document outside the Spark model
  (`apps/Mercator/Mercator/Entities/MercatorUserSettings.cs`, `Services/MercatorUserSettingsService.cs`) [A].
  - It is served by `GET/PUT /api/mercator/settings` (`Endpoints/MercatorEndpoints.cs:272-297`).
  - Anonymous callers get 401.
  - A PUT changes only the members it sends.
  - An absent document means the defaults.
  - Today it holds the LINK default (`mercator_PRD.md` D11, §5.42).
- **The id comes from the caller**, so there is no id in the request to forge. That is safer than a row filter
  (`DrawingActions.GetRowFilterAsync`, D26) for a per-user document [A].
- **`MercatorAccountDeletionHandler`** (`Services/MercatorAccountHooks.cs:21-51`) already deletes that document, so new
  members are deleted with the account at no extra cost [A].
- "Download my data" (`ISparkPersonalDataContributor`) does not export the settings today [A].
- **Per browser, not per user:** the drafting toggles (`localStorage` `mercator.drafting`, §5.39) and the dock layout
  (`mercator.toolWindows`) [A].

### F7 — Spark's account area takes app pages and overview links

- `withAccount()` (`libs/node_packages/ng-spark/auth/routes/src/spark-auth-routes.ts:293`) mounts `account/*`.
  Mercator mounts it at `app.routes.ts:29`.
- A feature can add a page and a link on the overview through `accountLinks` → `SPARK_ACCOUNT_OVERVIEW_LINKS` (`:132`).
  `withConnectedAgents()` (`:346-360`) does exactly that for `account/agents`.
- Client objects (#753, `docs/spark_client_objects_PRD.md`) give a JSON-only virtual type with `onSave` and client
  custom actions. A `TransientLookupReference<TEnum>` gives a translated dropdown, as `LookupReferences/MercatorColorMode.cs`
  does.

### F8 — The presets' sources

**AutoCAD:**
- **The keys** come from Autodesk's 2025 shortcut table (`help.autodesk.com`). Ctrl+H is PICKSTYLE, Ctrl+1 Properties,
  Ctrl+9 the command line, Ctrl+J and Ctrl+M repeat the last command, Ctrl+B/G/L/U/F toggle snap, grid, ortho, polar and
  OSNAP, Ctrl+Shift+C copies with a base point, and Ctrl+Shift+V pastes as a block.
- **The acad.pgp aliases:** only C, E, LA and A were re-verified on an Autodesk page; the rest of the table is from
  memory (S6).

**Pythagoras 2025**, read only from its install, never run:
- **Menu accelerators** come from the menu strings in `pythagoras.exe`:
  - Ctrl+N/O/S/W/P/Q (file);
  - Ctrl+Z undo, and Ctrl+E redo in the menu, though the undo history shows Ctrl+Y;
  - Ctrl+X/C/V, Del, Ctrl+A;
  - Ctrl+F Zoek, **Ctrl+H Zoek selectie**, Ctrl+G Zoek zelfde, Ctrl+R Vervang/Roteer, Ctrl+T Vervang zelfde;
  - **Ctrl+M Verplaats**, Ctrl+D Dupliceer, **Ctrl+Shift+C/V Kopieer/Plak kenmerken**, Ctrl+L Beheer lagen, Ctrl+K
    Kleur, Ctrl+I Weergaveopties;
  - Shift+S/W/V/R for its own windows.
- **No Pan accelerator exists.** Ctrl+H is "find selection".
- **Bare keys and gestures** come from the help, `Manuals/appendice_b__shortcut_keys.htm` and its sub-topics:
  - `>` and `<` zoom in and out, `=` actual size, `-` fit window;
  - Space toggles Select and the last tool;
  - digits snap to 1/n of a line while placing points;
  - letters held while dragging are selection filters;
  - Ctrl and Alt are interchangeable in modifier gestures;
  - **Shift+Ctrl+double click takes a shape's attributes as the current defaults; Shift+double click applies them.**
- Pythagoras has no typed aliases and no F-key toggles.

**Browsers (Windows):**
- Ctrl+N, Ctrl+T and Ctrl+W never reach a page. Chromium names them, and Firefox reserves Ctrl+W.
- The Ctrl+Shift variants and Ctrl+Tab are reserved in practice, but no source was found for each (S1).
- Ctrl+H, Ctrl+P, Ctrl+S, Ctrl+O, Ctrl+D, Ctrl+F, F1, F3 and F5 reach the page and give way to `preventDefault`.
- **Keyboard Lock is not a way out:** it is Chromium only, only in fullscreen the page started, and asks for permission
  since Chrome 130.

**macOS** keeps ⌘H (hide), ⌘M (minimize), ⌘Q, ⌘W, ⌘N and ⌘T for itself. Web apps move such keys to ⌘⇧: Google Docs has
Find and replace on Ctrl+H on Windows and on ⌘⇧H on a Mac.

**The full research**, with every source URL: `761-research.md`, `761-inventory.md` and `761-persistence.md` in the
session scratchpad. Their conclusions are copied into this file, because the scratchpad does not last.

## 3. Decisions

### The owner's (grilled 2026-12-05)

- **D1 — A shape clipboard is built in this pull request.**
  - Ctrl+C copies the selection, Ctrl+X cuts it and Ctrl+V pastes it, also into another drawing or browser tab.
  - A spike comes first (S2).
  - The owner's trade-off: the pull request grows, and the clipboard's details (position, layers, linked nodes, system
    or in-app) are real work.
- **D2 — Key chords and typed aliases are both per user.**
  - A signed-in user changes both, and both reset to the chosen preset.
  - The owner's trade-off: an alias can clash with another command's id or alias, so the editor checks two kinds of
    binding.
- **D3 — Pan's key is Ctrl+H in the Pythagoras preset**, although Pythagoras' own Ctrl+H is "Zoek selectie". Mercator
  has no find-selection to clash with.
- **D4 — Pan's key switches between Select and Pan, and never cancels a command.**
  - While a command runs it does nothing, because a left drag already pans during a drafting command (§5.53).
  - The owner's trade-off: the top bar's Pan button still cancels a running command, so the key and the button differ
    there.
- **D5 — The same keys on AZERTY and QWERTY** (owner's requirement). The rules are D14.
- **D6 — On a Mac it is ⌘, never the Control key.** The owner: "Ctrl is pretty much reserved for linux/unix commands -
  the mac button is fine for MacOS." This replaces a first answer that fell back to ⌃.
- **D7 — Where macOS reserves ⌘+letter, the Mac key is ⌘⇧+letter.** That covers ⌘H, ⌘M, ⌘Q, ⌘W, ⌘N and ⌘T, so Pan is
  ⌘⇧H and Move is ⌘⇧M. Every such key is checked on a real Mac (S1).
- **D8 — Visitors get the Pythagoras preset, and a new account starts there.** Each preset is a layer over Mercator's
  AutoCAD-style base (D16), so the Pythagoras preset still has F3–F12 and the typed aliases.
- **D9 — Bare punctuation keys can be shortcuts, but only while no command prompts and no field has focus.**
  - These are keys such as `>`, `<`, `=` and `-`.
  - Letters and digits are never bare shortcuts: they type into the command line, as now.
  - During a prompt, punctuation types as now: `<` in `@10<45`, `-` in `-5,3`.
- **D10 — Ctrl+V pastes with a slight offset into the drawing the shapes came from, and at the exact coordinates into
  any other drawing.**
  - The offset is about 20 screen pixels at the current zoom, rounded to a round drawing distance (1, 2 or 5 × 10ⁿ
    units). Each further paste moves one step more.
  - "Paste at original coordinates" and "Paste at point" are separate commands, so they can be bound.
  - The owner's trade-off: the same Ctrl+V behaves differently in the same drawing and in another one.
- **D11 — While the command strip is hidden, a new message opens it briefly.** The strip shows the line, then hides
  again a few seconds after the last message.
- **D12 — The shortcuts are edited on an account settings page, `account/shortcuts`,** not in a dialog in the editor.
  The editor's menu links to it.
- **D12a — The style double-clicks follow the preset, and each user can rebind them.**
  - The Pythagoras preset uses Pythagoras' gestures: Shift+Ctrl+double click takes the shape's style as the drawing's
    *current properties*, so new shapes get it. Shift+double click applies the current properties to the shape. (They
    became the user's current style, not the drawing's header: D35 in §8.)
  - The AutoCAD preset keeps today's gestures: Ctrl+Shift+double click copies to the style clipboard, Ctrl+double
    click pastes.
  - Menus and help show the live gesture.
  - **History:** the first answer in the grilling was "follow the preset, not user-editable". The owner then asked for
    customizable gestures "if you can think of a good implementation". D28 is that implementation.
  - **Superseded the same day for the defaults:** §5.54's Ctrl+Shift+double click and Ctrl+double click were improvised
    (owner: "ctrl click double-click => pythagoras default is fine - i just made that up here and now"). So Pythagoras'
    two gestures are the default in **both** presets (§4.4). AutoCAD has no style gesture of its own; its way is the
    MATCHPROP command (`MA`), which Mercator has.

### Claude's (from the evidence; the owner may override)

- **D13 — A preset is data in code, and a user's customization is a diff over it.**
  - A user's state is `{ preset, changes[] }`. Each change is `{ command, kind: key | alias | gesture, op: add |
    remove, value }`.
  - Reset sets the preset and clears the changes.
  - A later improvement to a preset therefore reaches every user who never touched that row. VS Code's
    `keybindings.json` works the same way: user rules over defaults, and `-command` removes one.
- **D14 — Key identity**, which makes D5 and D6 true:
  - **Letters** match the letter the key types: Latin `e.key`, lowercased. Ctrl+Z is the key printed Z on AZERTY too,
    as native Windows and Mac programs do.
  - **On a layout that types no Latin letter**, a letter matches by `e.code` (`KeyZ`).
  - **Digits** match the physical key: `e.code` `Digit0`–`Digit9`, with the numeric keypad's digits counting the same.
    That way Ctrl+1 works on AZERTY.
  - **Punctuation** matches the character it types (`e.key`), and Shift is folded into the character. A `>` binding
    is Shift+`<` on Belgian AZERTY and Shift+`.` on US QWERTY, and the user records it as `>` either way.
  - **Named keys** (F1–F12, Delete, Insert, Home, End, PageUp, PageDown, arrows) match `e.key`.
  - **Modifiers** are stored as `Mod` (Ctrl on Windows and Linux, ⌘ on macOS), `Shift` and `Alt` (⌥ on a Mac).
  - **AltGr is typing, never a shortcut.** Belgian AZERTY types `@ # { } [ ] \ | ~ €` with it, and `@` starts a
    relative coordinate.
    - **The test, in order:** first `getModifierState('AltGraph')`. Firefox sets it and clears `ctrlKey` and `altKey`;
      Chrome sets all three. Failing that, on Windows only, `ctrlKey && altKey` with a printable non-letter `key`. Sources
      are in S3.
  - **Alt chords match `code`.** On a Mac, Option rewrites `key` to another character (S3).
- **D15 — Contexts.** Each command declares when its key acts:
  - **In a text field**, only the palette, the properties toggle and the function keys act. A field has no use for F3
    or F8, and AutoCAD's command line takes them for its toggles, so a surveyor typing coordinates can still turn ORTHO
    on. Every other key belongs to the field: Ctrl+C copies text there, not shapes.
  - **While a modal dialog is open**, no shortcut acts. Escape belongs to the dialog.
  - **"Idle"** (no command prompting, no field) is required by bare punctuation (D9), Pan and Select (D4), and the
    clipboard commands.
  - **Undo and redo** act during a command, as today.
- **D16 — The base layer is Mercator's current keys (F1).** It also holds the keys every preset shares: Ctrl+C/X/V, the
  new Ctrl+S "save now", which replaces the browser's Save page dialog, and the new Ctrl+O "My drawings". A preset
  overrides the base, and on a clash the preset wins. The tables are in §4.5.
- **D17 — A command can have several key chords and several aliases.** Redo already has two keys. Sequences such as
  VS Code's `Ctrl+K Ctrl+S` are out of scope.
- **D18 — Clashes:**
  - **A key used by another command in an overlapping context** shows "already used by X". The user chooses Replace,
    which moves it, or Cancel. AutoCAD's CUI and VS Code do the same.
  - **An alias** must not equal any command's id or another alias, because `CommandRegistry` throws (F2). The editor
    refuses it and names the owner.
  - **A command's id** always works when typed; it cannot be removed.
- **D19 — Keys a page cannot get are refused when recorded.** That covers browser-reserved keys (Ctrl+N/T/W and their
  Shift variants, Ctrl+Tab, Ctrl+PageUp and PageDown, Alt+F4) and macOS-reserved ⌘ keys. The recorder names the reason.
  The lists come from S1.
- **D20 — Keys that stay fixed:** Escape, Enter, Space and Tab inside prompts and fields, the arrow keys in
  suggestions, Shift+F10 and the ContextMenu key, and every mouse gesture except the double clicks (D28).
- **D21 — The keymap engine is pure TypeScript in `libs/mercator/core`, next to `CommandRegistry`.**
  - It parses and normalizes chords, matches them (D14), applies a preset and a diff, finds clashes, and holds the
    reserved lists and the display per platform and language.
  - It is unit-tested there.
  - The viewer keeps one dispatcher, which replaces `editKey`'s hard-coded branches, calls `runCommand(id)`, and builds
    `CommandRegistry` from the user's aliases.
- **D22 — Every place that shows a key reads the live keymap:** tooltips, the shape menu, the Draw and Modify menus,
  the tool palettes, the command palette, the drafting toggles and the help. Nothing stays hard-coded (F3).
- **D23 — Storage is the existing `MercatorUserSettings` document (F6)**, with two new members: `ShortcutPreset` and
  `ShortcutChanges`. They are written through the existing PUT, so no endpoint is added and the route snapshot and
  `CsrfSurfaceTests` do not move.
  - **The server validates what it stores:** command ids and values against strict patterns, and at most 500 changes.
  - **An unknown command id is kept**, so a newer client's change survives an older one. The client ignores ids it
    does not know.
  - **The account deletion** already removes the document.
  - **Since #822** it also holds `ToolPreset` and `ToolChanges`, and the two choices never change each other
    (`docs/mercator_tool_customization_PRD.md` D13, D24). The engine itself is `@mintplayer/keymap` (D27 there).
- **D24 — The settings document joins "Download my data"**, the shortcuts and the LINK default alike. It holds the
  user's own data, and the export leaves it out today (F6).
- **D25 — A visitor's keys are the Pythagoras preset with nothing stored.**
  - The editor's "Keyboard shortcuts…" menu item sends a visitor to sign in, with a return URL. A signed-in user goes
    to `account/shortcuts`, with a link back to the drawing.
  - The live keys show everywhere, so a visitor needs no settings page to learn them.
- **D26 — Superseded by S5 (2026-12-05): the settings page is a plain Angular component on the keymap engine**, built
  from ng-bootstrap components. It is mounted in Spark's account area with no ng-spark change. S5's evidence (§5, S5):
  - **No search or grouping:** `spark-po-form`'s AsDetail table has neither. It edits rows in place
    (`spark-po-form.component.html:164`, `track $index`), so an app cannot filter them from outside.
  - **The row type is blocked:** an AsDetail of a JSON-only row type does not resolve. The client
    (`spark-po-form.component.ts:661`) and the server (`SubQueryPruner.cs:119-165`, `GetEntityTypeByClrType`) both look
    a row type up by its CLR type, and a virtual type has none. Making it work is a generic change on both sides, for a
    page whose cells are almost all custom anyway.
  - **Clashes:** a cell renderer sees only its own row, so it cannot show D18's clashes between rows.

  The original proposal follows, for the record.
- **D26 (original) — The settings page is a Spark client object (#753), if S5 allows it.**
  - It is a JSON-only virtual type `MercatorShortcuts`: a Preset lookup (`TransientLookupReference`) and an AsDetail
    list of rows (command, keys, aliases).
  - The keys cell has a custom renderer that records a key, registered with `provideAttributeRenderers`.
  - The reset is a client custom action, and `onSave` PUTs to `/api/mercator/settings`.
  - This follows the rule to compose from Spark's existing blocks. If S5 finds the form unfit for about 150 rows, the
    page is a plain component on the same engine, and this decision says so.
- **D27 — The style-gesture fixes (B1):**
  - **Under Ctrl, a click toggles the selection and never makes a grip hot**, as §5.53 already states ("Ctrl toggles").
    With Shift alone a click on a grip still adds it to the pending-hot list.
  - **A double click that runs a style gesture clears any pending-hot grip its own clicks added.**
  - **A gesture's message goes through D11.**
- **D28 — A double click with modifiers is one more kind of binding** (D12a), stored and reset like a key.
  - **What can be bound:** a double click, with any set of `Mod`, `Shift` and `Alt`, or none, on a shape or on nothing.
    The value is written like a key: `Mod+Shift+DoubleClick`.
  - **What stays fixed** (D20):
    - single clicks, because Shift adds, Ctrl toggles and Alt takes a vertex: that is the selection's grammar (§5.53);
    - drags, the right click, the middle button and the wheel;
    - touch, because a finger has no modifiers (the Add and Remove toggles stand in for them).
  - **What a gesture can run:** a command that declares it takes the shape under the pointer, or nothing.
    - **#811** (`docs/mercator_style_editor_PRD.md` D6): `styleDialog` is gone with the Style dialog; `properties` took
      its place, and on a shape it selects that shape and opens the properties panel.
    - On a shape: `copyStyle`, `pasteStyle`, `takeCurrentProperties`, `applyCurrentProperties`, `styleDialog`,
      `toggleProperties` (AutoCAD opens Quick Properties on a double click).
    - On nothing: `zoomExtents`.
    - The rows of §4.3 say which.
  - **When:** only while no command runs. During a command a double click stays two picks, as now.
  - **The selection is left as it was before the first click.** The double click's two clicks still apply their
    selection rules as they arrive. A bound gesture then puts back the selection it found, so Shift, Ctrl and Alt behave
    alike. The rule today is that Ctrl's two toggles cancel out.
  - **Dispatch:** the canvas's `dblclick` listener (DV:2482) turns the event into a stroke with the key `doubleclick`.
    It looks the stroke up in the same keymap, and runs the command on the shape under the pointer.
  - **Recording:** the settings page's gesture cell is a small pad. The user double-clicks it with the modifiers held.
  - **Clashes and reserved gestures** work as for keys (D18, D19). A plain double click on nothing stays bound to
    `zoomExtents` unless the user rebinds it.
  - **Platforms:** on a Mac, `Mod` is ⌘, because ⌃+click is the Mac's right click. Alt+double click is allowed, and S1
    checks that no browser or desktop takes it (some Linux desktops move windows with Alt+drag).

## 4. Design

### 4.1 The keymap model (`libs/mercator/core/src/keymap.ts`)

```ts
type Platform = 'windows' | 'mac' | 'linux';
interface Stroke { mod: boolean; shift: boolean; alt: boolean; key: string } // key: 'z', 'digit1', '>', 'f3', 'delete', 'doubleclick'
interface Binding { command: string; kind: 'key' | 'alias' | 'gesture'; value: string } // 'Mod+Shift+M', 'PL', 'Shift+DoubleClick'
interface Preset { id: 'autocad' | 'pythagoras'; bindings: readonly Binding[] }
interface UserKeymap { preset: Preset['id']; changes: readonly { op: 'add' | 'remove' } & Binding[] }
```

- `resolve(base, preset, user, platform)` gives the effective bindings.
  1. It starts from the base, and the preset replaces the base's bindings for each command and key it names.
  2. It applies the user's diff.
  3. It maps keys for the platform: `Mod` becomes ⌘ on a Mac, and D7's ⌘ keys get ⇧.
- `strokeOf(event, platform)` normalizes a `KeyboardEvent` by D14. AltGr gives `null`.
- `match(stroke, context)` gives the command id, or nothing.
- `clashes(bindings)` lists the conflicts of D18.
- `label(binding, platform, language)` gives the display text: `Ctrl+Shift+M`, `⌘⇧M`, `Maj` in French where Windows
  labels it so.

### 4.1a The stored form

The engine (M2) and the server's validation (M6) share this grammar. Its tests use the same examples on both sides.

- **A key** is written as optional modifiers in this fixed order, then one key token: `Mod+`, `Shift+`, `Alt+`.
  - **A letter:** `A`–`Z`, stored uppercase, matched without regard to case.
  - **A digit:** `Digit0`–`Digit9` (D14). The numeric keypad's digits match the same.
  - **A function key:** `F1`–`F12`.
  - **A named key:** `Delete`, `Insert`, `Home`, `End`, `PageUp`, `PageDown`, `ArrowUp`, `ArrowDown`, `ArrowLeft`,
    `ArrowRight`, `Backspace`.
  - **A punctuation character:** one printable character that is not a letter, a digit or white space, such as `>`,
    `-` or `+`. Shift is part of the character, so it is never written before one. `Mod++` is Ctrl with the `+` key.
  - **Never stored:** Escape, Enter, Space and Tab (D20).
  - **A bare key**, with no `Mod` and no `Alt`, may only be a function key, a named key or punctuation (D9). A letter
    or digit with only Shift types into the command line, so it is refused too.
- **A gesture** is `[Mod+][Shift+][Alt+]DoubleClick`.
- **An alias** matches `^[A-Z][A-Z0-9]{0,15}$`. It starts with a letter, so it cannot be mistaken for a coordinate.
- **A command id** matches `^[a-z][A-Za-z0-9]{0,47}$`, as the registry's ids do (`zoomExtents`, `circle2p`). An id the
  client does not know is kept and ignored.
- **The preset** is `autocad` or `pythagoras`. An absent preset is `pythagoras` (D8).
- **The changes:** at most 500. Each is `{ command, kind: "key" | "alias" | "gesture", op: "add" | "remove", value }`.

### 4.2 Dispatch

- **One `document` keydown listener in the viewer replaces `editKey`'s branches.** It turns the event into a stroke,
  checks D15's context, then `preventDefault` and `runCommand(id)`.
- **`measureKey`'s Enter, Escape and Space stay as they are** (D20).
- **The command line's steer still takes printable keys.** The dispatcher runs first, and handles a bare punctuation
  key only when D9's idle rule holds, before the steer can see it.

### 4.3 Commands added to the registry

Each is a page command in `VIEWER_COMMANDS`, handled in `runCommand`'s switch, so it also shows in the palette.

| Id | Does | Lease |
|---|---|---|
| `pan`, `select` | Switch the pointer's tool; idle only (D4) | — |
| `selectAll` | Select All (today's Ctrl+A) | — |
| `toggleGroups` | Groups select whole (today's Ctrl+Shift+A) | — |
| `toggleProperties` | Today's Ctrl+1 | — |
| `palette` | Opens the command palette | — |
| `commandLine` | Shows or hides the command strip | — |
| `styleDialog` | Style… for the selection | edit |
| `copyStyle`, `pasteStyle` | Copy style from the one selected shape, or from the gesture's shape; paste onto the selection, or onto the gesture's shape (Pythagoras' Ctrl+Shift+C/V) | paste: edit |
| `takeCurrentProperties`, `applyCurrentProperties` | The shape's style becomes the current properties; the current properties go onto the shape (Pythagoras' gestures, §4.4) | apply: edit |
| `clipboardCopy`, `clipboardCut`, `clipboardPaste` | The shape clipboard (D1, D10) | cut, paste: edit |
| `clipboardCopyBase` | Copy with a base point (AutoCAD's Ctrl+Shift+C) | — |
| `pasteOriginal`, `pasteAtPoint` | Paste at the exact coordinates; paste at a picked point | edit |
| `duplicate` | Copy and paste with D10's offset, leaving the clipboard alone (Pythagoras' Ctrl+D) | edit |
| `saveNow` | Saves at once (`editSession.saveNow()`) | edit |
| `openLibrary` | Goes to My drawings | — |
| `repeat` | Repeats the last command (AutoCAD's Ctrl+J and Ctrl+M) | as the command |
| `toggleOsnap`, `toggleLink`, `toggleGrid`, `toggleOrtho`, `toggleSnap`, `togglePolar`, `toggleOtrack`, `toggleDyn` | The drafting toggles (`setAid`) | — |

### 4.4 Gestures per preset (D12a, D28)

These are the defaults, in the base layer, so both presets have them (D12a). A user can rebind each one, or add another
(D28).

| Gesture | Both presets |
|---|---|
| Ctrl+Shift+double click on a shape | `takeCurrentProperties` |
| Shift+double click on a shape | `applyCurrentProperties` |
| Ctrl+double click on a shape | — (today's Paste style gesture goes; Ctrl's two clicks toggle the shape twice) |
| Double click on nothing | `zoomExtents` |

The style clipboard stays, reached through the shape menu and the keys: Pythagoras' Ctrl+Shift+C and Ctrl+Shift+V
(§4.5).

- **Shift+double click zooms to extents today** only because the listener checks Ctrl alone. With D28 an unbound
  gesture does nothing, except a plain double click, which falls back to `zoomExtents`.
- **The two new commands:**
  - `takeCurrentProperties` takes the shape's style as the user's current style: what new shapes get, and what the
    properties panel shows with nothing selected. The drawing's header stays as it is (D35, §8).
  - `applyCurrentProperties` writes them onto the shape, as one undo step.
- Both join §4.3's table.

### 4.5 The preset tables (S4 checked them against Pythagoras' help; built as data in `keymap-presets.ts`, M2)

`Mod` is Ctrl, or ⌘ on a Mac. A dash means "no key". *Base* is what both presets inherit unless a column overrides it.

| Command | Base (today's, AutoCAD-style) | AutoCAD preset | Pythagoras preset |
|---|---|---|---|
| palette | Mod+K | | **Mod+Shift+K** (Ctrl+K is Kleur; owner: good. Mod+Shift+P was the first choice, but Firefox reserves Ctrl+Shift+P, S1) |
| toggleProperties | Mod+1 | | |
| styleDialog | — | | **Mod+K** (Kleur; owner: good). Gone since #811: Mod+K runs `properties` (`docs/mercator_style_editor_PRD.md` D6) |
| selectAll | Mod+A | | |
| undo | Mod+Z | | |
| redo | Mod+Y, Mod+Shift+Z | | + **Mod+E** (Pythagoras' menu says Ctrl+E, its undo history Ctrl+Y: both work) |
| toggleGroups | Mod+Shift+A | + **Mod+H** (PICKSTYLE) | |
| erase | Delete | | |
| clipboardCopy, Cut, Paste | Mod+C, Mod+X, Mod+V | | |
| clipboardCopyBase | — | **Mod+Shift+C** | |
| copyStyle, pasteStyle | — | | **Mod+Shift+C**, **Mod+Shift+V** |
| pan | — (alias P) | | **Mod+H** (D3; ⌘⇧H on a Mac) |
| move | — (alias M) | | **Mod+M** (⌘⇧M on a Mac) |
| rotate | — (alias RO) | | **Mod+R** |
| duplicate | — | | **Mod+D** |
| layers | — (alias LA) | | **Mod+L** |
| quickSelect | — (alias QSELECT) | | **Mod+F** (Zoek…; S4) |
| repeat | — | **Mod+J**, **Mod+M** | |
| commandLine | — | **Mod+9** | |
| saveNow | Mod+S | | |
| openLibrary | Mod+O | | |
| toggleOsnap | F3 | + **Mod+F** | |
| toggleLink | F4 | | |
| toggleGrid | F7 | + **Mod+G** | |
| toggleOrtho | F8 | + **Mod+L** | |
| toggleSnap | F9 | + **Mod+B** | |
| togglePolar | F10 | + **Mod+U** | |
| toggleOtrack | F11 | | |
| toggleDyn | F12 | | |
| zoomIn, zoomOut | — | | **`>`**, **`<`** (bare, D9) |
| zoomExtents | — (alias ZE) | | **`-`** (bare, Vul venster) |

**Aliases:**
- The base keeps today's AutoCAD aliases, from the registry.
- The new `pan` command carries alias P in the registry, so both presets have it. No command uses P (M2's report).
- The AutoCAD preset adds the AutoCAD names COPYCLIP, CUTCLIP, PASTECLIP, PASTEORIG and COPYBASE.
- **The stored form writes digits as `Digit1`.** The table's `Mod+1` is shorthand for `Mod+Digit1`.
- The Pythagoras preset adds none, because Pythagoras has no typed aliases.

**Left out on purpose:**
- Pythagoras' Ctrl+G (find same), Ctrl+T, Ctrl+I, `=` (actual size), Shift+S/W/V/R and Ctrl+P (print): Mercator has
  nothing to run for them.
- Ctrl+N/W/Q: no page can get them.
- AutoCAD's Ctrl+0, Ctrl+2–8, Ctrl+E/D/I/R/T/W and Ctrl+Shift+V (paste as block): no Mercator equivalent.

### 4.6 The shape clipboard (D1, D10; S2 settled the open points: D29–D34)

- **Copy** takes the selection's entities from the worker as they are stored, at full precision. It also takes what
  they need in another drawing: their layers, linetypes and the style rows they refer to. It records the source
  drawing's key and CRS, and the selection's extents.
- **Paste** writes them as one command, so one undo step, and saves. The pasted shapes become the selection, and the
  strip says how many were pasted (D11).
  - A layer or linetype the target drawing lacks is created. One with the same name is used as it is, as AutoCAD does.
  - Links among the pasted shapes are kept. Links to shapes left behind are dropped, because the copies are detached.
- **The offset (D10)** applies only when the target drawing is the source. Repeated pastes step it on. The step resets
  when something new is copied.
- **Cut** copies, then erases, as one undo step.
- **S2 settled the open points on 2026-12-05 (D29–D34).** The spike read code and documentation only; points marked
  *inferred* were not run.

**D29 — The clipboard lives in the app: IndexedDB, shared across tabs with a `BroadcastChannel`.** The system clipboard
gets only a marker.
- **Copy and cut** (from any key, the menu or the palette):
  - The worker builds the payload and writes it to IndexedDB itself, under the key `current`, with its id, the source
    drawing's key, the CRS, the count and the extents.
  - The worker posts only that metadata to the page, so tens of MB never cross the worker boundary.
  - The page announces `{ id, count }` on `BroadcastChannel('mercator-clipboard')`, so every tab can enable Paste.
  - *Added 2026-12-14:* the copied shapes belong to the account. A sign-out or another account empties them, with the
    drawing caches (main PRD §5.26), and the channel says `null`, so every tab disables Paste.
- **When the browser's own `copy` or `cut` event fired** (Ctrl/⌘+C or X, outside a text field), Mercator also writes a
  marker to the system clipboard:
  - `text/plain` "Mercator: n shapes";
  - `application/x-mercator-ref` holding the id.
- **Paste** reads IndexedDB.
  - When the browser's own `paste` event fires, its marker must match. Otherwise the user copied something else since,
    and the strip says "the clipboard holds something else" (D11).
  - A rebound key or a menu raises no `paste` event, so it pastes from IndexedDB without that check.
  - The dispatcher therefore does not `preventDefault` the native paste key, so that the event still fires.
- **Why this design:**
  - No permission prompt. `clipboard.read` prompts in Chromium and shows a popup in Firefox and Safari.
  - No size ceiling.
  - The same in Chrome, Firefox and Safari. Chromium's `web ` custom formats are Chromium-only.
  - It works with a rebound key, which D2 requires.
  - **The cost:** no pasting into another browser, profile or program, and no pasting from one. A plain-text DXF
    form for other programs is left for later.
- **Sources:** MDN on `Clipboard.read` and `ClipboardEvent.clipboardData`; Chrome's blog post "Web custom formats for
  the Async Clipboard API"; caniuse `ClipboardItem.supports`.

**D30 — Paste reuses COPY's write path in the worker** (`view.worker.ts:600-641`), not `draw`.
- A `Draft` (`libs/mercator/cad/src/edits.ts:142`) carries only the nine plain drawing-tool shapes, with no layer,
  style or xdata.
- The path:
  1. `builder.detached(records, handles)` with new handles from `view.seed`;
  2. a translation through `transformEntity`;
  3. `newEntitiesCommand`, then `placeNew`;
  4. `withAppId`, plus the table additions;
  5. `recorded`, then `applyEdit`.
- All of it is one `Command`, so one undo step.
- **New worker messages:**
  - `copyShapes`, answered by `shapesCopied`;
  - `cutShapes`, which copies and erases in one command;
  - `pasteShapes`, answered by `edited` and `shapesPasted { handles, count, skipped }`.
- **`duplicate`** does copy and paste in one message, and leaves the clipboard alone.
- **The page decides the offset**, because it knows the zoom (D10): `pasteOffset(pixelSize)` in `libs/mercator/core`.
- **Paste, cut and duplicate check the lease** (`editSession.editing`), as every writer does (DV:945, :965). Copy does
  not need it.

**D31 — Head references are mapped by name, and missing tables are created.**
- A pasted record names its layer, linetype, text style, dimension style and block by handle (`{"$h": …}`), and a
  handle means nothing in another drawing. Every head reference is therefore rewritten by name before decoding.
  - *Inferred:* an unmapped reference decodes to a dangling stub, or silently to another layer.
- **A name the target lacks is created from the source's record**, so the layer keeps its colour, linetype and
  lineweight.
  - `layerAddCommand` (`layer-add.ts:28`) copies layer 0 today, so it gets a variant that takes a record.
  - Linetypes and text styles need new table-add commands, written alike.
- **A name the target has is used as it is**, case-insensitively, as `layerNameRefusal` compares (`layer-add.ts:14`).
- Within the same drawing the handles stay.

**D32 — What is not copied in this version:**
- images and underlays (their definitions live outside the records);
- group membership (pasted shapes are in no group);
- an insert whose block the target lacks by name;
- a dimension whose dimension style or anonymous block the target lacks. Without them its reference would be lost
  rather than mapped. No command creates a dimension style or a
  block yet.

The strip says "n of m shapes copied", and names what was left out. A layer copied into another drawing
(`layerCopyCommand`, M5a) keeps its colour, linetype, lineweight and on/off state. It arrives thawed and unlocked, so the
pasted shapes can be seen and edited.

**D33 — Links among the pasted shapes are kept; the rest are dropped.** This is a pure function `relinkCopies` in
`libs/mercator/snap/src/nodes.ts`, over the `MERCATOR` xdata (`nodes.ts:73-105`):
- **A junction (`J…`)** named by two or more pasted vertices is kept, under a new `J<handle>`. Kept under its old name,
  it would join the copies to the originals in the same drawing.
- **A junction named by one pasted vertex** is dropped.
- **A survey point's node (`H…`)** is kept only if that point was pasted too, and then names its new handle.
- **Stored node points** move with the offset.
- **The `MERCATOR` APPID** is registered in the same command.
- COPY today drops every link (`detachVertices`, VW:621). That remains its behaviour.

**D34 — Size and CRS.**
- **No cap,** as `mercator_PRD.md` D33 sets none.
  - The estimate is 15–40 MB of payload for 100 000 entities. It is not measured: M5 measures it.
  - A progress line shows while it works, and the page never blocks.
  - **A large paste may exceed the server's 32 MiB operation batch**, so the save splits its batch. The single undo
    step is unaffected.
  - **Select All copies only what is drawn as vectors** (`SelectionSet.all`, `selection.ts:130`), and the message says
    so.
- **A paste into a drawing in another CRS is refused,** with both CRSs named. Transforming points
  (`libs/mercator/core` `transformPoint`, proj4) does not keep arcs, text or hatches true. A drawing with no CRS
  pastes with a warning.

### 4.7 The settings page

- **`KeymapService`** (`ClientApp/src/app/keymap/`) is shared by the page (M7) and the editor (M3):
  - it loads the settings (GET `/api/mercator/settings` for a signed-in user; the default preset for a visitor, and again
    after a sign-in or sign-out);
  - it resolves the `Keymap` for the platform it detects, with M2's `resolve`;
  - it saves (PUT), and announces the save on `BroadcastChannel('mercator-settings')`, so every open editor reloads.
- **The command catalogue:** `VIEWER_COMMANDS` moves to its own module, `viewer/viewer-commands.ts`, so the page can
  list the commands without loading the viewer.
- **Route `account/shortcuts`**, mounted by a Mercator `SparkAuthRoutesFeature` beside `withAccount()` (F7), with a
  link on the account overview. A visitor is sent to sign in (D25).
- **The content, from top to bottom:**
  - the preset in use, with "Reset to AutoCAD" and "Reset to Pythagoras" (a confirmation, then the diff is gone);
  - a search box that filters by command name, alias or key;
  - the rows, grouped as the registry groups commands (draw, modify, survey, annotate, measure, view, edit), each with
    its keys and aliases.
- **A key cell records:**
  1. Focus the cell and press the key. It shows live, by D14 and the platform.
  2. Escape cancels and Backspace clears.
  3. D18's clashes and D19's refusals show at once.
- **A gesture cell** (D28) is a small pad. The user double-clicks it with the modifiers held, and it shows the gesture
  as `Ctrl+Shift+double click` (`⌘⇧ double click` on a Mac).
- **A row changed from its preset** is marked and has its own "reset this row".
- **Saving** PUTs the diff. The editor reads the keymap when it opens, and again after a save in another tab: the live
  channel's settings change, or a `storage` event.
- **Translations** in en, fr and nl, for the page, the key names and the new commands, in
  `apps/Mercator/Mercator/App_Data/translations.json`. Mercator has no translations golden
  (`SparkTranslationLayersTests.cs:35-37` covers QnA and CodeCoverage only [A]); confirm that before relying on it.

### 4.8 The command strip flash (D11)

- **A message that arrives while the strip is hidden opens it.** The strip does not take focus, so typing still goes
  where it went.
- **It hides about 4 s after the last message.** A pointer over it, or focus in its field, keeps it open. Opening it
  this way counts as "not opened by the user" (§5.54's rule).
- **A burst of messages** resets the one timer; nothing stacks.

## 5. Spikes

Each spike ends with its findings written into this file, with their evidence. **S4 is the owner's**: they offered to
check Pythagoras' defaults.

- **S1, S3 and S6 — Closed 2026-12-05.** Every claim was checked against source code or official documentation. The full
  findings, with URLs, were in the session scratchpad (`761-s1-s3-s6.md`). The engine's D19 lists:

  | Platform | Never reaches a page: refused by the recorder, never in a preset |
  |---|---|
  | Windows, Linux (Chromium, Edge) | Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+Shift+N, Ctrl+Shift+T, Ctrl+Shift+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+PageUp, Ctrl+PageDown, Alt+F4 |
  | Windows, Linux (Firefox) | the above, plus Ctrl+Shift+P, Ctrl+Shift+Q (Windows), Ctrl+Q (Linux) |
  | macOS (Chrome; Safari unverified) | ⌘N, ⌘T, ⌘W, ⌘Q, ⌘⇧N, ⌘⇧T, ⌘⇧W, ⌘⇧[, ⌘⇧], ⌘H, ⌘M, ⌘⇧Q, ⌘Tab, ⌘Space, ⌘\`, ⌘⇧3, ⌘⇧4, ⌘⇧5, ⌥⌘Esc; Firefox also ⌘⇧P |

  - **Chromium:** `kReservedCommandIds` (`accelerator_table.cc`). An installed PWA reserves none.
  - **Firefox:** `reserved="true"` in its key sets.
  - **macOS:** Apple's "Mac keyboard shortcuts". ⌘H and ⌘M are app-menu items a page might be able to take; that was
    inferred and not verified, so D7's ⌘⇧ form stays. ⌘⇧H and ⌘⇧M reach the page in Chrome.
  - **Ctrl+1–9 and ⌘1–9 are not reserved** (`IDC_SELECT_TAB_*`), so Mod+1 (properties) and Mod+9 (command line) work.
    Safari was not verified. If it takes ⌘1, the fallback is ⌘⇧1, avoiding ⌘⇧3/4/5, which are screenshots.
  - **Every other preset key in §4.5 reaches a page** (Mod+D/R/L/F/K/E/J/G/B/U/S/O/P and their Shift forms). A key the
    browser would act on (Mod+R reloads, Mod+D bookmarks) is `preventDefault`ed only when it is bound.
  - **S3, layouts:** on Belgian AZERTY the digit key types `&` and with Shift `1`; its `code` is always `Digit1`. The
    `<`/`>` key is the ISO key (`IntlBackslash`), and its character matches by D14. AltGr is as D14 now says.
  - **S6, AutoCAD:**
    - The 2025 key table is verified against Autodesk's page.
    - Of the acad.pgp aliases, only C, E, LA and A are verified; Autodesk's full list answered 403. Mercator's base
      aliases are already in use, and the AutoCAD preset adds AutoCAD command names (COPYCLIP, CUTCLIP, PASTECLIP,
      PASTEORIG, COPYBASE) and P (PAN).
    - **AutoCAD for Mac** puts Properties on ⌘5 (Ctrl+1 too) and the command line on ⌘3; ⌘1 there is Tool Sets. Mercator
      keeps Mod+1 and Mod+9 on every platform (D6), and a Mac AutoCAD user can rebind them.
  - **No Mac was available.** The macOS rows ship marked unverified (D6, D7).
  - The original questions follow.
- **S1 (original question) — Which keys reach the page?** A dev-only lab page, `lab/keys` (dev-only by `mercator_PRD.md` D31), logs every
  keydown with `key`, `code` and the modifiers, and whether `preventDefault` stopped the browser's action.
  - **Browsers:** Chrome, Edge and Firefox on Windows.
  - **macOS:** the owner has no Mac (2026-12-05). The macOS list, D7's ⌘⇧ keys included, ships from Apple's and the
    browsers' documentation. The engine marks it unverified, and so does the settings page on a Mac.
  - **Sources first:** Chromium's reserved commands (`IsReservedCommandOrKey`), Firefox's reserved keys, and Apple's
    list of macOS shortcuts. The lab page is for the owner to confirm the Windows rows by hand. Playwright cannot do it:
    its key events go straight to the page and skip the browser's own shortcuts.
  - **The keys:** every Mod, Mod+Shift and Alt letter and digit, F1–F12, and the D7 ⌘⇧ keys.
  - **Output:** D19's reserved lists in the engine.
- **S2 — Closed 2026-12-05:** §4.6, D29–D34. The full findings were in the session scratchpad
  (`761-s2-clipboard.md`); their conclusions are in §4.6. The original question follows.
- **S2 (original question) — The shape clipboard.**
  - **Measure first:** the system clipboard against an in-app one shared across tabs, and the payload format and its
    size at 1, 1 000 and 100 000 entities.
  - **Then settle:** the CRS rule, layer and linetype creation, and whether to offer a plain-text form.
  - **Output:** §4.6 filled in, and the worker messages named.
- **S3 — Layouts.**
  - **On the S1 page:** Windows Belgian AZERTY, US QWERTY, and a Mac Belgian layout if available.
  - **Check:** D14's rules for letters, digits, punctuation and AltGr, `navigator.keyboard.getLayoutMap()` for labels
    (Chromium only, so the recorder keeps the event's `key` as the fallback), and the numeric keypad.
- **S4 — Pythagoras' open points. Closed 2026-12-05.**
  - **Mod+K for the Style dialog, and the palette on Mod+Shift+P:** the owner agrees.
  - **The gestures:** Pythagoras' defaults, in both presets (D12a).
  - **Redo:** the menu says Ctrl+E and the undo history Ctrl+Y. The preset binds both, so which one is live does not
    matter. Checking it would mean pressing keys in the owner's open drawings.
  - **Ctrl+V:** the help topic "Kopieer en Plak" (`Manuals/copy_and_pastethe_copy_and_paste_operations_(in_th.htm`)
    says "the system knows where to place the rectangle because the coordinates remain the same in both drawings". So it
    pastes at the same coordinates, in the user coordinate system, which agrees with D10. The topic mentions no offset.
  - **"Plak speciaal"** (`paste_spetial.htm`) scales, mirrors or fits a sketch on point numbers. It is out of scope.
  - **Dupliceer** has no help topic. Mercator's `duplicate` is defined by §4.3.
  - **The Venster menu:** the string scan found only Ctrl+I (Weergaveopties), which Mercator has no equivalent for.
- **S5 — Closed 2026-12-05: a plain component** (D26, superseded).
  - **The account area takes it as it is.** `SparkAuthRoutesFeature` is exported, so Mercator passes a literal
    `{ paths: {}, children: [account/shortcuts], accountLinks: [...] }` to `sparkAuthRoutes(...)` beside `withAccount()`,
    as `withConnectedAgents` does (`spark-auth-routes.ts:346`).
  - **The overview** shows the merged `accountLinks`, so a separate app provider of `SPARK_ACCOUNT_OVERVIEW_LINKS`
    would be shadowed. Use the feature's list.
  - **The way back to the drawing** is `?returnUrl=`, checked by `sanitizeReturnUrl` (`auth/models/src/return-url.ts:15-30`).
    `signInReturnUrl` drops the rest of the query, so a nested return URL is lost across a sign-in. The page then
    falls back to `/`.
  - The full findings were in the session scratchpad (`761-s5-settings-page.md`); their conclusions are above.
  - The original question follows.
- **S5 (original question) — The settings page on a client object.**
  - **The form:** can `spark-po-form` show about 150 AsDetail rows with a custom key-recording renderer, filter them,
    and stay responsive? Measure with the real command list.
  - **The account area:** can an app's `SparkAuthRoutesFeature` add `account/shortcuts` and its overview link without
    an ng-spark change? If it needs one, that change is generic and lands in ng-spark.
  - **Output:** D26 confirmed or replaced.
- **S6 — AutoCAD's tables.**
  - **Check:** the alias list against Autodesk's shipped `acad.pgp` and the key table against the 2025 shortcut guide.
    Only four aliases are verified so far.
  - **Output:** the AutoCAD column, with sources.

## 6. Plan

TDD: a red test first for every behaviour. By the owner's Mercator rule
(`feedback_mercator_subagents_worktrees_allowed`):

- Agents write each milestone's code and tests, and run only their own unit-test files.
- The main thread merges, then runs the Nx app build and the E2E once, at the end.
- Shared files (`translations.json`, the viewer, this PRD) are written by one agent at a time, or in the main thread.

| # | Milestone | Depends on | Red tests first | Status (2026-12-05) |
|---|---|---|---|---|
| M0 | Spikes S1, S2, S3, S5, S6; S4 by the owner | — | — | Done: all six closed (§5) |
| M1 | B1 + B3: Ctrl never makes a grip hot, the gesture clears its pending-hot grips, the strip flashes | — | E2E, each red on master (the owner asked for them, 2026-12-05): Ctrl+double click pastes onto a line's midpoint grip, onto its endpoint, and onto a survey POINT; Ctrl+Shift+double click copies from a POINT; Ctrl+click on a grip toggles the shape and heats nothing; the strip shows "Style copied from LINE" while it was hidden, then hides | Done (`0f5a7b9ec`). Since M4 the style tests bind Ctrl and Ctrl+Shift double click through the settings API first: §4.4 binds neither by default |
| M2 | The keymap engine in `libs/mercator/core` (§4.1) | S1, S3 | Unit: D14 for each layout's events (B2's Ctrl+`&` on `Digit1`), AltGr, Mac mapping and D7, preset over base, diff, clashes, reserved keys, labels | Done (`9c1224f3d`, `2db4e6372`, `421e8ef4e`) |
| M3 | §4.3's commands, the dispatcher (§4.2), aliases from the keymap, every key shown live (D22) | M2 | Unit: the contexts of D15; E2E: Ctrl+H switches to Pan and does nothing during LINE; `-` zooms to extents when idle and types during a prompt | Done (`4b6c22080`), with M4 |
| M4 | The two presets as data (§4.5) and the gestures per preset (§4.4) | M2, S4, S6 | Unit: both presets resolve with no clash. E2E: M1's grip tests carried over to the new gestures. Shift+Ctrl+double click takes the style as current properties, and Shift+double click applies them, both on a grip, on a POINT and off grips. A user who rebinds Ctrl+double click to `pasteStyle` gets today's paste back. The selection ends as it was before the gesture (D28) | Done (`4b6c22080`); the current style that new shapes take is D35 (`1309ff15c`) |
| M5 | The shape clipboard: copy, cut, paste, paste at original coordinates, paste at point, duplicate, copy with base point (§4.6) | S2, M3 | Worker unit tests: payload, layer creation, link dropping, offset steps; E2E: copy in one drawing, paste in another at the same coordinates, paste in the same one with the offset | Done: M5a `941be30c8` (cad), M5b `8ce953bde` (snap), M5c `73d0bc2be` + `c27cb527b` (worker and viewer) |
| M6 | Storage: `MercatorUserSettings` members, PUT validation, "Download my data" (D23, D24) | — | Server unit tests: PUT merge, validation refusals, deletion, export | Done (`cc19777a0`) |
| M7 | The settings page `account/shortcuts` (§4.7), the overview link, the editor's menu item, translations en/fr/nl | M2, M6, S5 | E2E: reset to AutoCAD, rebind Move to Mod+Shift+M, rebind Paste style to Alt+double click, the clash prompt, the editor uses it after a reload; a visitor sees Pythagoras keys | Done (`39233d26f`; the editor's button came with M3). The visitor test checks that a visitor is sent to sign in |
| M8 | Docs: pointers in `mercator_PRD.md` §5.39/§5.53/§5.54, the command strip's help dialog, this file's log; then the one build and test run | all | — | Done (`b82f81817`, `4f70c9325`). The help dialog lists only fixed keys (D20), so it is unchanged. The local runs are in §8 |

**Bugs in scope:**
- **B1:** the style gestures (F5).
- **B2:** Ctrl+1 on AZERTY (F4), fixed by M2 and M3.
- **B3:** messages are silent while the strip is hidden (F5.2). D11 and M1 fix it.

## 7. Out of scope

- Key sequences, D17.
- Remapping single clicks, drags, the right click, the middle button, the wheel and touch gestures (D28 keeps them
  fixed).
- Keyboard Lock.
- Shortcuts for visitors stored in the browser: the owner wants one fixed default for them.
- Moving the drafting toggles' on/off state to the account. `mercator_PRD.md` l.5405 leaves it open.
- Pythagoras' selection filters by held letters, its digit fractions, and its Space toggling Select and the last tool.
  Each is a feature, not a key.

## 8. Log

- 2026-12-05:
  - Three investigators: the keyboard inventory, settings storage, and the AutoCAD/Pythagoras/browser research.
  - B1's cause found by reading the code.
  - Grilled with the owner: D1–D12a.
  - This file written. Branch `feat/761-mercator-shortcuts`.
  - The owner then asked for customizable gestures, "if you can think of a good implementation": D28.
  - The owner agreed to Mod+K for the Style dialog. They chose Pythagoras' gestures as the default for both presets,
    because §5.54's were improvised. They have no Mac, so the macOS list is from documentation. S4 closed from the
    Pythagoras help.
  - S2, S5, S1, S3 and S6 closed.
    - The clipboard lives in the app (D29–D34).
    - The settings page is a plain component (D26).
    - The Pythagoras preset's palette moves to Mod+Shift+K, because Firefox reserves Ctrl+Shift+P.
  - M1 merged (`0f5a7b9ec`), and M5b merged (`8ce953bde`). The agents' worktrees start from master, not from this
    branch, so later briefs say to reset the worktree onto `feat/761-mercator-shortcuts` first.
- 2026-12-05 (M3 and M4):
  - **M3, the dispatcher:** one capture-phase `keydown` listener on the document (`editKey`, built on `keymap-dispatch.ts`)
    turns the event into a stroke, matches it with the context of D15 (`typing`, `prompting` = a tool or a zoom window,
    `modal` = a dialog or the palette), and runs `runCommand(id)`. `preventDefault` only for a match. The capture phase
    lets it decide before the command line's and the dynamic input's steer of printable keys, which now skip a
    `defaultPrevented` key.
  - **Every §4.3 command exists**, all 8 drafting toggles included (`setAid` was already the status bar's state), so none
    was dropped or renamed. `pan` carries the alias P in the registry. The toggles and the keys that change a mode run
    quietly: no name on the strip, so a toggle does not open a hidden strip (D11).
  - **Typed aliases** resolve through the keymap (`commandOfTyped`): an id, or an alias of the base, the preset or the user's
    own. `CommandRegistry` and its duplicate check are untouched. A removed alias no longer works; an id always does.
  - **The native clipboard events and Mod+C/X/V:** the dispatcher leaves the browser's own chord alone
    (`isNativeClipboardKey`): no command and no `preventDefault`. The `copy`, `cut` and `paste` events then reach
    ShapeClipboardService, which calls the same methods and also writes and checks the system clipboard's marker (§4.6,
    D29). Running the command on the keydown as well would act twice, and its `preventDefault` would stop the event. A
    rebound key raises no event, so the dispatcher runs the command itself.
  - **Keys shown live (D22):** the group-selection, Select, Pan, command-line, zoom-extents, undo and redo tooltips, the shape
    menu's Copy and Paste style, the drafting toggles and the palette (a new key column) read `label(binding, platform,
    language)` from the keymap. "Keyboard shortcuts…" is a button of the editor's bar, a router navigation to
    `/account/shortcuts?returnUrl=<url>` that keeps `?lang` and the fragment. A visitor reaches sign-in through the route's guard.
  - **M4, gestures:** the `dblclick` listener asks `commandOfGesture` (the keymap's gestures, by the modifiers and by
    shape or nothing, with the plain double click on nothing falling back to zoom extents). The selection before the click
    sequence (taken on the first `mousedown`) is put back, and the pending hot grips are cleared (D27). The one list of
    gesture-capable commands is `GESTURE_COMMANDS` in `keymap-presets.ts`, which the shortcuts page uses too.
  - **Current properties are the page's, not the drawing's header:** `takeCurrentProperties` keeps the shape's style
    (`styleOf`) in a slot of its own, apart from the style clipboard, and `applyCurrentProperties` writes it onto the
    shape as one undo step. The `$CLAYER`, `$CECOLOR`… header is not set.
  - **D35 (owner, 2026-12-05): the current properties are a per-user current style, not the drawing's header.**
    - The question: D12a's "so new shapes get it" needs writable current properties, and Mercator had none. The panel
      showed the header's read-only, and new shapes took only `$CLAYER`, with everything else ByLayer.
    - Why not the header: it is not a handle record, and travels only as the save batch's `head` op, which carries the
      handle seed alone. An undoable, saved header edit would be a new kind of edit in a production app's save path.
    - The owner chose the per-user style over writing the header, and over leaving it as a second style clipboard.
    - **What it does:**
      - The `draw` request carries the style, and the worker applies it to the new shapes before they are encoded
        (`inCurrentStyle`, `libs/mercator/snap/src/properties.ts`): the style's layer when the drawing has it, else the
        header's; its colour, linetype, lineweight and the rest as `applyProperties` takes them.
      - The properties panel with nothing selected shows the style over the header (`currentProperties(header, current)`).
      - It is the user's for the visit and ends on a reload. The header is untouched.
    - Tests: `properties.test.ts` (3 cases); E2E `A_line_drawn_after_Ctrl_Shift_double_click_takes_the_current_properties`.
  - **D15 amended (Claude, from M3's report):** function keys act while a text field has the focus. The dispatcher had
    stopped F3 and F8 from toggling in the command line, where a surveyor types coordinates.
  - E2E tests for the above are in `MercatorDraftingTests`; M1's gesture tests bind Ctrl and Ctrl+Shift double click through
    the settings API, as D28 says, since §4.4 binds neither by default. They were not run here.
- 2026-12-05 (the other milestones, the fixes from reviewing them, M8):
  - **M2, the engine** (`keymap.ts`, `keymap-presets.ts`, `paste-offset.ts`): 86 unit tests. The choices it made where
    this file is silent:
    - the stored form writes digits as `Mod+Digit1`;
    - a preset drops a lower layer's binding that clashes with its own;
    - an unknown preset falls back to Pythagoras;
    - the Mac's ⌘⇧ mapping happens when the keymap is resolved, not when a binding is stored.
  - **M5a, the payload** (`clipboard.ts`, `table-add.ts`, cad): the payload, the remap by name, the skips, and the commands
    that create a layer, a linetype or a text style. **M5b** (`relinkCopies`, snap): the links among the pasted shapes.
  - **M5c, the worker and the viewer:** `copyShapes`, `pasteShapes` and `duplicateShapes` in the worker; the IndexedDB
    store, `ShapeClipboardService` and the viewer's methods. A save now stops at about 24 MiB of records, under the
    server's 32 MiB (D34). Fixed when it was merged:
    - the viewer used a local copy of the paste step; it uses core's `pasteOffset` now;
    - **a pasted linetype never reached the renderer**, whose dash table is sent once at open. A command, undo, redo or
      remote save that puts or removes a linetype now sends the table again (`linetypes` message, `noteTables`);
    - "1 shapes copied" is "1 shape copied" (singular keys in en, fr, nl).
  - **M6, storage** (`MercatorUserSettings`, `MercatorSettingsPersonalData` named "settings"): 58 server tests. No new
    endpoint, so the route snapshot and the CSRF surface are unchanged.
  - **M7, the page** (`pages/shortcuts`, `keymap/`, `viewer-commands.ts`). Fixed when it was merged:
    - **on a Mac, removing ⌘⇧H**, the shown form of a preset's Mod+H, was stored as `remove Mod+Shift+H` and never
      matched. `resolve` now compares a removal in the platform's form.
    - The page's own list of gesture-capable commands became `GESTURE_COMMANDS` in M3.
  - **M8:**
    - the pointers in `mercator_PRD.md`;
    - "No style copied yet" no longer names Ctrl+Shift+double click, which now takes the current properties; it points to
      the shape menu, which every preset has.
  - **Found by the build:**
    - the cad library's build type-checks its tests, and `clipboard.test.ts` did not;
    - `MercatorShortcutsTests` lacked the `_Infrastructure` using.
  - **Local runs, once, at the end:**
    - the Nx build of `@spark-apps/mercator`;
    - unit tests: mercator-core 258, mercator-render 181, mercator-cad 209 (48 skipped), mercator-snap 402 (1 skipped),
      the Mercator app 96;
    - Mercator.Tests `UserSettingsTests` with `RouteTableSnapshotTests`: 59;
    - the E2E project compiles. Its tests are left to CI.
  - **Open, not verifiable here:**
    - macOS and Safari (no Mac);
    - whether a custom clipboard type survives between two Chromium windows. The E2E tests copy and paste within one
      browser.
