# PRD and plan: Placed symbols that follow their library

**Status (2026-12-16):** M1–M9 merged in #835 (2026-12-14). M10, the newer ng-bootstrap that fixes #492 in the dock itself, merged in
#862. M11, D23's last paths (a sketch closed, moved or opened below the drawing on a phone), is built on
`fix/mercator-sketch-move-weights`, with `@mintplayer/ui-core` 1.20.0 and `@mintplayer/web-components` 3.16.0.
- §2 holds the findings of four investigators. The ones a decision rests on were checked by hand, and three of them in the
  running app or by a test (§5).
- §3 holds the decisions (D1–D23). §4 holds the owner's answers (Q1–Q7), and no question is open.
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
- **"Update from library" renews every placed symbol, line style and pattern,** also when its library was deleted and uploaded again.
- **Mercator says when a drawing holds outdated ones,** and never changes them by itself.
- **The user sees what will change before it changes,** the old and the new shape side by side, and one Undo takes it back.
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
- **A placed symbol had no measured place.** Found while building S4, by `definition-change.spec.ts`: the editor measured a shape
  without measuring the block it refers to, so a symbol that was placed or moved here counted as "nowhere". Its cell didn't grow, and
  the zoomed-out pictures over it weren't drawn again. A symbol that came in with a file was right, because the import measures blocks
  first. Now one measurer per drawing measures a block when it first meets it (`EntityMeasurer`, `libs/mercator/render`).
- **A renamed library kept its old name in the lists** until the page was loaded again: a new name doesn't change when the drawing was
  last changed, which is what the lists looked at. Now they look at the name too.
- **The server's two forms of a cell had one ETag.** A cell is answered as text or, as Mercator asks for it, as the gzip'd file. Found
  while trying M1 in the browser: after one request for the text, the browser got "not modified" for the file, and gave the viewer the
  text. The viewer kept that and couldn't open the drawing again. Mercator itself only asks for the file, so no user met this; a test
  script did. Each form has its own ETag now (`DrawingServiceTests.cs`).
- **The Styles window of a large library was cut off.** Of a library with 27 items, the last five couldn't be reached: the window
  became taller than the editor, and the dock cut it off instead of letting it scroll. That is a fault of the dock
  (MintPlayer/mintplayer-ng-bootstrap#492). A rule in `styles.scss` made the window scroll until `@mintplayer/ui-core` 1.18.0 fixed it in
  the dock itself; that rule is gone.
- **A library made just before could be missing from the list.** RavenDB answers a query from an index that runs a little behind the
  writes. The lists of folders, code libraries and reports wait for that index; the list of drawings didn't. An open drawing asks for the
  list once, when it opens or its tab is shown again. A library missing from that one answer counts as gone, so no message says that its
  symbols have changed. That is the usual way to work: change the library in one tab, then switch to the drawing. Shown by a test that
  stops the index, makes a library and asks for the list (`DrawingServiceTests.cs`): it failed before D21 and passes with it.

### F6 — What refers to a library

| What | How | When the library is deleted and uploaded again |
|---|---|---|
| Placed symbols, line styles | id + handle | Never found again (F2) |
| Planes with a pattern | The lines are in the plane, with the pattern's name | Keep the old lines (D19 changes that) |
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
- **A second cause of windows over each other: the titles on the tabs.** The places counted every window as wide as its tool bar, 213 px.
  Properties and Coordinate systems share a window, and their two tabs need 219 px with Windows' font and 245 px with Linux', both in
  English. That window then reaches into the column beside it. Found by M7's own test on Linux.
- **A window could cover the drawing's messages.** They stood in the drawing, at the top left, up to 576 px wide. The Layers window opens
  left of the tool windows, at about 510 px on a screen of 1520 px, so it lay over the end of the message of D17 and over its buttons. The
  other messages had the same fault: who edits the drawing, the question to hand it over, and a conflict. The dock draws its
  windows above everything that is docked, so nothing inside the drawing can come on top of them.
- The slide itself is the shell's: its content has a transition of 0.3 s, which also runs on the first page load, in every Spark app.

### F9 — The deploys

On 2026-12-13 the deploy of mintplayer.com failed with "coverage-raven is not running". CodeCoverage's deploy, started by the same
merge, had the shared database down from 20:20:24 to 20:20:32 and healthy before 20:20:40. The check ran at 20:20:27.

- Three deploys check the database once and give up: Mercator, MintPlayer and SeoTester.
- Of the earlier failed deploys still in the list, nine stopped on an error while pulling or unpacking images, the kind two deploys at
  once give. The pulls share a lock since 2026-11-07 and the clean-up since 2026-12-03, and that error hasn't come back since. The
  database check is the step that still doesn't take another deploy into account.

## 3. Decisions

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
     the name without its `_2`. A library with the old one's name goes before the others, and the user's own before the starter.
     If one of them has the item just as it is in the drawing, the copy is current and isn't listed.
  3. *One match* is proposed. *Several* give a choice, and nothing is picked for the user. *None* is listed as "not in your libraries".
  - A copy without a source is left alone. It came from a DWG, from a paste or from a `.pyt`, so an equal name is a coincidence.
  - From now on a copy also stores its item's name, so a `_2` or a rename leaves no doubt. Older copies go by the name they have.
- **D4 — "Gone" needs a complete list** (F4). When a library can't be read, the last list stays, the copy counts as "can't be checked
  now", and the dialog says so.
  - An item missing from a library that *is* there was deleted on purpose. The copy is then "not in your libraries", also when another
    library has that name.
- **D5 — The dialog shows what will happen.** One row per copy, with a tick:
  - its name, and whether it is a symbol, a line style or a pattern;
  - the old and the new shape (D18);
  - why it is there: "newer version", or "library replaced, found in …" with the library's name and folder;
  - a choice of library when there are several.

  **Every row with one match is ticked** (Q5), also when the match is in another library. A row with several matches is ticked once
  the user has chosen. What has no match stands below (D20). After OK the command line says how many were updated.
- **D6 — What was placed stays as it was placed:** position, rotation, size, colour and attributes. The new hotspot comes where the old
  one was. When an item went from "real size" to "print size" or back, the placed scale is converted with it, so a symbol doesn't
  become 500 times too large.
- **D7 — An updated copy belongs to the library it was updated from,** so the next change there is found directly.

**The libraries**

- **D8 — Uploading a library that is already there asks:** Replace, Keep both, or Cancel (Q1).
  - **The question names the libraries it is about to replace,** since a library is recognised by its name. It comes once per file, not
    per group.
  - **Replace** keeps the style drawing and its identity. Items are matched by name and kind and keep their handles (S2), and new items
    are added. A snapshot is made first, as Convert coordinates does; without room for one, Replace stops and says so.
  - **Items that aren't in the file stay,** unless the user ticks "Also remove the … symbols that aren't in this file" (Q2). The tick is
    off, and the names are listed. The result says how many were renewed, added, kept and removed. A library that is all new only says how
    many it has, since the other three are about what was there before.
  - **Keep both** gives the new ones a free name, "Symbols (2)", as the code libraries already do.
- **D9 — A chosen item is known by its library and its own identity,** not by its text (F3). The picker names the library's folder when
  two names are equal. Where only a text is kept (code lists, recent symbols), the user's own libraries come before the starter, and the
  newest first.
- **D10 — A library's line style that the drawing already has in another version can be chosen** in the line style list. It stands there
  with its library's name.
  - The list leaves out what the drawing has already: a copy of that very item, or one that looks the same. What is left is offered, so
    the corrected line style of an uploaded library shows and an unchanged one doesn't stand there twice.
  - Where the name is taken, the folder tells the two apart. The Pattern list works the same, and now starts with the patterns the
    drawing keeps (D19).
- **D11 — The name of a library is cleaned where it becomes part of a block's name** (F5). The style drawing itself keeps its name.
- **D12 — Deleting a library says what it means:** "Drawings keep the symbols they have. They can be updated again once a library with the
  same names is there." The upload names the items it refused.

**What the grill added**

- **D16 — Outdated means changed.** Today every copy of a library is out of date as soon as one thing in that library changes, because
  only the library's version is compared. With D17 that would be noise. The look of the copy is now compared with the look of the item:
  its shapes, hotspot, snap points, size and settings.
  - **No fingerprint is stored** (S7). What a block, a line style or a pattern's record holds is enough to rebuild the item it was made
    from, so every copy can be compared, however old. A stored fingerprint would also call a symbol changed when a file rounds a
    number: two numbers on either side of a rounding step give two different fingerprints. Compared directly, a difference below
    1e-6 doesn't count.
  - The place of the item in its library doesn't count either; everything is measured from its hotspot.
- **D17 — A message at the top of the drawing** (Q3): "5 symbols in this drawing have a newer version in your library", with "Show" and
  "Not now".
  - It comes when the drawing opens and when the library is read again, from what is read then anyway. It never looks through the
    drawing's cells.
  - Only for someone who can edit the drawing, and only with a complete list (D4).
  - "Not now" holds for this drawing until the library changes again. The browser keeps it, so another computer shows it once more. It
    remembers which version of which library it was said for, for the last 100 drawings.
  - It counts symbols, line styles and patterns. Nothing is updated without the dialog (styles PRD D25 stands).
- **D18 — Pictures** (Q4): the old and the new shape in the dialog, and each symbol's shape in the window where one is picked.
  - A picture marks the insertion point, so a shift shows (D6, D20).
  - It is drawn only while its row is in view, since a library can hold hundreds of symbols.
- **D19 — Patterns take part in full** (Q6).
  - A drawing gets one record per library pattern it uses, with the source and the fingerprint, as a symbol has its block. A plane
    names it. D17 reads those records only.
  - Updating rewrites the lines of every plane with that pattern. Each keeps its own scale and angle, and where a move or a turn left it.
  - **A plane now says whether its pattern is of real or of print size.** Nothing wrote that before, so a print-size pattern didn't follow
    a change of the drawing's scale, as the styles PRD (D29–D31) says it does. Now it does, for the built-in patterns as well.
  - A plane drawn before this has the pattern's name only. It is found by that name when the dialog opens, and not counted by D17.
- **D20 — A copy without a match gets its replacement by hand** (Q7). Its row offers "Choose …", which opens the symbol window. Every
  placed one then becomes the chosen symbol, under D6's rules, and belongs to its library (D7). Rows with a match don't offer it: this is
  an update, not a general exchange like BLOCKREPLACE. It also serves a symbol renamed in the new file.

**The two repairs that travel along**

- **D13 — The windows get their first places once the side menu stands still** (F8). The editor waits for the running transitions around
  the dock, for one second at most. Windows then appear up to 0.3 s later, and don't jump.
  - Not chosen: placing them again whenever the width changes. They would move each time the user opens the side menu.
  - The slide on the first page load is the shell's. That is an issue for ng-bootstrap, not a change here.
  - A column is as wide as its widest window, and a window as wide as its tool bar or its tabs, whichever needs more. The titles are
    measured in the page's own font and language (`text-width.ts`).
- **D14 — An arrangement that is wrong because of #833 is recognised and put right:** all windows still on their default places for a
  wider area than there is, or on the default places from before the tabs counted. Anything the user moved stays.
- **D15 — A deploy waits for the database instead of giving up:** until it is healthy, for 180 s at most, as CodeCoverage's own deploy
  does. All three deploys get it.
- **D21 — The list of drawings waits for the index** (F5), for 15 s at most, as the other lists do. Normally the index is up to date and
  nothing waits.
  - Not chosen: asking again after a while in the browser. It would only make the gap smaller.
- **D22 — The messages about a drawing stand above the windows** (F8), in the same place at the top left. The editor shows them over its
  dock (`appOverCorner`); the measuring readout stays in the drawing and moves down below them.
  - Not chosen: keeping them in the room left of the windows. On a laptop with the Layers window open there is none.
  - Not chosen: a strip above the dock. The drawing and its windows would jump each time a message comes or goes.
- **D23 — A split without weights stays without them until the dock fits it** (mintplayer-ng-bootstrap#498). Since ng-bootstrap 22.41
  (#493) the dock fits a split without `sizes` to the windows sized by their content, and keeps the weights it is given as the app's own.
  Mercator wrote `[1, 1]` into every split it rebuilt (`splitOf` in `sketch-panes.ts`), so on a phone the tools below the drawing took
  half the screen: the drawing was 206 px high, and the phone E2E test's third tap landed on the command line.
  - `splitOf` writes weights only where the split had them or where its parts differ, such as the room of a sketch that goes to the
    drawing.
  - The arrangement a browser kept from an earlier version has those even weights. `withoutEvenWeights` drops a split's weights when
    they are all alike, as `arrangedLayout` reads what was kept. A split the dock fitted or the user dragged has weights of its own, so
    this happens once.
  - `withWindowsKept`, which keeps the windows beside the sketches as large as they were when a sketch moves (D81), wrote weights
    too. It took a missing weight as 1, so closing the second sketch by its tab's × on a phone gave the drawing over its tools
    `[0.5, 0.5]`. A split that had no weights now has no size to keep and stays as the dock has it (M11).
  - `withSketchBeside`, which opens a sketch below the drawing on a phone (D81), spliced it into the drawing's split as one more
    child. A split is weighted as a whole or not at all, so that gave `[0.5, 0.5, 1]`, and the tools took half the screen. The two
    are now a split of their own, also in a split that runs the same way (M11).
    - Until `@mintplayer/ui-core` 1.20.0 that would not have helped. The dock flattened such a nest into its parent and wrote weights
      there (`normalizeLayoutNode`). Filed as mintplayer-ng-bootstrap#504.
    - Since mintplayer-ng-bootstrap#506, the dock merges a nest only into a split that has weights, where the merge is exact. In a
      split without weights it keeps the nest and fits the tools.
  - The editor gives the dock the kept sizes a render and a timer after the drop, once the dock's drag has ended. But the dock can tell
    of one drop twice: the dropped pane is fitted a frame later, and that commits the split's weights again, in the same shape.
    Measured against the drop's own layout, that second one kept nothing, and the first one's sizes were dropped as stale. The
    windows then kept the room the dock had shared with them. `KeptWindows` measures every layout of one move against the layout
    before it, until the editor has given the dock the sizes (M11).
  - The dock's own part, a layout that arrives after its first render, is fixed in `@mintplayer/ui-core` 1.19.0 (with
    `@mintplayer/ng-bootstrap` 22.41.1 and `@mintplayer/web-components` 3.15.2).

## 4. The owner's answers

Grilled on 2026-12-13, one question at a time.

| # | Question | Answer | Not chosen | The weak spot that comes with it |
|---|---|---|---|---|
| Q1 | Uploading a library that is already there | **Ask: Replace, Keep both or Cancel** (D8) | Always replace; always keep both | A library is recognised by its name, so one the user made with that name is offered too |
| Q2 | Symbols in the library that aren't in the new file | **A tick box to remove them, off by default** (D8) | Always keep; always remove | A renamed symbol looks like one new and one missing. Ticking then cuts the placed ones off; D20 helps |
| Q3 | Saying that a drawing holds outdated symbols | **A message at the top, with "Show" and "Not now"** (D17) | Say nothing; one line on the command line | It shows in plans that were already delivered too |
| Q4 | Seeing what will change | **Pictures in the dialog, and in the symbol window** (D18) | Names only; pictures in the dialog alone | A bigger pull request |
| Q5 | What is ticked when the dialog opens | **Every row with exactly one match** (D5) | Only the same library; nothing | OK without looking can put the user's symbol in another office's drawing |
| Q6 | Planes with a pattern from the library | **In full, in the message too** (D19) | Not now; only in the dialog | Older planes are known by the pattern's name only |
| Q7 | A symbol without a match | **Choose the replacement by hand, in its row** (D20) | Only list it; exchange any symbol | Another insertion point or size shifts all placed ones alike |

## 5. Spikes

| # | Question | Result |
|---|---|---|
| S1 | Does "Update from library" work today, with the library still there? | **No** (2026-12-13). In the app: symbol placed and saved, the library's version raised from 3 to 4, the dialog lists it, OK stops on "Record SCRATCH is referred to, but missing". The drawing stays at version 3, and Undo stays off (F1) |
| S2 | Do an item's handles survive an upload, and can a replacement keep them? | **Yes to both** (2026-12-13), by a test that was thrown away. Through DXF and the stored records the handles stay `1001, 1004, 1007`. When the first item gets two more lines, the others become `1006, 1009`. Put back by name before writing, they arrive as `1004, 1007` |
| S3 | When are the tool windows placed? | At 1518 px, 12 ms after the first frame, 300 ms before the side menu stands still (F8) |
| S4 | What must be drawn again when a definition changes? A drawing with many copies, in view and zoomed out, and a second tab | **Only the cells that hold a user of it** (2026-12-13, `worker/definition-change.ts`). No record of a placed symbol changes, so nothing was drawn again at all: the pieces on screen, the pictures used when zoomed out and the other tabs all kept the old shape. Now a command that replaces a definition looks for its users in the text of the cells, and parses only those lines. It draws those cells again, and names them in the save with the place each user had and has. That gives them a new version, so no older picture is shown over them, and the other tabs draw the same cells. A command that replaces nothing pays for a look at its own operations only |
| S5 | Replacing a library's content at its current version, while it is open in another tab | **It went wrong in two ways** (2026-12-13). An import never looked at who was editing, so a save of the other tab could be lost. And the message it sent to the other tabs was one they couldn't follow: they stayed on the old content with the new version's number. Now Replace takes the editing lease of every library first, and stops before it changes anything when one is being edited elsewhere. The other tabs open the new content, as after restoring a snapshot (`PublishRestored`) |
| S6 | Real size to print size and back: is the placed scale right afterwards (D6)? | **Yes** (2026-12-13, `update-styles.spec.ts`). At 1:500 a symbol placed at scale 2 becomes 1 in print size, since its millimetres on paper are half a metre each, and 2 again on the way back. So the user's own factor stays |
| S7 | Can a copy made before D16 be compared with its library's item, by the shapes in its block? Where that fails, is it listed or left out? | **Yes, every copy can** (2026-12-13), so D16 stores nothing. A test takes one shape of every kind a symbol can hold through "copy on use", and saved and opened again: each reads back as the item it was made from. A line style and a pattern do too, in real and in print size |
| S8 | Where does a pattern's record stand (D19), so that it opens with the drawing, survives DWG and DXF, and AutoCAD leaves it alone? | **In an XRECORD `MERCATOR_PATTERNS` in the drawing's root dictionary** (2026-12-13), beside `MERCATOR_CODES`, which has stood there since Stage 3. It is in the head, so it opens with the drawing, and a test takes it through DXF and through DWG. An XRECORD is the place the format has for a program's own data; AutoCAD itself wasn't tried |

## 6. Plan

One pull request, on `feat/mercator-library-update`. All code and tests are written first; then the tests of what changed run once, and
CI runs the rest.

| # | Milestone | Needs | Tests | State |
|---|---|---|---|---|
| M1 | The command works: D1, D2, D6 | S4, S6 | New `update-styles.spec.ts`: owner, several copies, unsaved copy, undo, `$LT` made, replaced and removed, size changed. New `definition-change.spec.ts` and cases in `cell-scenes.test.ts`, `saves.test.ts` and `style-records.test.ts`: the cells that are drawn again, and the records | Built |
| M2 | The right item: D3, D4, D7, D9, D10, D11, D16 | S7 | New `style-copies.test.ts`: library there, renamed, shifted, gone, one, several and no match, `_2`, no source, equal versions, only the changed item. New `style-library.service.spec.ts`: a failed list keeps the last one, equal names. `DrawingServiceTests.cs`: the list has a library made just before (D21) | Built |
| M3 | Pictures: D18 | – | A shape of each kind becomes a picture; the insertion point; nothing drawn out of view (`style-picture.test.ts`, `style-picture.component.spec.ts`) | Built |
| M4 | The dialog and the message: D5, D17, D20 | M2, M3 | New `library-updates.spec.ts`: ticks, the choice, the reasons, choosing by hand, the count, "Not now" until the library changes, no message for an incomplete list | Built |
| M5 | Uploading over a library: D8, D12 | S5 | `style-document.test.ts`: handles kept by name, added, left over, removed. `drawing-upload.service.spec.ts`: the three answers, the tick, the snapshot, no room for one, a library that is being edited. `DrawingServiceTests.cs`: the other tabs open it again | Built |
| M6 | Patterns: D19 | S8, M2, M4 | A plane drawn now and one from before, its scale and angle kept, undo (`update-styles.spec.ts`), the record through DWG and DXF (`style-patterns.test.ts`) | Built |
| M7 | The tool windows: D13, D14 | – | `tool-windows.spec.ts`: a default for 1520 px opened at 1280 px, long titles on the tabs. `over-corner.directive.spec.ts`: the messages' place (D22). E2E: a direct link in a fresh browser, and no two windows overlap | Built |
| M8 | The deploys: D15 | – | The three scripts read side by side; proven by the next merge that deploys all apps | Built |
| M9 | E2E of §1's "When is it done?", the texts in three languages, the documents | M1–M8 | New `MercatorLibraryUpdateTests.cs`: make a library, place its symbol, change the library, the message, update, undo, redo, reload; delete the library and make it again, "Not now", update. Replace on upload is covered by the specs and was tried by hand (§9), since a real library takes 21 imports | Built |

| M10 | The newer ng-bootstrap (`@mintplayer/ng-bootstrap` 22.41.1, `@mintplayer/ui-core` 1.19.0, `@mintplayer/web-components` 3.15.2): the `styles.scss` rule for #492 removed; the auto-hidden windows (ng-bootstrap#494) kept by `snapshotOf`; D23 | M7 | `tool-windows.spec.ts`: `snapshotOf` keeps the auto-hidden windows; `withoutEvenWeights`, a phone's kept even weights dropped and other weights kept. `sketch-panes.spec.ts`: a split without weights stays so while its parts are even. E2E: the phone lasso test of `mercator_lasso_select_PRD.md` S3 | Merged in #862 (2026-12-16) |
| M11 | D23's last paths: `withWindowsKept` keeps no weights for a split that had none; `withSketchBeside` nests the pair; `@mintplayer/ui-core` 1.20.0 and `@mintplayer/web-components` 3.16.0 (mintplayer-ng-bootstrap#506); `KeptWindows`, the windows kept across both layouts the dock tells of one drop; ng-spark's `spark-account-scope.spec.ts` waits for the hashes | M10 | `sketch-panes.spec.ts`: a sketch closed by its tab and one moved among the drawing's tabs leave a phone's split without weights; a sketch opened below the drawing is a nest, which `reconcileDockLayout` keeps without weights on the phone's split; the drop's fit keeps the windows' sizes, and a layout the editor set in between starts another move. mintplayer-ng-bootstrap#506's spike (`mercator-fold.mjs`) reports `fitted: true` for every line, the sketch below the drawing included. E2E: `MercatorSketchPanesTests` | Built, on `fix/mercator-sketch-move-weights` |

Order: M1 first, since nothing else helps without it, then M2 to M6. M7 and M8 stand alone. M10 came after the merge, with the releases.

## 7. Out of scope

- **Exchanging any symbol for another** (Q7): only one without a match gets a replacement by hand.
- **Recording on the server which drawings use a library** (F6).
- **Updating several drawings at once.** The command works on the open drawing.
- **Joining `North` and `North_2`** after an update. Both are right then; they stay two blocks.
- **Libraries shared in an office.** That is Stage 4.
- **The older Pythagoras drawings** (#831). They come after this, in a pull request of their own.

## 8. Risks

- **An equal name with another shape.** A drawing from someone else names a library the user never had, which looks the same as a deleted
  one. Mitigation: D5 says where the new shape comes from, and one Undo restores the old one.
- **A message nobody asked for.** If D16 counts something as changed that looks the same, every drawing asks for attention. Hence S7
  before the message is built.
- **A bigger pull request** (Q4, Q6). The milestones stand apart enough to be built and checked one by one.
- **Too much drawn again.** A large drawing with thousands of copies could wait for it. S4 keeps it to the cells with a user of what
  changed, but it does read the text of every cell of the drawing once.
- **The planning of the pictures used when zoomed out** goes by the number of shapes a cell had when it was written. A symbol that gets many
  more shapes doesn't change that number until something else in the cell is saved. The pictures are right; only the choice of when to
  make one can be a little off.
- **A changed hotspot moves the drawing around a point.** That is right for a corrected symbol, and surprising for a redrawn one. The
  position stored with the symbol doesn't change.
- **Replacing a library while it is open elsewhere.** Saves check who is editing; uploads didn't. Settled by S5.

## 9. Log

- 2026-12-13: the owner found that placed north arrows keep their old shape, and asked for a team, this document and spikes.
- 2026-12-13: four investigators (the drawing's side, the library's side, other programs, the tool windows); the deploys looked at
  beside them. S1, S2 and S3 done. S1 turned the work around: the command itself is broken, so M1 comes before the search by name.
- 2026-12-13: grilled, seven questions (§4). New from it: D16–D20. Patterns moved from "out of scope" into the work (Q6).
- 2026-12-13: M7 and M8 built and committed. S4 to S8 done (§5), and M1 to M6 built. What the spikes changed: D16 stores no fingerprint
  (S7), and Replace takes the editing lease first (S5).
- 2026-12-13: the side menu that slides open on the first page load (F8) is MintPlayer/mintplayer-ng-bootstrap#491.
- 2026-12-13: four more defects found while building and trying it, all fixed here (F5): the measured place, the renamed library, the
  two forms of a cell, and the Styles window that was cut off.
- 2026-12-13: tried in the browser, on a local copy of the app:
  - A symbol and a line style changed in their library. The message came when the drawing was opened, the dialog showed both shapes, and
    the drawing had the new one at once, in the same place, also after a reload. Undo brought back the old shape and the message, redo
    the new one. A second tab that only watched followed each step.
  - "Not now" held after a reload. The message and the dialog fit on a screen of 390 px.
  - A Pythagoras library of 21 groups, uploaded twice. The second time it asked; Replace kept all 21 style drawings and their folder.
    708 items were renewed, and the report named the 5 items of the file that Mercator refuses.
  - Deleting that folder said what D12 says. "Update from library" then answered "Every copy is current": another library had the same
    line style, with the same look (D3).
- 2026-12-14: the E2E tests found two more on a slower machine with other fonts: tabs wider than their tool bar (F8, D13), and no message
  for a library made just before (F5, D21). The second one didn't come back in 13 local runs; the server test of D21 shows it every time.
- 2026-12-14: with the windows in their right places, the Layers window covered the buttons of the message (F8, D22). Looked at in the
  browser with a font as wide as Linux': at 1520 px the message lies over that window, and at 390 px the readout stands below the message.
- 2026-12-15: `@mintplayer/ui-core` 1.18.0 (with `@mintplayer/ng-bootstrap` 22.41.0 and `@mintplayer/web-components` 3.15.1) fixes
  mintplayer-ng-bootstrap#492: a floating window sized by its content scrolls. The `styles.scss` rule that did this here is removed.
  The same release can auto-hide a tool window (mintplayer-ng-bootstrap#494). `snapshotOf` rebuilt every layout the editor changed
  from its other parts and would have lost those windows; it keeps them now (M10).
- 2026-12-15: with 22.41.0 the phone E2E test of the lasso failed: the tools below the drawing took half the screen, where 22.40 sized
  them to their content. Measured in the test: the drawing went from 678 px alone to 328/328, then 206/206, and the third tap fell on the
  command line. Filed as mintplayer-ng-bootstrap#498.
- 2026-12-16: mintplayer-ng-bootstrap#499 fixes the dock's part. Its spikes found Mercator's part too: `splitOf`'s `[1, 1]`. Both are
  fixed here (D23), with `@mintplayer/ui-core` 1.19.0, `@mintplayer/ng-bootstrap` 22.41.1 and `@mintplayer/web-components` 3.15.2.
- 2026-12-16: #862 merged. mintplayer-ng-bootstrap#498's notes for Mercator ask that no default weights be written anywhere.
  - **The spike:** `mercator-fold.mjs` runs master's `sketch-panes.ts` against the dock and prints `sizes "none"  fitted: true` for
    every line. It needs `isRecord` added to its stub of `tool-windows`, which `sketch-panes.ts` imports now.
  - **The path it does not cover:** `withWindowsKept` wrote `[0.5, 0.5]` when the second sketch closed on a phone. Fixed (M11).
  - **What only the dock can change:** a sketch opened below the drawing (D23). Filed as mintplayer-ng-bootstrap#504. The spike's
    stub is filed as mintplayer-ng-bootstrap#505.
- 2026-12-16: mintplayer-ng-bootstrap#506 fixes both. It was merged and released as `@mintplayer/ui-core` 1.20.0 and
  `@mintplayer/web-components` 3.16.0, and `@mintplayer/ng-bootstrap` 22.41.1 takes that ui-core.
  - Checked against #506 before it was queued: #504's repro keeps its nest and fits the tools, and #506's spike runs unchanged
    against Spark.
  - `withSketchBeside` nests the pair now (M11). With it, the spike reports `fitted: true` for every line, the sketch opened below
    the drawing included.
- 2026-12-16: two tests failed now and then on CI, on this branch and on #861. Both were waiting on the wrong thing.
  - **`MercatorSketchPanesTests`, a window docked beside the sketches:** Draw stood at 933.92 instead of 1139.39 after a layout was
    dropped below the other. The dock told of the drop and then of the dropped pane's fit. The editor's restore of the sizes
    expected one layout and was dropped by the second, which it measured against the first. Fixed by `KeptWindows` (§3 D23).
  - **ng-spark's `spark-account-scope.spec.ts`, "clears once for another account":** 0 clears instead of 1. The rescope hashes the
    user's name with `crypto.subtle.digest`, which Node runs on another thread. The spec gave it two timer turns, which a busy
    machine does not always keep to. It now waits for every hash the scope asked for.
