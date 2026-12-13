# PRD and plan: Placed symbols that follow their library

**Status (2026-12-13):** investigated and designed; nothing is built yet.
- §2 holds the findings of four investigators. The ones a decision rests on were checked by hand, and three of them in the
  running app or by a test (§5).
- §3 holds the proposals (D1–D15). §4 holds the questions for the owner (Q1, Q2).
- §6 is the plan.

This file is both the PRD and the plan. It amends `docs/mercator_styles_symbols_PRD.md` D25 ("An item is copied on use, with its
source"), and adds to its D27 and D48. It breaks none of them: a copy is still never replaced by itself.

Two small repairs travel along, because the owner asked for them together with this: the tool windows that lie on top of each other
(#833), and the deploys that get in each other's way.

## 1. Goal

The owner, 2026-12-13, on the live site:

> i deleted all symbols from the Pythagor.lib file, and re-uploaded the file again, the north-arrow now looks good

New north arrows are right. **The ones placed before keep their old, wrong shape,** and nothing in Mercator can renew them: the owner
would have to delete each one and place it again. Asked whether to fix that:

> Yes, fix the older-symbols problem. Launch a team to investigate, then create a new PRD/Plan file, which may include several spikes

So:
- **"Update from library" renews every placed symbol and line style,** also when its library was deleted and uploaded again.
- **The user sees what will change before it changes,** and one Undo takes it back.
- **Uploading a library that is already there can replace it,** so nobody has to delete it first.

**When is it done?** Upload a library, place its symbols, delete the library, and upload a corrected one. "Update from library" then
lists the placed symbols. After OK every one of them has the new shape, at the same place, rotation, size and colour. It survives a
reload, shows in a second tab, and one Undo restores the old shapes.

## 2. Findings

### F1 — "Update from library" has never worked for a symbol

This is the main finding. It was expected to say "nothing to update"; in fact it fails even when the library is still there.

Run in the app on 2026-12-13 (S1): a symbol placed, its library changed, the command run. The dialog lists the symbol. After OK the
command line says:

> The command stopped on an error: Record SCRATCH is referred to, but missing.

Nothing is saved, and there is nothing to undo.

- **Cause:** `updateBlock` builds the new block on a stand-in table called `SCRATCH` (`update-styles.ts:31,61`), so the block's record
  names `SCRATCH` as its owner. `remap` (`:64-68`) translates the other references and not this one. The line style's half of the same
  file does put the real owner back (`:140`).
- **Why nobody saw it:** no test runs `updateStyles`. `styles-library.test.ts:291` tests the pure list, `styles-page.spec.ts:230` the
  dialog with a fake library, and no E2E test uses the command.

Behind it wait five more defects, all in the code:

| # | Defect | Where |
|---|---|---|
| a | **A line style with extra shapes (a fence) is never updated.** Its shape lives in a second block, `<name>$LT`, which carries the same source. It is found first, so the line style itself is skipped | `styles-library.ts:373,578`, `update-styles.ts:22,132` |
| b | **A line style that gains its first extra shape loses it:** the `$LT` block is only replaced, never made | `update-styles.ts:141-145` |
| c | **The screen keeps the old shape.** A redraw follows the changed entities, and the placed symbols themselves don't change. This holds for other tabs too | `view.worker.ts:2351-2356,2451`, `styles-notes.ts:75` |
| d | **Undo is incomplete for a symbol placed in this session:** the old records are taken from the drawing as it was opened | `update-styles.ts:76-79` |
| e | **An unsaved copy would get its new shapes on top of the old ones:** the old shapes are read from the server's cells only | `update-styles.ts:43-55` |

Only the first copy of an item is updated as well: `applyItems` takes the first definition with that source (`styles-library.ts:578`).

### F2 — A copy finds its item by the library's id, so a new upload is a stranger

- A copy stores its source drawing's id, the item layer's handle and the drawing's version (`styles-library.ts:164`). It doesn't store
  the item's group and name.
- A library uploaded again is a new drawing with a new id. `staleItems` (`:602`) finds no source and skips the copy, and the command
  then says **"Every copy is current"**, which isn't true.
- **The name is still there.** The copy is called `<group>$<name>`, with `_2`, `_3`, … behind it when that name was taken (`:587`).
- **The version says nothing here.** Every freshly uploaded library is version 2, so a comparison of versions finds the new one equal to
  the old one.
- **A handle says little after a new reading.** An item's handle follows from its position in the file: when the reader finds two more
  shapes in the first symbol, every later symbol shifts (S2: `1004` became `1006`, which was a line in the old library).

### F3 — Equal names pick the wrong library

- The picker, the line style list, the patterns and the code lists all find an item by the text `group$name`, and take the first match,
  the starter first (`style-library.service.ts:95,129,158`).
- Uploading the same `.lib` twice makes a second folder with libraries of the same names. The picker then shows every symbol twice, and
  the second one places the first one's shape.
- "Copy to my style drawings" keeps the starter's name, so an edited copy of the starter is never used until it is renamed.
- The line style list hides a library's line style when the drawing already has that name (`linetype-choices.ts:36`). After a new upload
  **the corrected line style can't be chosen at all.**

### F4 — A library that can't be read looks deleted

One failed request empties the whole list (`style-library.service.ts:92-101`). Today that makes the picker empty. With a search by name
it would be worse: a copy could be moved to another library because its own was unreachable for a second.

### F5 — Other smaller defects on the same path

- An item that has become invalid is listed as out of date, and OK then skips it without a word (`styles-library.ts:608`).
- A group name with a character a block name can't hold (`/ : * ? …`) makes every symbol of that library refuse to be placed, silently.
  Item names are cleaned on upload, group names aren't (`drawing-upload.service.ts:128`).
- The upload doesn't say which items of a file it refused (`:98`).

### F6 — What refers to a library

| What | How | When the library is deleted and uploaded again |
|---|---|---|
| Placed symbols, line styles | id + handle | Never found again (F2) |
| Planes with a pattern | The lines are in the plane, with the pattern's name | Keep the old lines (§7) |
| Code lists | `group$name` | Work again by themselves. New points get a second copy, `group$name_2`, beside the old one |
| Recent symbols | `group$name` | Work again by themselves |

The server doesn't know which drawings use a library, so it can't warn when one is deleted.

### F7 — How others do it

| Program | A placed symbol follows | Renewing it |
|---|---|---|
| AutoCAD, BricsCAD | The definition with the same **name** in the drawing | Insert the block again; it asks whether to redefine. BricsCAD's answer is No by default |
| MicroStation | The shared cell's **name** | "Replace Cells", method Update: the cell of the same name from the library, for one or for all |
| Civil 3D | The style's **name** | Importing styles overwrites equal names |
| QGIS | Its own copy | Importing into the library asks per existing item: overwrite or skip |
| Pythagoras | Its own copy, by group and name | Not in its help |

All of them go by name, and the careful ones ask first. None of them moves, turns or recolours what was placed. The complaints found are
about a match that fails without a word. (Sources: Autodesk, Bentley, BricsCAD and QGIS documentation and forums, read 2026-12-13
through search summaries; the Pythagoras help as read for the styles PRD, F10.)

### F8 — The tool windows (#833): placed while the side menu slides open

Measured on a direct link, frame by frame (S3):

| Time | Width of the drawing area | What happens |
|---|---|---|
| 752 ms | 1520 px | The page shows; the side menu starts to slide open |
| 764 ms | 1518 px | **The windows get their places, for 1518 px, and these are stored** |
| 1056 ms | 1280 px | The side menu is open |

- The dock pushes each window back inside its edge when it draws it, so the two columns end up in one place. The stored places stay
  wrong.
- Nothing marks an arrangement the user never touched.
- The slide itself is the shell's: its content has a transition of 0.3 s, which also runs on the first page load, in every Spark app.

### F9 — The deploys

On 2026-12-13 the deploy of mintplayer.com failed with "coverage-raven is not running". CodeCoverage's deploy, started by the same
merge, had the shared database down from 20:20:24 to 20:20:32 and healthy before 20:20:40. The check ran at 20:20:27.

- Three deploys check the database once and give up: Mercator, MintPlayer and SeoTester.
- Of the earlier failed deploys still in the list, nine stopped on an error while pulling or unpacking images, the kind two deploys at
  once give. The pulls share a lock since 2026-11-07 and the clean-up since 2026-12-03, and that error hasn't come back since. The
  database check is the step that still doesn't take another deploy into account.

## 3. Decisions (proposed)

**The command**

- **D1 — "Update from library" is repaired first** (F1). It replaces a definition in place:
  - the block or line style keeps its handles, and its real owner;
  - the old shapes come from the drawing as it is now, with what isn't saved yet;
  - everything drawn with the definition is drawn again, here and in other tabs, and in the pictures used when zoomed out;
  - one Undo restores all of it.
- **D2 — Every copy is updated,** not only the first. A line style and its `$LT` block are one item: the block is made, replaced or
  removed with it, and never shows as an item of its own.
- **D3 — Which item a copy belongs to,** in this order:
  1. *The library is there:* the item with the copy's name, or else the one with its handle (it was renamed). Name first, because
     handles shift (F2).
  2. *The library is gone:* the items of the same kind with the copy's name in the user's other libraries. First the exact name, then
     the name without its `_2`.
  3. *One match* is proposed. *Several* give a choice, and nothing is picked for the user. *None* is listed as "not in your libraries".
  - A copy without a source is left alone. It came from a DWG, from a paste or from a `.pyt`, so an equal name is a coincidence.
  - From now on a copy also stores its item's name, so a `_2` or a rename leaves no doubt. Older copies go by the name they have.
- **D4 — "Gone" needs a complete list** (F4). When a library can't be read, the last list stays, the copy counts as "can't be checked
  now", and the dialog says so.
- **D5 — The dialog shows what will happen.** One row per copy, with a tick:
  - its name, and whether it is a symbol or a line style;
  - why it is there: "newer version", or "library replaced, found in …" with the library's name and folder;
  - a choice of library when there are several.

  What can't be updated stands below, with its reason. After OK the command line says how many were updated.
- **D6 — What was placed stays as it was placed:** position, rotation, size, colour and attributes. The new hotspot comes where the old
  one was. When an item went from "real size" to "print size" or back, the placed scale is converted with it, so a symbol doesn't
  become 500 times too large.
- **D7 — An updated copy belongs to the library it was updated from,** so the next change there is found directly.

**The libraries**

- **D8 — Uploading a library that is already there asks:** Replace, Keep both, or Cancel (Q1).
  - **Replace** keeps the style drawing and its identity. Items are matched by name and kind and keep their handles (S2), and new items
    are added. Items that aren't in the file stay, and the result names them. A snapshot is made first, as Convert coordinates does.
  - **Keep both** gives the new ones a free name, "Symbols (2)", as the code libraries already do.
  - The question comes once per file, not per group.
- **D9 — A chosen item is known by its library and its own identity,** not by its text (F3). The picker names the library's folder when
  two names are equal. Where only a text is kept (code lists, recent symbols), the user's own libraries come before the starter, and the
  newest first.
- **D10 — A library's line style that the drawing already has in another version can be chosen** in the line style list. It stands there
  with its library's name.
- **D11 — The name of a library is cleaned where it becomes part of a block's name** (F5). The style drawing itself keeps its name.
- **D12 — Deleting a library says what it means:** "Drawings keep the symbols they have. They can be updated again once a library with the
  same names is there." The upload names the items it refused.

**The two repairs that travel along**

- **D13 — The windows get their first places once the side menu stands still** (F8). The editor waits for the running transitions around
  the dock, for one second at most. Windows then appear up to 0.3 s later, and don't jump.
  - Not chosen: placing them again whenever the width changes. They would move each time the user opens the side menu.
  - The slide on the first page load is the shell's. That is an issue for ng-bootstrap, not a change here.
- **D14 — An arrangement that is wrong because of #833 is recognised and put right:** all windows still on their default places for a
  wider area than there is. Anything the user moved stays.
- **D15 — A deploy waits for the database instead of giving up:** until it is healthy, for 180 s at most, as CodeCoverage's own deploy
  does. All three deploys get it.

## 4. Questions for the owner

| # | Question | Recommended |
|---|---|---|
| Q1 | When you upload a library that is already there, should Mercator ask "Replace, Keep both or Cancel" (D8)? Without it, deleting and uploading again keeps working, and D3 finds the symbols back | **Yes.** It is what you were doing by hand. The risk: someone replaces a library they had changed themselves. Hence the snapshot, and items that aren't in the file stay |
| Q2 | In the update dialog, are symbols found in *another* library ticked from the start? | **Yes, when there is exactly one match.** You asked for the update, the row says where the symbol comes from, and one Undo restores it. The risk: an equal name with a different shape, in a drawing you got from someone else |

## 5. Spikes

| # | Question | Result |
|---|---|---|
| S1 | Does "Update from library" work today, with the library still there? | **No** (2026-12-13). In the app: symbol placed and saved, the library's version raised from 3 to 4, the dialog lists it, OK stops on "Record SCRATCH is referred to, but missing". The drawing stays at version 3, and Undo stays off (F1) |
| S2 | Do an item's handles survive an upload, and can a replacement keep them? | **Yes to both** (2026-12-13), by a test that was thrown away. Through DXF and the stored records the handles stay `1001, 1004, 1007`. When the first item gets two more lines, the others become `1006, 1009`. Put back by name before writing, they arrive as `1004, 1007` |
| S3 | When are the tool windows placed? | At 1518 px, 12 ms after the first frame, 300 ms before the side menu stands still (F8) |
| S4 | What must be drawn again when a definition changes? A drawing with many copies, in view and zoomed out, and a second tab | Open, first in M1. It decides whether the cells are drawn again by the symbols they hold, or all of the drawn ones |
| S5 | Replacing a library's content at its current version, while it is open in another tab | Open, first in M4. The server accepts it by the code; the other tab's behaviour isn't tried |
| S6 | Real size to print size and back: is the placed scale right afterwards (D6)? | Open, in M1 |

## 6. Plan

One pull request, on `feat/mercator-library-update`. All code and tests are written first; then the tests of what changed run once, and
CI runs the rest.

| # | Milestone | Needs | Tests | State |
|---|---|---|---|---|
| M1 | The command works: D1, D2, D6 | S4, S6 | New `update-styles.spec.ts`: owner, several copies, unsaved copy, undo, `$LT` made, replaced and removed, size changed. Render: the cells that are drawn again | Open |
| M2 | The right item: D3, D4, D7, D9, D10, D11 | – | `styles-library.test.ts`: library there, renamed, shifted, gone, one, several and no match, `_2`, no source, equal versions. New `style-library.service.spec.ts`: a failed list keeps the last one, equal names | Open |
| M3 | The dialog: D5 | M2 | `styles-page.spec.ts`: ticks, the choice, the reasons, the message | Open |
| M4 | Uploading over a library: D8, D12 | S5, Q1 | `style-document.test.ts`: handles kept by name, added, left over. `drawing-upload.service.spec.ts`: the three answers, the snapshot, no room for one | Open |
| M5 | The tool windows: D13, D14 | – | `tool-windows.spec.ts`: a default for 1520 px opened at 1280 px. E2E: a direct link in a fresh browser, and no two windows overlap | Open |
| M6 | The deploys: D15 | – | The three scripts read side by side; proven by the next merge that deploys all apps | Open |
| M7 | E2E of §1's "When is it done?", the texts in three languages, the documents | M1–M6 | `MercatorSymbolsTests.cs`: upload, place, delete, upload again, update, reload, a second tab, undo | Open |

Order: M1 first, since nothing else helps without it. M5 and M6 stand alone.

## 7. Out of scope

- **Planes keep the pattern lines they have.** A plane doesn't store where its pattern came from, so nothing knows that it is out of date.
  It becomes its own issue.
- **Recording on the server which drawings use a library** (F6).
- **Updating several drawings at once.** The command works on the open drawing.
- **Joining `North` and `North_2`** after an update. Both are right then; they stay two blocks.
- **Libraries shared in an office.** That is Stage 4.
- **The older Pythagoras drawings** (#831). They come after this, in a pull request of their own.

## 8. Risks

- **An equal name with another shape.** A drawing from someone else names a library the user never had, which looks the same as a deleted
  one. Mitigation: D5 says where the new shape comes from, and one Undo restores the old one.
- **Too much drawn again.** A large drawing with thousands of copies could wait for it. S4 measures that first.
- **A changed hotspot moves the drawing around a point.** That is right for a corrected symbol, and surprising for a redrawn one. The
  position stored with the symbol doesn't change.
- **Replacing a library while it is open elsewhere.** Saves check who is editing; uploads don't. S5 looks at it.

## 9. Log

- 2026-12-13: the owner found that placed north arrows keep their old shape, and asked for a team, this document and spikes.
- 2026-12-13: four investigators (the drawing's side, the library's side, other programs, the tool windows); the deploys looked at
  beside them. S1, S2 and S3 done. S1 turned the work around: the command itself is broken, so M1 comes before the search by name.
