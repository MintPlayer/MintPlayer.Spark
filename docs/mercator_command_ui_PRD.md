# Mercator: finding the right command — PRD and plan

**Status (2026-12-18):** built, M1 to M11, M13 and M14; M12 (viewing offline) is postponed. D1–D3, D21–D25, D31, D47 and D55 are the owner's; the
others are Claude's proposals, open to the owner's override. The owner's second round (D31) added the board's own tools: D32–D46 and M3–M8. The third (D55) added the enclosure: D56–D59 and
M14.

This file is both the PRD and the plan. It builds on `docs/mercator_tool_customization_PRD.md` ("TC" below: the tool sets a user
arranges, #822). It amends `docs/mercator_pcb_PRD.md` §5.5 and §5.6 (the schematic's and the board's tools) and D5 of
`docs/mercator_PRD.md` ("online only").

## 0. Resume here

- **NOW:** everything but M12 is built, and merged in #907 (2026-12-18).
- **Next:** the owner's checks: a real phone, and the shipped layouts (§6).
- **Postponed:** viewing offline (M12, S4). The owner, 2026-12-18: "We'll look at the offline viewing feature later". It is not in #907.
- **Elsewhere:** M9 is released, as `@mintplayer/ng-bootstrap` 22.43.0, and installed here. Two defects found while using it were reported there, #511
  (the dock) and #512 (the priority nav). Both are fixed in `@mintplayer/ui-core` 1.23.0 (§10, 2026-12-18).
- **One pull request** for all of it (D47), queued when every milestone is done.
- The screenshots are in the git-ignored `tmp/hand-check/` (`ui-*.png`). The owner's picture of Pythagoras is the git-ignored
  `artifacts/pythagoras.png`. Neither enters the repository.

## 1. Goal

The owner, 2026-12-18:

> The Schematic is the first thing the user should end up on. From the schematic the user should be able to switch to the
> PCB-layout and easily find the OUTLINE button/command.
>
> At the moment, both for CAD, schematics, PCB layout the list of commands is really a clutter where users cannot properly find the
> command they need. I think we probably need a feature to group (sub)commands under a single button, or reorder the panels or so.
>
> We can already let the user modify the buttons/order/tool-windows themselves so that's something we can really leverage too.
>
> The goal would be mostly to enhance user-experience. I was also considering to add a searchbox to search for the correct tool. I
> don't want to rely on third-party services, and ideally it would work offline too.

**Done when:**
- a new PCB design opens on its schematic, and its board is one clearly named click away;
- someone who has never used Mercator finds the board outline without help;
- each situation (CAD drawing, schematic, board) shows about 40 buttons or fewer by default, against 178 today;
- every command is still there: in a flyout, in a folded group, or by search, in English, Dutch and French.

## 2. Findings

### F1 — What a user sees today (measured at 1600 × 900, the default arrangement)

- A new PCB design has **178 tool buttons, 109 of them on screen at once**, all without a name.
- They are **the same 178 on the Model tab and on Sheet 1**. Nothing follows what the user is doing.
- The Draw window alone holds 70 buttons. **Board outline is the 46th**, in the seventh of its eight groups.
- The groups have names (`Lines`, `Board`, …), but the bar only shows them while customizing. In use they are an `aria-label`.
- The windows float over the drawing: on Sheet 1 they cover the paper's upper right corner.
- A plain CAD drawing has the same windows, with the survey tools instead of the PCB ones.
- **On a phone** (390 × 844) nothing floats, but the drawing gets only 40% of the height. The top bar takes three rows of icons, the
  tabs, the drafting toggles and the status bar take four more, and the tool panel between them is too low to show one button.

### F2 — Why Pythagoras looks calm (the owner's screenshot)

- About 40 tool icons in **one column at the side**, never over the drawing.
- Four panels named by verb, each foldable: Navigate (5), Create (20), Edit (15), Point cloud (folded).
- **Corner triangles** on several buttons, such as text and the eraser. In other programs those open a flyout of variants; the picture
  can't show that they do here.
- What is rarely used is in the menus on top.

### F3 — How others do it

- **KiCad** has an editor for the schematic and one for the board, each with a toolbar of its own of about 15 slots. A corner arrow marks a
  palette; pressing and holding opens it, and the button keeps the last tool used
  ([manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)).
- **Altium** has the same: a triangle, hold to open, the last tool stays
  ([Active Bar](https://www.altium.com/documentation/knowledge-base/altium-designer/active-bar-how-to-disable-or-customize)).
- **The board outline** is hard to find elsewhere too. KiCad has no button for it (draw on the layer Edge.Cuts). The programs that lead
  a user well name it in a menu or a wizard, as [Altium](https://www.altium.com/documentation/altium-designer/defining-board-shape)
  does, or start with a default board, as Fusion does.
- **Menus that rearrange themselves** were not faster than fixed ones in a study of 27 people, and people preferred menus they could
  change themselves ([Findlater and McGrenere, 2004](https://www.cs.ubc.ca/labs/edapt/papers/findlater2004.pdf)). So Mercator never
  moves a button by itself; only the user does.
- **Names beat bare icons**, and a name that only shows on hover does not exist on a touch screen
  ([Nielsen Norman Group](https://www.nngroup.com/articles/icon-usability/); guidance, not a measurement).
- No study of labelled against unlabelled CAD toolbars was found. Several of these pages were read through search summaries only.

### F4 — Opening on the schematic

- The viewer always opens tab 0, which is Model (`viewer/drawing-viewer.component.ts`). `unfoldDrawing`
  (`editor/editor.component.ts:409`) then opens the tab the browser remembers for the drawing.
- "Model alone" is deliberately not remembered (`keepSketches`, `editor/sketch-panes.ts:343`), as that is how every drawing opens. Once
  a design opens on its schematic, a design left on its board would wrongly come back on the schematic.
- A sheet's name is translated, so nothing may look for the text "Sheet 1".

### F5 — A command on the wrong tab

- Ten schematic commands refuse on the board and say which tab to open.
- Route, Drag, Autoroute, Tune, Keep-out and Place on board switch to the board by themselves.
- **Outline, Zone and Hole do neither.** Read in the code, not tried: points clicked on a sheet would land on the board at those
  coordinates. Opening on the schematic makes that mistake likely, so D6 belongs in the same change as D1.
- Flip finds nothing on a sheet.

### F6 — What customizing allows

- `@mintplayer/preset-diff` takes a tree of any depth. Moving a button in a preset is allowed (TC D8), and what a user changed is kept.
- **A group's id must stay.** Deleting one hides what a user put in it.
- Three things are fixed at window > group > button, and need work for flyouts:
  - `editor/tool-tree.ts` (a nested button would be dropped, and the user's next edit would store it as removed);
  - ng-bootstrap's button bar (a button is one command);
  - the server's check, which takes a name or a command but never both, and ids of one slash (`draw/arcs` passes).
- There is one window arrangement for every drawing (`mercator.toolWindows`, in the browser).
- `toolShown` knows the kind of drawing, not the tab.

### F7 — What ng-bootstrap has

- Its button bar has neither flyouts nor folding groups. Both can be added as options, so nothing changes for who does not use them.
- Its ribbon has split buttons and groups, but a user cannot customize it and it cannot float. Moving to it would throw #822 away.

### F8 — The search that is there

Ctrl+K already opens a search, behind a magnifier without a name. It compares letters with the command's **name** in the page's
language, and with its id and aliases. It knows no descriptions, synonyms, typos or other languages.

**Measured** on 35 questions in three languages, written before any result was seen ("edge of the board", "koper vullen", "arrondir un
angle", "board outlnie"), over the 244 commands that have a description:

| | Right tool first | In the top 3 | In the top 8 |
|---|---|---|---|
| Today | 10 | 11 | 11 |
| A prototype by words, without synonyms | 24 | 29 | 31 |

- The prototype looks for each **word** in the name, the id and the description, in the page's language and in English. It forgives a typo
  and weighs rare words more. Every command already has a description in the three languages, so there is nothing to write for it.
- It takes 13 ms a search without any tuning.
- The four it misses are synonyms: "print" (Plot), "duplicate" (Copy), "parts list" (BOM), "connect two pins" (Wire).
- The questions are Claude's, so the figures compare the two searches; they do not predict what users will type.

**So no trained model is needed.** A language model small enough for a browser is tens of megabytes to download, and it would be worse
at exactly what matters here: names, abbreviations and Dutch trade words. A list of synonyms is readable, testable and costs nothing.

### F9 — Offline

- The search runs in the page, with texts the page already has. It keeps working when the connection drops.
- **Mercator itself does not start offline today.** The service worker caches the app's files (`ngsw-config.json` has no `dataGroups`),
  but not its texts or any answer of the server, and the Mercator PRD's D5 says "online only".
- The cells and rasters of an opened drawing are already kept in the browser's private file system, by their version. The list, the
  drawing's index, the texts and who is signed in are not.
- That store is emptied when another account signs in or the user signs out (`drawing-cache-scope.ts`). **The service worker's cache knows
  no accounts:** it answers by address, and the drawing list has the same address for everyone. Left alone, the next user of a browser
  would see the last one's list when offline.

### F10 — Drawing copper today

The owner, after M1: "I can't even find how to draw copper traces between components their pads." The command exists: ROUTE, a button
without a name between 40 others. Read in the code on 2026-12-18:

- **Nothing on the board leads to it.** Hovering a pad shows no net, a click selects the part, and no text names the tool.
- **The layer a user picks does not reach it.** There are two current layers. Drawing takes the page's; ROUTE, ZONE and KEEPOUT read the one
  in the file (`pcb-probe.ts:87`), which only the template writes, to the schematic's layer. So a route always starts on the top copper.
- **The layer list is the CAD one:** a name such as `F.SilkS`, a colour, and Edit, Snap, Frozen or Hidden. It shows no meaning and no
  current layer.
- **Copper drawn with the plain tools is partly lost.** On a copper layer a polyline is a track. **A line, an arc, a circle or a hatch shows as
  copper on the screen, but is missing from the check, the Gerber files and the 3D view** (`pcb-board-items.ts:278`).
- **Pads without a net:** ROUTE starts there, but the clearance keeps it away from its own pad, and it never ends on another. It says nothing.
- A via only comes from changing layers in ROUTE, or from the autorouter. There is no tool for one.

### F11 — The outline, the parts and the rest today

- **Arcs in an outline are lost** everywhere but on the drawing: the reader takes corners only (`pcb-board-items.ts:286`), so the check, Gerber,
  3D and KiCad get a chord. Rounding a corner with FILLET meets the same.
- **Four lines that make a rectangle are four outlines**, and then there is no board in 3D. Arcs and circles on the layer are ignored. An open
  outline counts as closed, without a word.
- Nothing joins or subtracts shapes. OUTLINE takes shapes from another drawing, but not from the board itself.
- **A part does not move by dragging it:** that draws a selection window. Select it, then drag its one grip. No key turns or flips it
  meanwhile, its tracks stay behind, and the unrouted lines follow only after it is put down.
- Parts waiting for the board are placed one at a time. **There is no automatic placement.** AUTOROUTE works, with a line per pass.
- **PLACE is a dialog that lists a user's own parts only**, without pictures. A built-in part must first be copied on another page.
- The 3D view is the last button but one of the Draw window.

### F12 — How others do this

Two researchers read the programs' own documentation; what a page did not say is left out here.

| | What the active layer does | Copper | Layer change | Outline | Parts |
|---|---|---|---|---|---|
| KiCad 9 | New shapes go on it, it is drawn on top, the others can be dimmed or hidden | Route tool (X); a line on copper is a shape that may have a net, and can be converted to a track | V, adds the via | Shapes on `Edge.Cuts`, closed; shapes can be merged and subtracted | A dialog; R and F while moving |
| EasyEDA Std | "To work on a layer then you must make it the Active layer" | Track tool (W) on the active layer | B, adds the via | **The same Track and Arc tools, with the outline layer active**; a wizard for rectangle, circle and round rectangle | A panel with common parts |
| EasyEDA Pro | | Track (W); Line has "no electrical properties" | | Rectangle, circle, polygon, DXF, or "any type of contour object"; corners rounded afterwards | |
| LibrePCB | | Draw Trace, then click a pad | Page Up/Down, adds the via | One closed polygon | A dialog |
| Altium | | Starts on a pad or on an unrouted line | `*` or the layer's key, adds the via | | A panel, drag or double-click |
| Fusion | | Route, then click | A menu, adds the via | A layer of its own | A panel, drag or double-click |
| EAGLE | A plain line on Top or Bottom is a track: "treated as signals" | ROUTE starts on an unrouted line; the width is typed; it ends by itself, with a beep, when the connection is made | The middle mouse button, adds the via | Plain lines on the layer Dimension | Wait **beside the board**, at its lower left corner |
| Ultiboard | "The layer where any new elements will be placed" | The Line button "places a trace, if the active layer is a copper one"; also Follow-me, Connection machine and the autorouter | Not found | Drawn, from a DXF, or with a Board Wizard | Wait **beside the board**: "Drag them from outside the board outline" |

- **In common:** one active layer; one route tool that starts on a pad; one key to change layers, which adds the via; a closed shape on a layer
  of its own as the outline; R and F while a part moves.
- **EasyEDA Pro's autorouter shows its result first** and changes the board only on "Apply".
- **Flux has Schematic, Layout and 3D as tabs** in one bar. Tinkercad opens on "Basic" parts, with "All" behind a choice.
- **EAGLE and Ultiboard were added on 2026-12-18,** when the owner asked for them. They agree with D34: there too, a line on copper is a track. EAGLE's
  SIGNAL asks whether to join two nets when their pads are picked, which is D48 with a question. Its RATSNEST says "Nothing to do!" when all is
  connected, which is D45's list in one line. What is new is where the parts wait (D49).
  - **How far this goes:** EAGLE's own help pages were read, except MOVE, MIRROR and RIPUP. Of Ultiboard only the 2008 manual's contents and a vendor's
    tutorial could be read, so how it changes layers while routing, and whether tracks follow a part, is not known.
- Sources: EAGLE's help ([ROUTE](https://web.mit.edu/xavid/arch/i386_linux24/help/83.htm), [WIRE](https://web.mit.edu/xavid/arch/i386_linux24/help/100.htm),
  [SIGNAL](https://web.mit.edu/xavid/arch/i386_linux24/help/88.htm), [RATSNEST](https://web.mit.edu/xavid/arch/i386_linux24/help/75.htm),
  [annotation](https://web.mit.edu/xavid/arch/i386_linux24/help/321.htm)), Ultiboard
  ([manual, 2008](https://www.manualslib.com/manual/109320/National-Instruments-Graphical-User-Interface-Ultiboard.html),
  [tutorial](https://www.pcbcart.com/article/content/Ultiboard-PCB-design-tutorial.html)),
  [KiCad](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html), EasyEDA Std
  ([layers](https://docs.easyeda.com/en/PCB/Layers-Tool/), [outline](https://docs.easyeda.com/en/PCB/Board-Outline/),
  [routing](https://docs.easyeda.com/en/PCB/Route/), [library](https://docs.easyeda.com/en/Schematic/Libraries/)), EasyEDA Pro
  ([line](https://prodocs.easyeda.com/en/pcb/place-line/), [outline](https://prodocs.easyeda.com/en/pcb/place-board-outline/),
  [autorouter](https://prodocs.easyeda.com/en/pcb/route-auto-routing/)),
  [LibrePCB](https://librepcb.org/docs/quickstart/create-project/board),
  [Altium](https://www.altium.com/documentation/altium-designer/interactive-routing-pcb),
  [Flux](https://docs.flux.ai/Introduction/getting-started-in-flux--schematic).

## 3. Scenarios

- **SC1** A user makes a PCB design: it opens on the empty schematic, with the schematic's tools beside it.
- **SC2** They click "PCB layout" at the bottom: the tools change to the board's. The board has no outline yet, and the screen says so
  with a button that draws one.
- **SC3** They type "rand" in the search: "Printplaatomtrek" is on top, with its icon and where its button stands. Enter runs it, and
  switches to the board when needed.
- **SC4** They click the Circle button: a circle by its centre, always. They right-click it, or hold it with a finger: the five ways to draw
  a circle, each with its name.
- **SC5** A user who arranged their own windows in #822 opens Mercator after this ships: nothing they made is gone.
- **SC6** On a phone, all of it works with a finger: no hover, no right click.
- **SC7** With the keyboard only: the arrows walk the bar, one key opens a flyout, Escape closes it.
- **SC8** In the field without a connection, they open Mercator and a drawing they had open before. They can look, zoom and measure; the
  editing tools are off and a line says why. Once connected, editing works again without loading the page anew.
- **SC9** On the empty schematic, the parts stand in a panel: resistor, capacitor, LED. They click the resistor and then the sheet, twice, and
  press Escape. They type "ne555" and place the one Mercator ships, without visiting another page.
- **SC10** On the board, "4 parts to place" has a button that places them all. They drag one by its body, press R to turn it, and see the
  unrouted lines move along.
- **SC11** They point at a pad: its net lights up. They click Route (or double-click the pad), draw to the other pad and click: a copper track.
  Halfway they choose the bottom copper: a via appears and the track goes on there.
- **SC12** They choose "Outline" in the layers, and draw two lines and an arc that meet: the board's edge, with its round side in 3D and in the
  Gerber files. They select a circle and a rectangle and join them into one edge.
- **SC13** Autoroute shows what it found, "11 of 12 connections". They keep it, and draw the last one themselves.
- **SC14** One click on "3D" at the end of the tabs shows the board, from the schematic as well as from the layout.
- **SC15** They click "Enclosure" after it: the case's drawing, with the board standing in it. They move the USB socket on the board: its cut-out in
  the case goes along. They move a mounting hole in the case: the board's hole goes along, in the layout and in 3D.

## 4. Decisions

### The owner's (2026-12-18)

- **D1 — A PCB design opens on its schematic.** From there the board is easy to reach, and so is the outline.
- **D2 — Build on what users can already change** (#822). New features in ng-bootstrap are allowed for it.
- **D3 — A tool search without third-party services**, which keeps working without a connection.
- **D21 — Everyone gets the new layout** (Q1). "I'm pretty sure other people haven't created accounts or custom UI's yet."
- **D22 — The dock, with a good layout as shipped; no ribbon** (Q2). "The ribbon would be interesting too, but I think we should be fine
  with just the BsDock, and a good default-shipped layout. We just need to make sure the default-shipped layouts for Pythagoras and
  AutoCAD aren't too cluttered and users can find the buttons they're looking for easily."
- **D23 — A left click runs the button's default action; a right click opens the list of sub-commands** (Q3).
- **D24 — No names beside the icons** (Q4): "as long as the icons are informative (I think they are) and the commands are properly sorted
  and grouped."
- **D25 — Offline is for viewing, never for editing** (Q5), by letting Angular's service worker cache the requests that open a drawing.

- **D31 — The board's work must be easy** (the owner's second round, after M1). In the owner's words:

  - **The schematic:** "the default/custom components list should probably be a panel of its own, so users can easily place components on the
    schematic".
  - **The PCB layout:** "users should be able to move/rearrange the parts, easily draw the outline (any combined shape), easily open the 3D
    viewer, easily draw the copper-lines, easily place VIAs to swap between layers". "The layers should probably have meaning -
    copper-top/copper-bottom/silkscreen-top/outline/... - drawing lines on a layer could perhaps correspond to what that layer stands for
    (copper line, ...) - check how other applications do that stuff. I can't even find how to draw copper traces between components their
    pads".
  - "The autoplace + autoroute functionality", and "The 3D viewer".

- **D55 — A design has four views, and they stay in sync** (the owner's third round, during M7). In the owner's words: "The schematic", "the PCB
  layout", "the 3D viewer", "But also: the enclosure, which is a normal drawing, in the same project as the other data. All of these should be
  able to move in-sync".

- **D47 — One pull request for everything in this repository** (Q6), queued when it is done: "Single pull-request - yes when done you can queue
  it". ng-bootstrap's is its own (D20).

### Claude's proposals

**Opening and switching**

- **D4 — The remembered tab wins over D1.** Only a design the browser has no tab for opens on its first sheet. For a design, "the board
  alone" is remembered too (F4). A design without a sheet opens on its board.
- **D5 — In a PCB design the Model tab is called "PCB layout"** ("Printplaat", "Circuit imprimé"), and it has an icon. "Model" means
  nothing to who draws a circuit. Only the shown name changes; the file, the commands and every other drawing keep Model.
- **D6 — A command that belongs to the other tab switches to it.** Outline, Zone, Hole and Flip do what Route does already. A schematic
  command typed on the board goes to the sheet last open.
- **D7 — A board without an outline says so**, in the middle of the empty board: "This board has no outline yet", with "Draw the outline"
  and "From a drawing…". It is gone once there is one.

**Less at once**

- **D8 — Tools follow the situation:** CAD drawing, schematic, board, symbol, footprint. A button of a preset may name the situations it is
  for; without one it always shows. The situation is the drawing's kind and the active tab. While customizing every button shows (TC D12).
- **D9 — Flyouts.** Variants of one command share a button with a corner triangle.
  - **A click always runs the same command** (D23): the first of its list. The button and its icon never change, unlike KiCad's and Altium's,
    which show the tool used last. What a button does can be learned once. Who wants another default puts it first while customizing.
  - A right click opens the list, with icon, name and key. **A finger holds the button, and the keyboard has a key for it**, as neither has
    a right click. The triangle only marks the button; it is too small to aim at.
- **D10 — Groups get a visible name and fold.** The browser remembers which are folded; a preset says which start folded. These names are
  what carries D24: icons without names are found by their group.
- **D11 — The tools stand beside the drawing**, docked, instead of over it. Each set ships its own arrangement (D12). A user can still
  float every window.
- **D12 — The three sets stay, and each gets a tidy layout** (D21, D22): "All tools", AutoCAD and Pythagoras, with their ids. There is no
  fourth set. §6 is the content they share; they differ in their line tools, as today, and in how they look:
  - **"All tools" and Pythagoras:** one column at the left, with panels named by verb, as in the owner's picture.
  - **AutoCAD:** Draw at the left edge and Modify at the right, as in its classic workspace, with its names for the groups (Draw, Modify,
    Annotation, Layers, Block, Utilities).
  - Who had arranged windows starts over with the new layout. That is the owner's account at most (D21). Changes of buttons are kept.
- **D13 — Nothing is removed.** Each command keeps a place in every set: its own button, a flyout, or a folded group (TC D1).
- **D14 — The window arrangement is kept per situation** when the windows differ per situation. S3 says whether the dock can do that, or
  whether the windows stay the same and only their buttons follow the tab.
- **D26 — On a phone the drawing gets at least 60% of the height.** One row of buttons on top, with the rest behind "More"; the tools come
  up as a sheet from below when asked for, and go when one is chosen; the drafting toggles join that sheet.

- **D61 — One "Tools" column.** In "All tools" and Pythagoras all tools stand in one window (the pane `draw`), in groups by verb that fold under their
  names. In AutoCAD they are two windows, Draw and Modify.
  - **Why one:** the column scrolls and folds as a whole. Four windows under each other would each scroll on a laptop's screen, and folding a group
    in one would give no room to the next. On a phone one window is exactly the one row with "More" of D26. The top bar loses eleven toggles.
  - **No shipped id disappears** (TC D8). The windows and groups that hold nothing of the set any more stay in it as *spare* ones: they show only when
    the user has something in them. So a change made before this still finds its window and its group.
- **D62 — Where a group starts folded depends on the situation** (D10): "Draw" is open in a CAD drawing and folded in a schematic. The browser remembers
  per situation what the user folded. There are four: a drawing, a sheet of a design, its board, and a part (a symbol or a footprint).
- **D63 — The panels stand at the right**, across from the tools: Parts on a sheet; what is left and the layers on the board. Above the tools, as §6 first
  had it, they would leave the tools half a column. The tools stay at the same place on each tab.
  - While two sketches stand side by side, a click in the other one changes the tools but moves no window.
- **D64 — On a narrow screen (under 992 px) every bar is one row.** Wrapped, the four bars took six rows and left the drawing 43% of a phone's height,
  with no room for a single row of tools. Now it has 61% (D26).
  - **The top bar is a `<bs-priority-nav>`** (the owner's idea, 2026-12-18). What does not fit stands behind "More" with its name beside its icon, the
    least important first: Undo and Redo stay longest, then the Windows menu, then each window's button. The name, the save state, the command line and the
    search always stay.
  - **Only on a narrow screen.** The nav draws each item three times (to measure it, in the bar, in the menu), and a wide bar fits in one row anyway. The
    name stays outside it, because its text box must exist once.
  - **The tools** are one row under the drawing, with the rest behind the button bar's own "More". **The tabs, the toggles and the coordinates** are rows
    that scroll sideways, without a scroll bar for a finger.
  - D26's sheet from below is dropped: the menus of "More" do what it was for.
- **D66 — A window that opens beside the drawing for the first time is as wide as the default layout has it, and the drawing alone makes room.** The dock
  gives such a window a third of the split, and takes that from the tools too. Going from the default set to AutoCAD's, Modify came at 501 px and Draw
  shrank from 228 to 151 px, four buttons a row. Now both have 229 px.
  - Where that would leave the drawing less than 320 px, the dock's shares stay. A window that stood somewhere before opens there again, as it did.
  - On a phone a new window opens among the tabs of the Customize window. It came in front, so the field that asks its name was gone at once. Customize
    stays in front now.
  - A window that leaves the set stays on the page, hidden, as the dock keeps it. Its title was still read then, which threw an error on every render while
    customizing; that was so on master too.

**Finding by name**

- **D15 — The search is a visible box in the top bar**, "Search tools", with Ctrl+K as its key. On a phone it is the magnifier it is today.
  **Changed (owner, 2026-12-23):** the drawing's toolbar has no magnifier any more. It also showed beside the header's box on a
  wide page, because the rule that hid it did not reach a toolbar in the dock. On a phone the magnifier is in the page's header,
  which has 66 px free at 360 px wide.
- **D16 — It searches by word**, as the prototype does: name, id, aliases, description, in the page's language and English, with typos.
  - It never hides a command that is of no use here. It lists it lower, and says why ("on the PCB layout") or switches (D6).
  - A result shows its icon, name, key and where its button stands, so the user finds it there the next time.
- **D17 — Synonyms are a list in the texts**, per command and language, beside the name and the description.
  - The questions of F8, and each one a user reports, become a test: the right tool must be in the top 3.
- **D18 — The engine is a library of its own** (TC D2): it knows words, weights and languages, and nothing of Mercator. What a user
  types is not sent anywhere.

**Customizing**

- **D19 — A user can change flyouts as they change groups:** make one by putting a button in another, take it out, reorder it. The server
  takes the third level under the rules the other two have.
- **D20 — The widgets go into ng-bootstrap first:** the flyout, the named folding group, and their customizing. One pull request there, one
  here.

**Viewing offline (D25). Postponed by the owner on 2026-12-18; the decisions stay for when it is picked up.**

- **D27 — What opens offline is what was opened before**, on that device: the app, the lists, and those drawings. Any other drawing says it
  needs a connection.
- **D28 — Network first.** With a connection the server's answer always wins, after a short wait at most. A kept answer is only for when
  there is none, so nobody looks at an old drawing unknowingly. Offline, a line says when the drawing was last fetched.
- **D29 — Offline, the drawing is read-only.** The editing tools are off, with the reason. Nothing is queued for later.
- **D30 — The service worker's copies belong to the account**, as the private store does (F9): they are emptied at a sign-out and when
  another account signs in, by the same code. A test signs in as a second user, goes offline, and must not see the first one's list.

**The layers mean something (D31)**

- **D32 — One current layer.** What a user picks is what every tool uses: the drawing tools, Route, Zone and Keep-out. A board opens with the
  top copper, a sheet with the schematic's layer. Each tab remembers its own.
- **D33 — On a board the layer list speaks plainly and is clicked to choose:** "Copper, top", with `F.Cu` small beside it. Groups in the order of
  use: Copper, Outline, Silkscreen, Keep-out, then the folded rest (mask, paste, assembly, courtyard). The current one is marked, and a
  switch dims the others. Another drawing's list stays as it is.
- **D34 — The layer decides what is drawn** (D31, as EasyEDA Std does):

  | Current layer | Line, Polyline | Arc, Circle | Rectangle, Polygon | Hatch |
  |---|---|---|---|---|
  | Copper | **A track: the Route tool starts** | A copper shape with the net it touches | A copper area (Zone) | A copper area |
  | Outline | A part of the board's edge | A part of the edge | An edge, or a cut-out inside one | refused, with the reason |
  | Keep-out | refused, with the reason | refused | A keep-out area | A keep-out area |
  | Silkscreen and the rest | A drawn line | A drawn shape | A drawn shape | A drawn fill |

  - It works both ways: Route, Zone, Outline, Keep-out and Hole go to the layer they need, and the user's layer is back when they end.
  - The trap: who wants a copper line that ignores the rules, for an antenna or a logo. Route's "highlight" mode allows it, and says what it hits.
- **D35 — What looks like copper is copper.** Every line, arc, circle and fill on a copper layer is in the check, the Gerber files and the 3D view.
  This is a defect today (F10), whatever becomes of D34.

**The outline: any shape (D31)**

- **D36 — Whatever closes on the outline layer is the edge:** lines, arcs, circles and polylines that meet, within a small tolerance. Arcs stay
  round in the check, in 3D, in the Gerber files and for KiCad. A closed shape inside another is a cut-out.
- **D37 — An outline that does not close says where:** a mark at each gap on the board, an error in the check, and the hint of D7 says "The outline
  is open in 2 places" with a button that goes there.
- **D38 — Shapes can be joined, subtracted and intersected.** They are ordinary editing commands for closed shapes, in any drawing: UNION,
  SUBTRACT and INTERSECT, as in AutoCAD. OUTLINE gets a circle, a rounded rectangle and "from the selected shapes".
  - Arcs stay arcs (`libs/mercator/core/src/combine.ts`), where Clipper, which the fills use, would make hundreds of short lines of them. One rule
    decides: every edge is cut where shapes meet, and a piece stays when the result lies on exactly one side of it.
  - When the edges found do not close, nothing changes and the command line says so. It never shows half a result.
  - A shape the result leaves as it was keeps its handle, and a round hole is a circle.

**Copper, vias and parts (D31)**

- **D39 — Route is found at the pad.** Pointing at a pad shows its net and lights up what belongs to it. A double click on a pad or on an
  unrouted line starts Route there, and so does its key with the pointer on one. While it runs, the strip says the net, the layer and the width.
- **D40 — Choosing another copper layer while routing adds the via** and goes on there: by its key, or by a click in the layer list. The width
  can be typed.
- **D41 — VIA places a via by itself,** again and again until Escape, with the net of what is under it.
- **D42 — Pads without a net can be joined by a track.** S5 says how: a new net for both pads, or the schematic's own. Until then Route says why
  it cannot.
- **D50 — A running command's options stand in a row, not in a list** (found in the browser on 2026-12-18). The command line shows itself while a
  command asks for something, with the options above its field. ROUTE's eight took 12 rem of the board, and a click meant for a pad there chose
  "Posture". The row was already there for phones (surveying PRD D4), and it counts for every width now.
  - ROUTE offers only the vias that the board can have: V with two copper layers, and B and M from three layers on.
- **D51 — PLACE numbers a part at once** (R3 beside R1 and R2), on a sheet as it already did on the board. Found in the browser on 2026-12-18: two
  LEDs that were both "LED?" had nets of one name, and a track from the one put its label at the other. ANNOTATE stays, to number again by place.
  - A net is found by its pins now, never by its name, so a design that still holds parts without a number is safe too.
- **D52 — Route and Via take a click where it is,** without object snap. They find the pad, the via or the track under it themselves, and a track starts
  and ends in the middle of a pad. With object snap, a click near a pad's corner started a loose track there.
- **D48 — A track that joins two nets joins them on the schematic too,** with a label of one name at a pin of each (S5's answer).
  - **Why not a net of the board's own:** `boardSync` (`pcb-board-sync.ts`) writes the design's nets anew from the sheets at every change there.
    Such a net would be gone, and its pads would be loose again. It is also the owner's word for PLACE on the board: "Schematic follows".
  - **Why labels, not a wire:** a wire has to find its way between the parts already drawn. A label needs no room, and joins across sheets.
  - **A pad nobody wired is not without a net.** The netlist gives every pin one, "Net-(R1-1)". So Route saw two loose pads as two nets, and kept
    its distance. It takes a net along when one pin is all it has and no label names it. Two nets with more than that stay apart.
  - The name is the one that one of them has, else NET1, NET2. The label is local on one sheet and global across two.
  - A part that stands on the board alone has no pins to join yet. The track is drawn, and the message says what is left to do.
- **D43 — A part moves by dragging it,** without a tool. R turns it and F flips it meanwhile, and the unrouted lines follow live. Tracks that end
  on it follow when there is room (S6); otherwise those ends go, and the unrouted line is back.
  - **Why dragging does more than MOVE:** MOVE and ROTATE stay the general commands, and leave the tracks where they are, as in KiCad. Dragging a part,
    or its grip, or MOVEPART takes the tracks along.
  - Several selected parts move as one. A part between two grid lines comes onto the board's grid; typed coordinates are taken exactly.
  - A part is taken at everything it draws, except its texts. The cursor says so. Shift still draws a selection window from there.
- **D53 — A track that follows never crosses over, doubles back or circles a pad** (found in the browser on 2026-12-18). Turning an LED swaps its two
  pins, so its nets cross. The router then found a way once round the connector's pad and back beside itself. It was allowed, and nobody would draw it.
  Such a track comes off, and the message says how many did: the unrouted line shows better what there is to solve, with a via or by turning the part.

**Parts, automatic work and 3D (D31)**

- **D44 — The parts are a panel of their own,** beside the schematic. On the board it lists what still has to be placed.
  - It opens on **Basics**, about 30 parts in groups, drawn as their symbols. Then "Mine", "In this design", and one search over those and
    everything Mercator ships.
  - Click and then click on the sheet, until Escape; or drag it there. R and M turn and mirror it.
  - A built-in part is copied into the user's library as it is placed. That keeps "copies, never links" without the trip to another page.
  - PLACE opens the panel, with its search ready. On a phone it comes up from below.
- **D45 — The board has a list of what is left,** on top of its panel: parts to place, the outline, connections to make, the check. Each line has
  its number and its button: Place all, Draw the outline, Route, Autoroute, Check. It is the answer to "what now?" without a manual.
  - **Place all** arranges the waiting parts: those that share connections together, connectors at an edge, none overlapping, all inside the
    outline when there is one. It also works on a selection.
  - **Autoroute and Place all show their result first,** with what they reached, and "Keep" or "Discard". Nothing changes before that.
    - The question stands over the drawing with a button for each answer, and the letters work too. The command line stays hidden for it.
    - While they work, the same place says how far they are, with "Stop": that shows the best so far. Escape ends the command and changes nothing.
    - Autoroute no longer asks "all or selected" first: it takes the nets of what is selected, or all of them.
    - Selected parts that Place all moves lose their tracks, because each goes its own way. The message says how many.
- **D49 — The parts can wait beside the board** (F12: EAGLE and Ultiboard). "Place all" has two ways: arranged on the board (D45), or set out in rows
  beside the outline, to be dragged in one by one (D43). The second needs no guess about what goes where, and it is what their users know.
- **D60 — A part's name is always readable** (M8; KiCad's "keep upright"). Placing, moving, flipping and Place all turn it round in its own place when
  it would stand upside down. On the bottom it is backward in the drawing, which looks through the board from above, so that it reads right on the
  board itself. Before this it read right on the screen and came out mirrored on the board.
- **D46 — A design's tabs follow the work: the sheets, then PCB layout, then 3D.** The last opens the 3D view beside the board, from anywhere in the
  design.

- **D54 — The Basics are 35 of KiCad's parts, picked by hand** (`basics.json` in the pack builder), each for surface mounting, for through holes, or
  for both. A switch on the panel says which is meant, and the browser remembers it.
  - It starts on surface mounting, as fabs assemble it and most boards are made so. A hobbyist who solders by hand wants the other: **the owner
    may turn this around**, it is one word.
  - The pack build checks every one: the component and its footprint exist, and every pin has a pad. A list that no longer agrees with the
    libraries fails the build, so no Basic ships that cannot be placed.
  - They are one file of 30 KB with all they name. A first resistor stands on the sheet 1.3 s after the click, with the copy into the user's own
    parts; the next takes 0.15 s. The server fetches their 3D models when it starts, so none has to be waited for.
  - The search over all 25,000 shipped parts is ready 1.4 s after its first letter, and then answers in 1 to 16 ms.

**The enclosure (D55)**

Most of it exists since the PCB design's P5, and nobody finds it. OUTLINE's Drawing option takes the board's edge, cut-outs and holes from a drawing,
XREF shows the board in a drawing, and both follow what they show, within a second when both are open. What is missing is below.

- **D56 — "Enclosure" is the tab after 3D.** It opens the enclosure's drawing, and that drawing has the same tabs, which lead back to the sheets, the
  board and 3D. So four views of one thing feel like one document, although they are two.
  - Which drawing: the one the board takes its edge from, or any of the user's that shows the board, the last changed first. With none, it offers to
    make one or to choose one. A design with several has a tab for each, by its name.
  - The list of the user's drawings says what each of them links to (`links`, which every save has stated since P5), so finding them reads no other
    drawing and costs no request of its own.
  - A new one is in millimetres at full size (not a survey's metres at 1:500), stands in the design's project, and shows the board at once. A design
    without a project gets one, named after it: `POST /api/mercator/projects/beside`, under the rules and the quota of a project's own save. A
    project that is full leaves the enclosure out of it, which is no reason to have none.
  - An enclosure is typed and read in mm and degrees, as a PCB drawing is, and shows no coordinate system. Tried: with the user's own units, a hole of
    4 was 4 m.
  - The tabs are links, so Ctrl+click opens the other drawing beside this one (D59). A link to a design names its view in the address
    (`?view=board`), which goes away once it is shown.
  - The edge comes from where it was drawn first. A board that has one shows it in the enclosure. A board without one takes it from the enclosure's
    drawing, with one button there.
- **D57 — What is tied moves along.** TIE joins a cut-out to a connector. Today a moved connector only gives a warning (D22 of the PCB PRD). Now the
  cut-out moves by as much, as one step of the enclosure's own undo.
  - The other way too: a tied cut-out that the user moves takes its connector on the board along, with its tracks (D43).
  - **The tie remembers where its two sides were when they last agreed** (the connector, and the box of the shape), so each drawing can tell which side
    moved, and by how much. Each drawing changes only itself, when it has the edit lease: the enclosure as it copies the board again, the design as it
    reads the enclosure.
  - **When both moved, the later one counts:** the drawing that was changed last keeps its place, and the other follows.
  - A shape that was made larger or smaller has not moved, so its connector stays. A shape that is gone takes its tie with it.
  - A connector that the user moved away again is not taken back: the cut-out follows that one.
  - Until the other drawing has followed, the Links window says what waits.
  - A frozen side takes no moves, and the warning stays for that, and for a connector that is gone.
- **D58 — The enclosure is seen from the board and in 3D.** On the board its lines stand behind the copper, locked, with a switch. In 3D they are lines
  around the board. They are lines, because an enclosure is a flat drawing: it says nothing about heights.
  - They are read from the enclosure and drawn over the design, never stored in it: no shapes to select, export, or check. The board that the enclosure
    shows is left out, and so are texts, fills and hidden layers.
  - **Since the enclosure has a case** (2026-12-20, `docs/mercator_multi_board_PRD.md` §8.4 item 11), the board's 3D window shows that case. The lines are for an enclosure without one.
- **D59 — Both at once, beside each other, in two browser tabs** (S8). Each saves within a second and the other follows it. With D58 the board already
  shows its enclosure, and the enclosure its board, so a second document in a pane would add little.

**Leaving a drawing**

- **D65 — A link of the app waits until the drawing is saved.** The editor saves one second after the last change. Closing the browser's tab asked first, but a
  link inside the app (the menu, or the tabs of D56) took the page away at once, and that second's changes were lost. This was so in production. The browser
  test of SC15 found it: the new enclosure was left before its reference to the board was saved, so the design never got its Enclosure tab.
  - The drawing's route has a `canDeactivate` that saves what waits and lets the page go when the server has it. Tried: 316 ms from the click to the next page.
    A drawing without changes is left at once.
  - **When it cannot be saved** (the server refuses, another browser holds the drawing, or 10 s pass), a question says that the last changes are lost, with
    "Stay" in front. Tried with a server that answers 503: staying keeps the drawing, and leaving again saves once the server does.

## 5. Questions for the owner

**All answered on 2026-12-18** (D21–D25, D47). They stay here for the options that were weighed.

- **Q1 — Which set does a user get who never chose one?** TC D23 says "All tools", so that no button disappears.
  - A: "Essential", for everyone who never chose or changed a set. **Recommended:** the clutter is what a new user meets first. The trap: an
    existing user sees their buttons move one day. A message with a button that brings "All tools" back softens that.
  - B: "Essential" for new accounts only. Nobody is surprised, but the owner's own account and every current user keep the clutter.
  - C: "All tools" stays. Then this only helps who finds the setting.
- **Q2 — One column at the side (D11), or a ribbon on top?** **Recommended:** the column, as in Pythagoras. It leaves the drawing's height
  alone, works with the dock and keeps customizing. A ribbon is more familiar to AutoCAD users, but cannot be customized today (F7).
- **Q3 — What does a click on a flyout button do?**
  - A: it runs the command used last, and the triangle opens the list, as in KiCad and Altium. **Recommended:** fast for who repeats a tool.
    The trap: the button's icon changes, so it is not where the eye expects it.
  - B: it always opens the list. Simpler to learn, one click more each time.
- **Q4 — Should the tools show their names beside the icons?** **Recommended:** only for the few that matter most in a situation (Outline on
  the board, Place part on the schematic), and for everything in flyouts and search. Names everywhere would double the column's width.
- **Q5 — Should Mercator start and edit without a connection?** **Recommended:** not in this work. The search will not stand in its way. It
  means keeping texts and drawings in the browser and merging edits made meanwhile, and it reverses D5 of the Mercator PRD. If wanted,
  it deserves an issue of its own.
- **Q6 — One pull request for everything, or one per group of milestones?** **Recommended:** one per group, so that what is finished helps at once and
  D35's defect is gone from production first. The trap: the buttons move twice, once for the new tools and once for the tidy layouts. The owner chose one
  for everything (D47).

## 6. The content of the layouts (a first draft, for the owner to correct)

`▾` is a flyout, with its commands in brackets; a click runs the first (D9). *Folded* groups show only their name.

**This is the draft the sets were made from.** What ships is `tool-presets.ts`. It differs where a command can stand in one place only: Edit has the same
twelve buttons everywhere, and placing parts is one group for the schematic and the board. The panels stand at the right (D63).

**Every situation**
- **Navigate:** Select ▾ (Select, Lasso, Quick select), Pan, Zoom ▾ (Extents, Window, In, Out), Measure ▾ (Distance, Area, Angle, Point).
- **Properties:** Layers, Properties, Match properties.

**CAD drawing** (about 41 visible, with the seven above)
- **Create:** Line, Polyline, Construction line ▾ (XLine, Ray), Parallel ▾ (Parallel, Perpendicular, Draw parallel, Bisector), Circle ▾ (5),
  Arc ▾ (4), Ellipse ▾ (3), Spline, Rectangle, Polygon, Plane, Point, Symbol, Text ▾ (Text, Multiline).
- **Edit:** Move, Copy, Rotate, Scale, Mirror, Stretch, Array ▾ (4), Offset, Trim ▾, Extend ▾, Break ▾, Join, Corner ▾ (Fillet, Chamfer),
  Erase, Explode.
- **Dimensions:** Dimension ▾ (8), Chained ▾ (Baseline, Continue), Leader ▾, Edit dimension ▾, Labels and tables ▾.
- *Folded:* Survey, Sheets and plot, Insert, Organise, Coordinate systems, More editing.

**Schematic** (about 24 visible)
- The **Parts** panel (D44) stands above these.
- **Place:** **Place part**, Power, Wire ▾ (Wire, Bus), Net label ▾ (Label, Global, Hierarchical), No connect, Junction, Sheet symbol, Add unit.
- **Check:** Annotate, Check the schematic, Swap ▾ (Pins, Gates).
- **Edit:** Move, Copy, Rotate, Mirror, Erase, Text ▾.
- *Folded:* Library, Outputs, Draw, Sheets and plot, More editing.

**PCB layout** (about 30 visible)
- The **Board** panel (what is left, D45) and the layers (D33) stand above these.
- **Board:** **Board outline** ▾ (Rectangle, Circle, Rounded, From shapes), Combine ▾ (Join, Subtract, Intersect), Hole, Keep-out, Setup ▾
  (Board setup, Stack-up, Rules).
- **Parts:** Place ▾ (Place on board, Place all), Flip, Move, Rotate, Erase.
- **Copper:** **Route** ▾ (Route, Differential pair, Drag, Rip up), Via, Autoroute, Zone, Teardrops, Lengths ▾ (Group, Tune, Lengths).
- **Check and make:** Check the board, 3D view, BOM, Fabrication files, Text ▾, Export ▾ (Board, KiCad), Silkscreen image, Variants, Freeze.
- *Folded:* Draw, Dimensions, Sheets and plot, More editing.

**Symbol and footprint:** their own tools of `docs/mercator_pcb_PRD.md` §5.4 first, then Create and Edit as in a CAD drawing.

The counts are by hand. A test counts them once the set exists.

## 7. Spikes

- **S1 — A third level in a stored change.** Take real diffs of #822, resolve them over a preset with flyouts, and check that nothing a user
  made is lost: a moved button, a removed group, a group of their own, a button now inside a flyout.
  - **Answer (2026-12-18): the engine needs nothing.** `@mintplayer/preset-diff` reads only ids, places and children, and its generated test trees are
    four levels deep. A change names a button wherever the preset has it, so a button the user had moved stays where they put it, and one they
    removed stays out of the flyout.
  - What is missing is the kind: a flyout the user made has no name and no command, and the server refuses a change without either. So the stored data gets
    a mark `flyout`, and an id may start with `fly:` (a preset's flyout).
- **S2 — A flyout by touch.** Holding a button in the bar, with Chromium's touch emulation and the owner's phone: no text selection, no
  context menu of the browser, no clash with the 600 ms hold that starts a drag while customizing.
  - **Answer (2026-12-18): it works with the emulation.** A hold of half a second opens the list, which stays open when the finger lifts. Nothing was selected, and
    the browser's own menu did not come. A tap on an item ran it. The owner's phone has not tried it.
- **S3 — Windows per situation in the dock.** Switch between a schematic and a board arrangement: do a closed, a floating and a tabbed
  window each come back where they were? Decides D14.
  - **Answer (2026-12-18): yes, so D14 holds as written.** An arrangement is one value (the dock's `layout`). Another one with a window closed and one
    moved, and back again, took 84 and 66 ms; every window stood exactly where it was, and the drawing's canvas and the Parts window were still the same ones,
    with their contents.
- **S4 — Opening a drawing offline.** List every request from a cold start to a drawing on screen, and which of them the service worker can
  keep. Open points: the session check, requests for part of a file (PDFs and large pictures), what a worker requests, and whether
  Angular's service worker can be told to empty its data, or its caches have to be deleted by name.
  - **Postponed with M12.** What reading the code showed, for whoever picks it up:
    - The cells and rasters are already in the private store. Missing are the drawing's index (`GET /api/mercator/drawings/{key}`), its files, the
      settings and the account's fonts, all under `/api/mercator`, where the service worker may keep them.
    - **Open, the owner's to decide:** the texts come from `/spark/translations` and `/spark/culture`, the same for everyone, but `docs/guide-pwa.md` and
      `tools/verify-ngsw-config.test.mjs` let nothing under `/spark` come from a cache. Without texts the app shows its keys.
    - Without a connection, Angular's worker answers 504 instead of failing the request, so "offline" is 504 as well as a failed fetch.
    - A drawing opened without a connection is read-only by itself: editing needs the lease, which the server gives.
    - Deleting a cache by name does not reach a worker that has it open: its entries have to be deleted.
    - **Fixed now, because it was wrong already:** a sign-in check that reached no server counted as a sign-out, which emptied the private store. Opening
      the app without a connection deleted the kept drawings (`SparkAuthService.confirmed`).

- **S5 — A track between pads without a net** (D42). **Answered by reading the code on 2026-12-18: D48.** The net list comes from the sheets alone.
- **S6 — Tracks that follow a part** (D43). Stretch the last segments, or let the router redo them, on the sample board: which looks right, and is
  it fast enough while dragging? **Answered on 2026-12-18: first the one, then the other.**
  - A track keeps as much of itself as it can. From its last corner back, the first that reaches the pad's new place at 45° without touching anything
    is taken; then the shortest with a square corner; then the router's way round what stands between.
  - Measured with a part of 64 pads among 2,000 tracks: 36 ms a place when the ways are free, 191 ms when every one must go round something. While
    dragging, the search round gets 12 ms, which makes 24 ms a place. The drop gets up to 2 s.
- **S7 — Placing automatically** (D45). Which simple method gives a board a person would keep, on three designs of 10, 30 and 80 parts? Measure the
  length of the unrouted lines, overlaps and time, beside a placement by hand.
  - **Answer: greedy by connections, then taking a few related parts off and putting them back better,** thousands of times (`auto-place.ts` in
    `mercator-pcb`). Supply nets count for little, a small capacitor of two supplies belongs to the chip nearest to it on the schematic, a connector lies along
    the edge, and a mounting hole goes to a corner.

    | Parts | Board (mm) | Rows | First arrangement | Result | Time | Our router then |
    |---|---|---|---|---|---|---|
    | 10 | 32 × 24 | 220 mm | 114 mm | 105 mm | 0.4 s | 17 of 17, 2 vias, no errors |
    | 30 | 55 × 42 | 999 mm | 544 mm | 426 mm | 1.1 s | 58 of 58, 23 vias, no errors |
    | 80 | 94 × 71 | 3448 mm | 1882 mm | 1521 mm | 1.6 s | 165 of 165, 110 vias, no errors |

  - The designs are made by a program (`makeDesign`), with blocks of a chip, its capacitors, resistors, an LED and a header. **No placement by hand was
    measured beside it**: there is no design of ours that a person placed.
  - The search must be allowed to get worse for a while. With a sixth of today's freedom, the order of the parts in the list made 25% difference (414 to
    531 mm for 30 parts); now it makes 7%, in the same time.
  - A header with only its short end at the edge must cost much, or it saves wire by standing upright in the middle of a large board.

- **S8 — Two documents that follow each other** (D57, D59). First: a connector and its tied cut-out, moved on each side in turn, with both open and
  with one closed. Does it come to rest after one update on each side, and what happens when both moved meanwhile? Second: a read-only view of another
  document in a pane of the dock. What does it cost in memory and opening time?
  - **Answer to the first: yes.** Moving the connector takes one update (the enclosure's), moving the cut-out two (the design follows, then the enclosure
    copies the board and finds that they agree). `document-ties.test.ts` plays both sides, also with one closed, with both moved, and with a second move
    before the first was answered. `enclosure.spec.ts` does it with a real design and a real drawing, and two browser tabs did it too (M14).
  - **The second was not measured.** The editor has one viewer, with one worker, one edit lease and one undo, and every window talks to it. A second
    document in a pane means a second one of each. D58 gives most of what that was wanted for, so two browser tabs do the rest (D59).

## 8. Plan

Each milestone ends in a working app, as a commit on the branch. One pull request here (D47) and one in ng-bootstrap (D20).

- [x] **M1 — The design's opening** (D1, D4–D7). Built on 2026-12-18 and tried in the browser; its tests run with the rest at the end.
  - A command says which space of a design it belongs to (`CommandInfo.pcbSpace`), and the viewer goes there before it starts. This replaced
    Route's own switch. Besides D6's four, it covers Drag, Autoroute, Rip up, Keep-out, Tune and Silkscreen image.
  - PINSWAP stays where the user is: it takes a part on the board too, which is where a router wants it. GATESWAP goes to the sheet.
  - The board's hint stands in the middle of an empty board, and at its top once parts are placed. It is away while a command runs.
  - **Found on the way:** an empty board showed about a metre of space, on which a 40 × 30 mm outline was a speck. An empty design shows a
    Eurocard's room now, and an empty symbol or footprint a few centimetres.
- [x] **M2 — Finding by name, and 3D** (D15–D18, D46): the search with F8's questions as its test, the order of the tabs, and the 3D tab.
  - "copper line" gave the copper fill before Route in the browser, so Route has those words now.
- [x] **M3 — The layers mean something** (D32–D35).
  - The current layer is the user's for the visit. The drawing's header keeps its own, so choosing a layer is no change to save.
  - **Found on the way:** copper drawn as a polyline kept only its last run as an obstacle for Route, because the router replaces an item added
    twice under one id. `addFixedTrack` in `router.pg` takes the whole line.
- [x] **M4 — An outline of any shape** (D36–D38). Tried: a board with round corners, a notch, a tab and a hole, and it stood like that in 3D.
- [x] **M5 — Copper and vias** (S5; D39–D42, D48, D50–D52). Tried on a new design: two LEDs and a connector, joined by a track and by a track that
  changes to the bottom copper half-way. The labels stood at the right pins, one undo took back the track and its labels, and the check found only
  the four pins that nothing is joined to.
  - **Found on the way:** V on an inner layer made a blind via from there to the top, whatever the rules allowed. It goes through the board now.
- [x] **M6 — Moving parts** (S6; D43, D53). Tried: dragging, R and F while dragging, two parts at once, MOVEPART, a flick that ends before the board is
  read, and one undo for all of it.
  - **Found on the way:** PLACE on the board snapped to 1.27 mm whatever the board's grid was. It takes the board's grid now.
- [x] **M7 — The parts panel** (D44, D54), and the board's list of what is left (D45, with what exists by then). Tried: a Basic by a click, by dragging and
  by the keyboard alone (type, Enter, R, click), shipped parts with their footprints, the parts that wait, the Dutch words ("elco", "potmeter",
  "zekering"), and the board's list through placing and drawing.
  - PLACE has no dialog any more: it opens the panel with its search ready. PLACEBOARD goes on with the next part until Enter.
  - **Found on the way:** every component of an imported design (EAGLE, EasyEDA, KiCad) had an empty library id, so ADDUNIT and the waiting parts took
    the design's first component for each of them. They go by the component's id in the design now.
  - **Found on the way:** a copy was refused while the server was still downloading the part's 3D model. It waits for it now, up to 15 s.
  - **Found on the way:** a board with one small part and no edge opened with that part filling the screen. It shows 30 × 20 mm at least.
  - A letter or two at the end of a search ("usb c") only ranks what the other words found.
- [x] **M8 — Place all, and Autoroute with a preview** (S7; D45, D49, D60). Tried on two invented EAGLE schematics of 30 and 80 parts: arranged with
  and without an outline, another way, beside the board, kept, moved again as a selection, and routed, with Stop, Escape and Discard. From the
  schematic to a routed board (59 of 59, and 164 of 164 in 12 s) takes three buttons of the board's list.
  - **Left for M10:** the Board window floats over the question it starts, so the layouts must dock it. On a phone the toolbars leave the drawing a
    strip of 190 px, and the question takes most of it.
- [x] **M14 — The enclosure** (S8; D55–D59). Tried in two tabs on the 30-part design: its Enclosure tab made the drawing with the board in it, and
  a project for the two. A wall and a hole drawn there stood on the board and in 3D. The hole, tied to connector J1 and moved, took J1 along within a
  second, and J1 moved on the board took the hole along in about three. Undo on the board took both back. A hole moved while the design was closed moved J1
  as soon as the design was opened. A new design took its edge from its enclosure. The specs written with it run with the rest at the end.
  - A connector that follows its hole goes through the same move as a dragged part (D43), so a track that finds no way is taken off and said.
  - **Found on the way, and live since #870:** after a drawing with a reference was opened again, freezing, detaching or updating it stopped every later
    save of that drawing without a word. The reference's own record had no place to be saved in. It has one now, and a save that cannot be made
    shows "failed", is said once, and is tried again.
  - **Found on the way:** an enclosure read typed numbers in the user's metres, so a hole of 4 mm became one of 4 m. An enclosure is in millimetres,
    without a coordinate system, as a design is.
  - **Found on the way:** going from the enclosure to the design in the same tab asked the enclosure's viewer for the design's 3D view, and the design
    opened on its sheet. It waits for the design's own viewer now.
- [x] **S2.** S1 and S3 are answered too; S4 is postponed with M12.
- [x] **M9 — ng-bootstrap:** flyouts and named, folding groups in the button bar, with keyboard, touch, customizing and texts (D9, D10, D19,
  D20). Released before M10.
  - **Merged on 2026-12-18** (MintPlayer/mintplayer-ng-bootstrap#509, #510), in `@mintplayer/ng-bootstrap` 22.43.0.
  - What M10 can count on: `flyout` on a button (its first is the default), `folded` on a group, the output `groupFold`, and the changes `flyout-add`
    and `flyout-remove`.
- [x] **M10 — The situations and the three layouts' content** (D8, D12, D13, §6), and the server's third level (D19).
  - **D8 is built (2026-12-18) and seen in the browser; its specs have not run.** In a design, a sheet shows the schematic's tools and the board the
    board's. Placing a part, swapping pins, the outputs and the library show on both. While customizing every button shows.
  - It needed no situation on the presets' buttons: a command already says its tab (`pcbSpace`, M1), and eleven more that open no tab are listed in
    `tool-commands.ts`. The search still finds the other tab's tools and goes there (D6).
  - **The sets are written** (`tool-presets.ts`, D61, D62). A group says in which situations it starts folded, and a window or group that became spare keeps
    its id. The search names the flyout a command stands in ("Tools › Draw › Circle").
  - **The server takes a flyout** (D19): a change has exactly one of a name, a command or the mark `flyout`, and an id may start with `fly:`.
  - What a user folds is kept by the browser per situation, under `mercator.foldedGroups`.
  - **Seen at 1600 × 950:** 30 buttons on a sheet, 42 on the board, 47 in a drawing. §1 asks for about 40, so a drawing is above it: it has four groups open.
    A symbol and a footprint had 50 and 51, so "Edit lines" and "Dimensions" start folded there now, which leaves 35 and 36.
    Also seen: Route's flyout by right click, and a folded group that stayed folded after going to the sheet and back.
    By key too: Arrow down opens a flyout on its first item, Escape closes it and goes back to its button.
    Via was made a flyout while customizing, stood there after a reload, and was taken apart again, which left nothing stored. The AutoCAD set has Draw at
    the left and Modify at the right. A symbol, a footprint, Dutch and French were opened too.
  - **Specs written or rewritten, never run:** `tool-presets`, `tool-tree`, `tool-bar-messages`, `tool-search`, `tool-commands`, `folded-groups`,
    `customize-panel.component`, and the server's `UserSettingsTests`.
- [x] **M11 — The arrangements** (D11, D12, D14, D26, D64), on a desktop, a tablet and a phone.
  - **Built:** an arrangement per situation, kept by the browser under `mercator.toolLayouts`. The old key `mercator.toolWindows` is no longer read (D21).
    It switches with the tab, but not while more than one sketch is open (D63).
  - **Widths are given in pixels, not left to the dock to fit:** the tools get six buttons a row, the panels 320 px, the drawing the rest. On a board the
    layers' rows are small enough to show a layer's whole name.
  - An arrangement is made and kept without the drawing's sketches. With them the dock floated every window, because a sketch cannot be closed.
  - **Seen at 1600 × 950:** sheet, board, back again, and a plain drawing. Every window is docked, and nothing covers the drawing.
  - **Seen on a phone's size (390 × 844, with touch emulated):** the drawing has 514 px on a sheet and 515 on the board, 61%. With a mouse, whose scroll bars
    take height, it is 58%. "More" opens under the bar with its names, the Windows menu opens from inside it, "Default arrangement" puts the tools
    back, and a click on the name renames.
  - **Seen on a tablet's size (820 × 1180):** the drawing has 70% with the tools under it, and 53% with the Board panel open there.
  - **Not seen yet:** the owner's own phone.
  - `tool-windows.spec.ts` is written anew for docked columns, and has not run.
  - **Found on the way:** the lists' least size had no effect, because the dock knows `minWidth` and `minHeight`, not `minSize`.
  - **Found on the way, a defect of ng-bootstrap's dock, to be reported there as an issue:** when an arrangement without sizes takes another's place, the dock
    measures a fitted pane while the splitter's inline width of the arrangement before it still stands. The tools' column came out at 165 px instead of 211.
    The given widths avoid it here.
  - **A second one for that issue list:** the priority nav opens its menu inside its own bar, so a container that clips, as the dock's trays do, cuts it off. The
    button bar's "More" does not have this. A style of the editor makes the menu `fixed` here.
- **M12 — Viewing offline** (D25, D27–D30): postponed, not in this pull request. It needs nothing of the others.
- [x] **M13 — Tests and texts:** the E2E of SC1–SC15 (without SC8, which is M12's), the count of visible buttons per situation, three languages, the PRDs
  this amends.
  - **Without a browser test of their own:** SC9's parts that Mercator ships, because the tests' server has no parts pack, and SC11's route by hand in the new
    layout, which the tests of the board's tools cover by command.
  - **Found by the tests, defects of the app:** D65 and D66.
  - **Found by the tests, the tests' own:**
    - `survey-host.testing.ts` knew only the model space in `layoutOwners`, and had no `contentHead` and no `fonts`, so a schematic's sheets were not read;
    - Angular's test system refuses `vi.mock` of a relative import, so `Enclosures` is handed how to read another drawing's records;
    - coverage makes a test of many parts some ten times slower: the auto-placement's tests have 60 s, and S6's speed test runs only with `MERCATOR_BENCH=1`;
    - a spec that imported the parts pack's JSON from `Mercator.Pcb.Packs` made the app depend on a .NET project, which the app's image cannot build
      (NETSDK1004). The check of the parts' names stands in `PackBasicsTests` now.
  - **For who writes a browser test here:**
    - a flyout that closed stays on the page, hidden, and so does a window that left the set: ask for what is visible;
    - on a phone or a tablet the top bar's buttons are there three times (D64), and some open from "More" first;
    - a tools column is 238 px with its divider, and Linux' letters make each bar a pixel higher than Windows'.
  - **Seen in the browser on 2026-12-18, after the tests:** the AutoCAD and the Pythagoras set, the four outputs side by side on the board (each has its own
    icon), and the phone's size again.
  - **Built earlier and not seen in the browser:** the switch that dims the other layers, the copper's Gerber file, the Parts window on a phone, a plain
    drawing that opens on Model, the alias LAYER, "copper line" in the search after its fix, the newest chip pictures and their notice, the bottom
    side's names, and "Choose a drawing…" with a drawing chosen.

**What the tests must hold on to:** every command stands in every set (TC D25); no shipped id disappears (TC D8; its test compares exact
group contents and must be loosened to ids); `MercatorPcbSchematicTests` is the one PCB test that counts on a design opening on Model.

## 9. Risks

- **Muscle memory.** Moving buttons annoys who knows them. The owner accepts that (D21); later it would cost more.
- **Hidden means forgotten.** A command in a flyout is seen less, and a right click is not something people try. The triangle marks it, the
  button's tooltip says "right-click for more", and search shows where a command stands (D16).
- **Icons must speak for themselves** (D24). Several look alike at this size, such as the four PCB outputs. M10 checks them side by side.
- **One account's drawings shown to another** through the offline copies. D30 and its test.
- **Two repositories.** M10 waited for a release of ng-bootstrap, which is there now (22.43.0).
- **Reading a board differently** (D35, D36) changes what an existing design's check, Gerber files and 3D view say. That is the point, but the
  sample designs' outputs must be compared before and after.
- **The button bar has other users.** Everything new is optional, but one change type gets a new member, which breaks an exhaustive `switch`
  over it when compiling.

## 10. Log

- **2026-12-18** — The owner asked for it. Three investigators (ng-bootstrap, Mercator's tool sets, other programs), the measurements of F1
  and F8, and this file. The owner answered Q1–Q5 the same day (D21–D25), which added viewing offline (D27–D30, S4, M12) and dropped the
  separate "Essential" set.
- **2026-12-18, after M1** — The owner's second round (D31). Two researchers read how other programs do it (F12), and one read what Mercator does
  (F10, F11); its main claims were checked in the code. It gave D32–D46, S5–S7, M3–M8 and Q6. The milestones behind them were renumbered.
- **2026-12-18, during M7** — The owner's third round: the enclosure belongs to it (D55). One investigator read how the links of the PCB design's P5 work,
  which gave D56–D59, S8 and M14.
- **2026-12-18, after M14** — ng-bootstrap 22.43.0 was released with M9, so M10 and M11 were written (D61–D63). The first look on a phone gave D64, and
  the owner the priority nav for its top bar.
- **2026-12-18, the tests** — They found that the last second of work was lost when a link led away from a drawing (D65), and that a second tools window
  took a third of the screen (D66).
- **2026-12-18, after #907** — ng-bootstrap #511 and #512 are fixed in `@mintplayer/ui-core` 1.23.0 (#513 there); `ng-bootstrap` 22.43.0 works with it.
  Measured in Mercator before it was released: a palette above the board and the styles gets its own height after a switch from the sheet (195, 264 and
  264 px, as on a fresh page; it was 171, 232 and 320), and "More" is reachable in full with the top bar in the bottom tray or floating low.
  - Our own place for "More" is gone: it would put the new panel at the top of the screen.
  - The layouts keep their widths. Without them the column at the right gets as much room as the drawing, 557 px instead of 323, since the dock fits
    windows and not a column of them.
