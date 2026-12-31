# Mercator: several boards from one schematic, their connections and their enclosure — PRD and plan

**Status (2026-12-20):** researched and grilled; M1 to M8 are built (§8). D11, D34, D36 to D39 and D42 to D47 are the owner's, as are the answers in §5. Every other
decision in §4 is Claude's and open to the owner's override.

This file is both the PRD and the plan. It builds on:
- `docs/mercator_pcb_PRD.md` ("PCB" below): the design, its board and the live sync (PCB D4), projects (PCB D21), links (PCB D22);
- `docs/mercator_command_ui_PRD.md` ("UI" below): the design's tabs and the enclosure (UI D55–D59), Place all (UI D45, S7).

It extends PCB D4 (one document, kept in step) to several boards. PCB §6 left panelisation out of scope; a panel of
different boards now comes in (D34).

## 0. Resume here

- **Finished:** M0 to M8 are in master (2026-12-20). M0, M1 and M2 came with #910. The quality of the board itself (owner, 2026-12-19, `docs/mercator_pcb_quality_PRD.md`) came between, in #913 and #914.
  M3 is in master (#915; its design is in §8.2, what two tabs taught is in §11). The single WebSocket per tab (#916, `docs/spark_live_channels_PRD.md`) goes before M4, because the project page is live
  over it. M4, projects, is in master (#918, §8.3). M5, the enclosure and the project in 3D, is in master (#920, §8.4). M6, "Suggest a split", is in master (#921, §8.5). M7,
  panels, more kinds of cable and a board made several times, is in master (#922, §8.6). M8, the assembly's tree with the collisions in it and checks that follow
  every change (owner, 2026-12-20, D50), is in master (#923, §8.7; what its check by hand found is in §11).
- **What is left after M8** is with the owner (§7, "What only the owner can do"); what stays out is in §9.
- **Claude works through all milestones on its own** (owner, 2026-12-19): "you can implement each phase autonomously. Queue each pull-request. Switch to master, pull, implement the next phase in a
  new pull-request, queue, etc etc".
- Sharing (#849) is not part of this work, and not soon.
- The eleven investigators' reports (with file and line, or a URL, per claim) and the screenshots are in the git-ignored `tmp/multi-board/`
  (`mb-1` to `mb-11`, `mb-*.png`). Nothing from there enters the repository.

## 1. Goal

The owner, 2026-12-19:

> I'm wondering whether we can let the user:
> 1) draw a single electronic schema
> 2) position the components over several PCBs (of different sizes) (maybe automatically?)
> 3) Let the web-app (perhaps automatically) build/maintain the inter-connections between the several PCBs
> 4) Other interesting features for multi-pcb design
>
> We already have a 3D view of the stucked PCB, but there should also be a 3D view of the enclosure.
>
> Maybe we also need a better Project system. Let the user: create project, add drawing for the electronic schema, add PCB layout (multiple PCBs
> or multiple PCB layouts), add other drawing for the enclosure (perhaps multiple enclosures which can be wired up using band connectors), ... In
> the drawing list, visualize the synchronization links between the schema <> PCB layout and PCB layout <> enclosure, ...
>
> The synchronization seems to work pretty well already.

**Done when:**
- one schematic feeds two or more boards of different sizes, and each board can be ordered by itself;
- a net that runs from one board to another always has a pin in a connector on both, or the check says which net has none;
- a change in the schematic reaches every board of the open implementation at once, as one undo step for somebody who works alone (D40), and the other implementations when they open (D42);
- two people work on two boards of one design at the same time, and neither loses anything;
- the enclosure shows in 3D as a real case, with its boards in it and an opening at each connector, and can be printed;
- the project page shows schematic, boards and enclosures with the state of every link between them, also on a phone.

### 1.1 What a user does

- **SC1** Draws one schematic: a microcontroller, a sensor, a display and a power supply. Selects the six wires to the display, right-clicks and picks "Insert board connection". The symbol
  stands in the wires, and says that LED_K still joins the two sides. One click adds that wire (D44).
- **SC2** Adds a board "Display" of 60 × 30 mm to the implementation "Product" and sends the display to it. Its resistors go along, because they are in the same block. A 2×5 header stands on both boards
  at once, with seven signals, GND and 3V3 on its pins, and unrouted lines lead to it.
- **SC3** Adds a wire through the symbol later. It takes the last free pin by itself, and a message says so.
- **SC4** Adds another. The header grows to 2×6 on both boards. On Display it now touches a track: the check says so, and the message leads there (D11).
- **SC5** Has 60 parts and no idea how to divide them. "Suggest a split" shows where the circuit can be cut, two boards and seven signals between them. The user keeps the USB socket on the main
  board, asks again, and accepts.
- **SC6** Points at SDA on the schematic. It lights up through the symbol and on both boards, and a label names its three pins and the way between them (D45).
- **SC7** Makes a second implementation, "Prototype", with one large board and through-hole parts. The symbol does nothing there, and no header comes.
- **SC8** Stacks three boards. Swaps the upper two: a pin that only the top one needs now passes through the middle one (D41).
- **SC9** Has the same design open in two tabs, and lays out Main in one while drawing the schematic in the other (D40).
- **SC10** Opens "Enclosure" and sees the case in 3D with both boards in it, one above the other, and an opening at the USB socket. Moves the socket on the
  board: the opening goes along.
- **SC11** Exports the case and its lid, and prints them.
- **SC12** Starts from "New project": a name, two boards, an enclosure. The project page shows the four, with the links between them.
- **SC13** Freezes a board because it is ordered. The project page shows "3 changes waiting" on that link.
- **SC14** Opens the project in 3D: two enclosures with a cable between them. Presses "Enclosures" and only the boards and the cables are left (D36).

## 2. Findings

### 2.1 What the live site does today (tried on production, 2026-12-19)

On the owner's regulator design, its enclosure and its project, with a second test design that was removed afterwards.

- **F1 — A second outline in one design is lost without a word.** Two outlines of 50 × 30 and 30 × 30 mm: the board shows both and its list says "The outline
  is closed", but 3D shows the larger one only. The code takes the largest outline as the edge and every other as a cut-out
  (`worker/pcb-fab.ts:271`, `drc.pg:1073`).
- **F2 — Two designs in one enclosure half work already.** XREF adds the second board, and both links stay up to date. But:
  - the second board lands on the first, at the same corner;
  - the tabs read "Schematic, PCB layout, 3D, Schematic, PCB layout, 3D, Enclosure", with the design's name only in the tooltip
    (`drawing-viewer.component.html:701-720`), and no longer fit the strip;
  - in 3D, the other board is a flat outline beside the first.
- **F3 — 3D is one board and the enclosure's lines** at the height of the board's underside. There is no case.
- **F4 — The project page never shows the link between schematic and board,** because the two are one document. It lists the links between documents only, as
  lines of text.
- **F5 — The project page makes a drawing, a design or a component, but no enclosure.** A new design gets the name "New PCB design" unasked, and is not opened.
  The members are buttons, not links, so they don't open in a new tab.
- **F6 — Nothing leads from a drawing back to its project,** and the drawing lists show neither project nor links.
- **F7 — On a phone** the project is one long list and each link wraps over three lines.
- **F8 — Two words for one thing in Dutch:** "Nieuw printplaatontwerp" on the project page, "PCB-ontwerp" in the menu and the lists.

### 2.2 What the code gives us

- **F9 — The sync doesn't care where a footprint stands.** `boardSync` (`libs/mercator/snap/src/pcb-board-sync.ts`) compares parts by id, and works on the
  footprints it is given. One filter before it, `boardFootprints` (`worker/pcb-board.ts`), keeps the ones in model space. Net ids are kept by the pads they
  share, so they would hold over several boards.
- **F10 — The board is read in one place.** `readBoard` (`worker/pcb-board-items.ts:307`) reads model space. Together with `boardWithFills` and `boardOwner` it
  is called 25 times in 12 files: checks, pours, 3D, fabrication, KiCad, autoroute, Place all. They need to be told which board.
- **F11 — Sheets and board share one undo history already** (PCB D4, S2), and the sync runs inside the user's own command. That is why it works so well.
- **F12 — Every paper layout counts as a schematic sheet** (`sheetsOf`, `snap/src/sheet-plans.ts:133`, used 22 times). A board that is a layout must be left
  out there.
- **F13 — Copper layers belong to the document,** so two boards with a different number of layers don't fit yet. Rules, stack-up, finish, fab and
  outline links are one set per design (`pcb.pg`, `PcbDesign`).
- **F14 — Place all handles one board well:** 30 parts in 1.1 s, 80 in 1.6 s (UI S7). Nothing was measured above 80. It can already put connectors at the
  edge and work around fixed parts.
- **F15 — The connectors are there, the knowledge about them is not.** The built-in libraries hold 7,873 connector footprints (counted on production): pin
  headers and sockets in four pitches, 182 for ribbon cable (IDC), 372 for flat cable (FFC), 558 from JST. Headers and sockets have a package key
  (`pinsocket:1x2:2540`); IDC and FFC have none. What mates with what is data nowhere. The Parts panel offers only five pin headers.
- **F16 — 3D has the pieces for a case:** extruding a shape with holes, tubes, 2D offsets and cuts (Clipper2), a tree of nodes with a matrix each. It has no 3D
  cutting, writes only GLB and PNG, and nothing in it can be selected. How long a board takes to build was never measured.
- **F17 — The server knows every link between documents,** because the editor states them with each save (PCB J2). It never reads a drawing (D32 of `docs/mercator_PRD.md`), so
  it can't know about boards or cables until the editor states those too.

### 2.3 How other tools do it

- **F18 — One schematic for several boards is rare, and wanted.**

  | Tool | What it does |
  |---|---|
  | Altium | Each board is a project of its own; a system schematic above them is derived, and refreshed by hand |
  | Proteus | One schematic, several boards; each *sheet* belongs to one board |
  | KiCad | Nothing built in. The request for it has 36 votes and no milestone. A community plugin assigns parts by hand, by a field, or by rules |
  | EasyEDA Pro | A project holds several boards, each with its own schematic |
  | Fusion | One schematic, one board; "on the roadmap" for years |
  | Cadence, Siemens, Zuken | A system diagram on top, for large companies |

- **F19 — Nobody found divides parts over boards automatically,** and nobody found shows on the schematic which board a part is on.
- **F20 — Connectors are where it goes wrong.** Altium's own list of multi-board errors: mirrored or turned numbering, a plug the wrong way round, a flat cable
  with its contacts on the wrong side. No trustworthy source was found that says when a ribbon cable mirrors its pins.
- **F21 — Shared power names are a trap** where each board is checked alone: GND on two boards looks connected and isn't. KiKit therefore forbids
  global names.
- **F22 — Sync elsewhere is weaker than ours.** Altium shows a difference only when asked. Fusion's falls apart when one of the two documents is closed, and
  its link between board and case breaks when the board is made again. Onshape marks a link that has an update with a colour on its icon.
- **F23 — Generated cases exist, and stop early.** EasyEDA extrudes an outline and has screw posts, but its openings are drawn by hand. TurboCase takes an
  opening from the connector's outline and a height. YAPP_Box has the best set of parameters, and several boards by name, but no heights between them.
- **F24 — A printed part must be one closed solid.** PrusaSlicer handles overlapping bodies badly, and one service takes a single body per file.
- **F25 — A free graph of documents becomes unreadable.** Nx says so of its own and adds filters. Our documents run one way, from schematic to board to case,
  so fixed columns can do it.

### 2.4 Working at the same time, and stacks (investigated after Q1)

- **F26 — Today two people can't save the same document, even in different parts.**
  - The server refuses a save that isn't on the latest version, whatever it changed (`DrawingService.cs:673`); the client then stops saving (`drawing-edit-session.ts:172`).
  - Nets, components and rules are one value in the document's head, and a save replaces the head as a whole (`DrawingService.cs:677`). Every save that adds an entity sends it.
  - Two tabs would give new entities the same handles, and new nets the same ids.
  - In our favour: every shape's storage cell already names its layout, the lock takes any name, and the sync to a board can be computed again at any time.
- **F27 — A bug today: a tab that takes over the editing takes other work away.** It took nothing from another tab's head but the handle counter (`applyRemote` in `view.worker.ts`). Its own next
  save that adds a shape sent its own old head, with the old nets, components and rules. It could lose work with two tabs of one user. Fixed in M1 (S12).
- **F28 — Other tools divide a live board by area** (Xpedition, Altium 365, Zuken). With several boards, the area is there already. EasyEDA locks the document. No tool found documents
  "try the move, else a conflict": Altium and Siemens ask first, with a list to accept or reject.
- **F29 — A pin gets past a middle board in four ways:** a stacking connector with long tails (as on Arduino shields and PC/104), where *every* pin passes; two connectors with tracks between
  them; a long header through bare holes; or a cable around it. No tool found works out from the order of a stack which pins must pass.
- **F30 — Our checks should take a passed pin as it is.** A net with one pad on a board gives no unrouted line (`connectivity.pg:273`), and the schematic's check counts a net's pins over all boards
  (`erc.pg:305`). S14 proves it.

## 3. The shape of it

- **A design** holds one schematic and one or more **implementations** (D42).
- **An implementation** is one way to build the whole schematic. It has one or more **boards**. Every component of the schematic is on exactly one of them, or marked "on no board" (D3).
- **A connection** joins boards of one implementation: two or more connectors, a cable or none, and a table of which net is on which pin.
- **A stack** is an order of boards in one implementation (D41).
- **An enclosure** is a drawing, as now (UI D56). It shows one or more boards, and it can have a **case**: a few numbers from which Mercator builds the solid, or a STEP file (D47).
- **A project** groups them and shows how they hang together. It holds no data of its own.

```
 Schematic ─┬─▶ Implementation "Prototype" ──▶ Board "All in one"
            │
            └─▶ Implementation "Product"
                  ├─▶ Board "Main"    ──follows──▶ Enclosure "Base station"
                  │      ║ ribbon cable, 2×5
                  ├─▶ Board "Display" ──follows──▶ Enclosure "Base station"
                  │      ║ cable with plugs, 1×4
                  └─▶ Board "Sensor"  ──follows──▶ Enclosure "Sensor box"
```

## 4. Decisions

### 4.1 Several boards in one design

- **D1 — The schematic and all its boards are one document.** It extends PCB D4 instead of undoing it.
  - **Why:** the live sync and the single undo work because the two are one document (F11). With a document per board, a part that moves to another board is
    two saves, two undo histories and two edit locks, and between them it stands on both or on neither. Fusion shows where that ends (F22).
  - **The price:** today one browser tab at a time edits a document. The owner wants people to work on several boards at once from the start (Q1), so the edit lock has to change.
  - The project page still shows the schematic and each board as separate things (D26), which is how the owner described it.
- **D38 (owner, 2026-12-19) — One schematic feeds any number of PCB layouts.** "One schematic should be able to have several PCB-layouts. Or said differently: Add a PCB layout =>
  choose a schematic to source from."
  - It covers both meanings of §1's "multiple PCBs or multiple PCB layouts": other parts on another board, and the same parts laid out in another way. D42 keeps the two apart.
  - Each layout is an item of its own on the project page (D26). To the editor it is in the schematic's document (D1), so it follows the schematic live while its implementation is open (D42).
- **D42 (owner, 2026-12-19) — Implementations.** "In one project, we have multiple 'implementation's, an implementation has multiple boards, an implementation must contain all
  components, a component can be sent to another board within the same implementation". What follows from it is Claude's:
  - **One clear rule:** a component is on exactly one board *per implementation*. So "which board is R5 on?" always has an answer, and the same part on two boards of one implementation
    can't happen.
  - **"Must contain all components" is a check,** not a barrier. A new component comes into every implementation, and waits there until it has a board. The list of what is left names it.
    A component may also be marked "on no board" (D3).
  - **An implementation is what is ordered and built:** the parts list, the connections, the stack, the enclosures and the 3D view of the set are per implementation.
  - **A component can have another footprint per implementation:** through-hole on the prototype, SMD on the product. Without that, two implementations could only differ in where parts stand.
    - **As built:** "Choose footprint" offers what the component has in the design, and every shipped footprint that fits it, with a picture (`viewer/pcb/library-footprints.ts`). A standard resistor has one
      footprint in the design, so offering the design's own alone made the owner's example impossible. A shipped one becomes the user's own part first, as a placed part does, and comes into the design's
      component. An update from the library keeps it while an implementation uses it.
  - **A new design has one implementation with one board,** and so does an imported one (EAGLE, EasyEDA). The word "implementation" doesn't show until there is a second, so a design with a single
    board looks as it does now.
  - **A new one** starts empty (and D43 brings over what is the same), as a copy of another, or from "Suggest a split" (D18), which then never touches what exists.
  - **Better than Claude's own proposal,** versions of a single board: that one needed a mark for which version is in use, and couldn't hold two ways to divide the parts.
  - **How it is stored:** the schematic, every implementation and every board, each as a stored part with a version of its own, under one design. That also gives D40 what it needs, and a design with many
    implementations only loads the one that is open. An implementation that isn't open takes the schematic's changes when it opens, and ends where it would have ended if it had been open (S1). Until then the
    project page shows that it is behind.
  - Not to be confused with the *variants* that exist: those say which parts are fitted on a board that stays the same.
- **D43 (owner, 2026-12-19) — Implementations don't share boards; a tool takes a layout over.** "If users want the same layout from another implementation, they just use a button/tool,
  pick another implementation, pick the other pcb layout from that implementation, then the tool copies the positions of each component that lives on both boards."
  - **Why:** an implementation then never changes because somebody worked on another one. The details are Claude's:
  - **What it takes over:** for each component on both boards its place, turn and side, and by choice the tracks, vias and copper areas between them, the outline with its holes, and the rules.
    The two boards have the same components by id, so nothing is guessed. What leads from a component to a copper area comes over with that area, so a ground via is never left behind; "Send to board"
    takes no areas along, and leaves such a via (both in `divideCopper`).
  - **What it leaves:** components that are only on this board stay where they are. With another footprint (D42) the place comes over and the tracks don't.
  - **It shows first what it will do,** on the board: what moves, what stays, and what would come to stand on something else. Then it is one undo step.
  - **Again later:** used a second time it lists only what differs since, so a change on one Main reaches the other with two clicks. A locked component stays.
  - **The connectors stay too:** each implementation has connectors of its own, at the place of its own connection (D9). Tracks to one come over when it stands in the same place on both boards: taking a layout
    over that is the same already took those tracks off.
  - **What is the same stays untouched,** and then Mercator says that there was nothing to take over. The board it proposes is the one with the most of the same parts.
  - **Headers that Mercator made** belong to one implementation (D9), so they have no counterpart by id. One is only taken over when it carries exactly the same signals.
  - Nothing like it exists yet.
- **D39 (owner, 2026-12-19) — No backward compatibility.** PCB designs saved before this need not open afterwards. A design from before gets a clear message, never a half-read
  board. Ordinary drawings are not touched by any of this.
  - The owner: "We can still rearrange the data structure in the database. The stored documents can be deleted for now." What goes, and when, is listed and confirmed before the deploy that
    needs it: sign-up is open, so there may be designs of others by then.
  - Enclosures, projects, components and libraries stay.
  - **It turned out not to be needed for the boards** (S1, D2): a design of before is converted when it opens. So nothing has to be deleted, and Claude deletes nothing without asking.
- **D2 — A board names the space it stands in: model space, or a layout of its own.** (Changed by S1, 2026-12-19. It said that every board is a layout, and none is in model space.) The first
  board of a design stays in model space, as now; every next one gets a layout. Tabs, side-by-side panes, saving in parts and undo all work per layout already.
  - **No code asks which board is the first.** It asks which space a board is in, and which board a space is of.
  - **Why the change:** designs of before then open by themselves, as one implementation with one board. A design with one board keeps its model space in DXF and DWG, where every other CAD expects it.
    And a design has no empty model space.
  - A layout and not a plain block, because only a layout has a tab, cells and a place in a DWG file.
- **D48 (2026-12-19, while building) — How the boards follow, and what a second board starts with.**
  - **The sync runs over every implementation in the same command.** This replaces "takes the schematic's changes when it opens" in D42 and S1: all the footprints are read anyway, so it costs nothing, and
    none falls behind. Only the nets are planned over all implementations at once, because a net is one net everywhere (D6).
  - **A frozen board is left out,** and its changes are counted as waiting. A net the schematic no longer has stays while a frozen board has copper on it; on the other boards that copper goes to the net that took its pads.
  - **Adding the second board** gives every sheet that is there the first board as its choice, so the new one starts empty and things are sent to it. A sheet made later has no choice.
  - **Placing a part on a board sends it there.** What was chosen for a part that is gone is kept (undo brings the part back); deleting a sheet takes its choice away.
  - **The page has no "open implementation" of its own:** it is the one of the board shown last. The tabs are the sheets, then that implementation's boards.
  - **The number of copper layers, copper weights and the name are the board's.** Copper is counted from the board's own top. Copper on a layer that the board doesn't have is read as its bottom.
- **D49 (2026-12-19, while building) — The symbol and the blocks, in the code.**
  - The symbol is an entity with a row per signal, each with two ends. The netlist reads a row as a wire, so every sheet, check and board works as if it were one. The blocks are worked out from the same
    netlist without those wires. So the netlist itself doesn't change.
  - **A supply** is a net with a power port, or one the user marked (`PcbNet.supply`). A part with supplies only goes with the nearest part on its sheet that shares the most of them, until it is sent somewhere itself.
  - **What still joins the two sides** is the smallest set of nets that would have to be cut (maximum flow). The same calculation says where "Send to board" proposes a symbol.
  - **A net that only labels join** has no wire to cut. There the labels on the side that moves get another name, and a row of the symbol joins the two names.
- **D3 — The board of a block (D44), per implementation: its own choice, else its sheet's, else none yet.** With a single board, everything is on it. Two levels are easy to explain, and cover what
  the KiCad plugin does with three kinds of rules. It is stored with the implementation, not on the symbol, because the answer differs per implementation.
  - A block can stand on several sheets. Their choice counts only when they all say the same board; otherwise the block waits, and the list says why.
  - "On no board" is a choice too, for a loudspeaker or a battery: such a part stays in the parts list and gives no "still to place". What follows such a part (D49) goes with it, with one board too,
    and is in the total parts list as well.
- **D4 — What belongs to the design, to an implementation, and to a board:**

  | The design | An implementation | Each board |
  |---|---|---|
  | nets, net classes, pairs, length groups | its boards, and which block is on which | outline and its link to an enclosure |
  | components, variants | connections with their connectors, stacks, panels | rules, thickness, finish, colours, stack-up |
  | board connection symbols, supplies, what stays together | other footprints, swapped pins | fab, Freeze, exclusions |
  | grid and units | where its enclosures stand in 3D | |

  - Every board stands in one list. A design of before is converted when it opens (D2).
- **D5 — A board says which copper layers it uses.** The document has the layers of the thickest board, and a 2-layer board uses the top and the bottom of them.
  The layer list shows the active board's. S3 proves it.
- **D6 — A net is one net on all boards.** Each board sees only its own pads, so it never asks for a track to another board. A signal only reaches another board through a symbol (D44), and a
  supply through the pins that every connector gets for it. That takes the danger out of shared names (F21): GND on two boards that nothing joins is an error, with a button to add it.
- **D7 — The schematic shows which board a part is on** in the chosen implementation: a colour per board and its name, with a switch. No other tool found does this (F19). A colour never stands
  alone: the name is in the properties and on hover.
- **D8 — "Send to board"** takes the whole block of what is selected (D44), and lights it up first. It works on a selection, from a sheet or a board, and from the tray. Tracks between the moved parts go along; tracks to what stays are
  removed. One undo step.
  - **Its form also offers less than the whole block,** with the signals that are then cut. It starts with the first of those when the block is all there is on its board, because sending everything away is never meant (found by trying it).
  - **Parts that don't fit** where they stood go beside the board they are sent to, and a message says so.

- **D40 — Several people at once: each part of the design has one writer** (the owner's condition on Q1; this way of doing it is Claude's). The parts are the schematic, with its nets,
  components and implementations (their division, connections and stacks), and each board. *An implementation was a part of its own until 2026-12-20:* nearly everything that changes one also
  takes an id or reads the sheets, so its holder would have needed the schematic each time.
  - **Alone, nothing changes.** Whoever starts editing takes every part that is free. A change in the schematic then still reaches all boards as one undo step.
  - **With others,** a part that somebody holds is theirs. The schematic's change reaches their board within a second, worked out in *their* tab, as a step of its own there. The result is the
    same, because the sync only depends on the document.
  - **The price:** for a board that somebody else holds, undoing the schematic's change is a new change that follows the same way, not the same undo step. The footprints that went with the symbols
    come back to where they stood, as long as the same tab still holds the board (*2026-12-20*; they were all to be placed again at first, for a slip that was undone at once).
  - **From a board to the rest:** some work on a board changes the schematic's part too: a track that joins two nets, a part placed on the board first, a swapped pin, a shared header that moves
    (D37). When somebody else holds that part, the tab **borrows** it for that one command and gives it back (§8.2). *Changed on 2026-12-20:* it was to send the command to the other tab. That
    tab would then run it without the board it starts on, and every such command would have had to work in two halves.
  - **What has to change:** nets, components and rules become records of their own instead of one value in the head; the server accepts saves that touch different parts; new handles and ids
    come from a range per tab.
  - **How the records look** (S11): each net, component, implementation and board is a record in the head's chunks under a key of its own in a reserved range (`1F` and twelve more hex digits), so far above
    every real handle. In memory nothing changes: they are folded into `header.pcb` when the drawing opens. Saving, undo, the live channel, snapshots and the server treat them as any other
    record, and the server still reads none of it.
  - **Two people** also need sharing (#849): today only the account that made a design can open it. Until then everything is built and tested with two tabs of one account.
  - **Not chosen:** merging everybody's changes in one board, as Figma does. It needs a different storage and undo, and it would still not know that two headers must line up.

### 4.2 Connections between boards

- **D41 — A stack is a thing of its own** (the owner's second case; the model is Claude's): an ordered list of boards, with for each which side is up. The distance to the next follows from the connector (D14).
  - **Its connectors belong to the stack,** not to two boards. They have one position, which every board takes over (D37).
  - **Per board, Mercator works out for each pin** whether it is used, passes through, or isn't there. A pin passes through the boards that stand between two boards that use it. It is computed
    from the order and never stored.
  - **How it passes** depends on the connector (F29). With a stacking connector, the middle board only needs a pad on every pin. With a connector on each side, it needs tracks, which show
    up as unrouted lines.
  - **Another order** computes everything again, and is made on every board (owner, "Q8: A"). Pins that now pass through a board are added there, and what is in the way is an error of its check
    (D11). No track is removed. A frozen board waits.
  - **The check** also finds a pin that passes through a board which uses the same pin for something else: the classic clash of two shields.
  - **"Suggest an order"** tries them all (six boards have 720) and shows the three with the fewest passing pins. The user can fix a board at the top or the bottom, such as a display.
  - **As built:** `PcbStack` holds the boards from the bottom up, each with whether it lies upside down and how far it is shifted against the stack's own frame. The lowest board gets a socket on its
    top, the highest pins on its underside, and those between a socket whose pins go on through the board. A board is in one stack at most; two boards of different stacks are joined by a cable.

- **D44 (owner, 2026-12-19) — The schematic says where it may be divided, with a board connection symbol.** In the owner's words:
  - "When the user does NOT place a board-interconnection-symbol in the schematic, the adjacent components cannot be spread over several boards";
  - "When the user does place a board-interconnection-symbol, the components can be spread in that way. [...] But they don't necessarily need to be on a seperate board";
  - "the user can select several wires, right-click, and click a menu-item (or just a tool in a tool window), that tool then inserts an inter-board-connector on the schematic".

  What follows from it is Claude's:
  - **Blocks.** Components that are joined by a signal without a symbol in between are a block, and a block goes to a board as a whole. An implementation divides blocks, not components.
  - **The symbol is not a connector yet.** It says "these signals may cross here". Per implementation it becomes pins of a real connector when its two sides are on different boards, and nothing at
    all when they are on the same one. So it needs no exception for a prototype on one board, and the schematic holds one mark for all implementations.
  - **Which connector** is the implementation's choice (D9): its family, its pin order, its spare pins. One header can carry several symbols between the same two boards, and a stack's header
    carries those of the whole stack (D41).
  - **Supplies are the exception.** Nearly every component hangs on GND, so counting it would make every schematic a single block. A net with a power port doesn't hold components together; each
    connector gets pins for the supplies that both its boards use. The user can mark another net as a supply.
  - **A component that hangs on supplies only,** such as a decoupling capacitor, belongs to the chip it stands beside on the sheet, until the user sends it elsewhere.
  - **It must split the circuit completely** (the owner: "the interconnector would need to completely split the circuit though"). The test: without the symbols and the supplies, nothing joins
    its two sides any more. All symbols count together, because with boards in a triangle no single one divides by itself.
    - **While it isn't complete** the symbol is marked as an error, names what still joins its sides ("LED_K, between U2 and R5") and can add those wires. Its two sides are one block until then,
      so nothing can be sent to another board through a half-finished symbol.
    - **A label counts as a wire:** a net label with the same name on both sides joins them around the symbol.
    - **A later wire or label that joins the two sides again** gives the same error. If the sides are on different boards already, the parts stay where they are and the check reports it.
  - **Mercator may suggest where a symbol goes, and the user accepts** (owner: B of three). "Send to board" without a symbol in between lights up the fewest wires that have to be cut and offers to
    insert one. "Suggest a split" does it for the whole schematic. Nothing is drawn before it is accepted, and then it is one undo step.
    - **Keep together:** the fewest wires can be the wrong place, such as through a crystal. Parts and nets can be marked to stay together; Mercator does so itself for a crystal with its
      chip and for a differential pair.
  - **Why it is easier to build:** a signal on two boards always has a symbol, so the pins of a connector follow from the drawing. A net stays one net (D6): the symbol is only left out
    when the blocks are worked out. The split (D19) divides a handful of blocks instead of hundreds of components.
- **D9 — A connection is an object of an implementation,** with a name, its kind, its connectors (two or more: a ribbon can have three plugs), a pin table (pin, net) and
  for a cable its type and length.
  - **Its connectors are parts on their boards, but not in the schematic.** What a board gets to follow is therefore the schematic's components *and* the connectors of its implementation. Without that
    the sync would take them off, because it removes every footprint that the schematic doesn't have (`pcb-board-sync.ts:47`). From there on the router, the parts list and the checks treat them
    as any other part.
  - They get their names (J2, J3) from the same numbering as the schematic's parts, so no name is given twice. When the schematic takes a connector's name later, the connector gets another one.
  - **As built:** `PcbConnection` in `PcbImplementation.connections`, with `PcbPlug` (a connector's part, board and name) and `PcbContact` (a pin and its net). The plan is `planConnections` in
    `snap/src/pcb-connections.ts`, worked out again after every change; `worker/pcb-wiring.ts` hands it to the sync as parts and nets beside the schematic's; `worker/pcb-connect.ts` puts the connectors
    on the boards and keeps them in place.
  - **What joins two boards when nothing does yet:** they are plugged into each other. The user can make it a ribbon cable. A signal may also go over a third board, when connections lead there already.
- **D10 — The connector itself stands on the boards only.** The schematic has the symbol (D44). An ordinary connector on the schematic, such as a USB socket or a power input, is a component like
  any other and is in every implementation.
- **D11 (owner, 2026-12-19) — Mercator changes the header by itself, and the board's check shows what is in the way.** "We probably need to leverage on the pcb conflicts feature
  (traces too close, header intersects a trace, ...) and let the user resolve the conflicts that pop up after the header grows automatically". The details are Claude's:
  - **A new signal** takes a free pin. With none left the header grows to the next size of its family, on every board it joins (and the cable with it), also when they are routed.
  - **It grows away from pin 1,** so every pin that was there stays in its place with its track. Only the new pins can land on something.
  - **No track or part is removed or moved for it.** What is in the way becomes an error of the check, as if the user had put the header there: too close, on a track, on a part, over the edge. The
    check of those boards runs at once; the message names them and the number of errors, and leads there. FAB already tells what the check finds before it makes the files.
  - **A signal that has a pin never changes pin by itself:** somebody may have made the cable. A pin that is no longer used becomes free, and a header never shrinks by itself.
  - **At the largest size of its family** it can't grow. The signal then waits in the list, where the user picks another connector or a second one.
  - **A frozen board takes no changes** (PCB D4): they wait, and are counted. Its header keeps its size while the others grow, so the check says "J3 has 10 pins on Main, which is frozen, and J4
    has 12". Main may be ordered already: then the user takes another free pin, a second connector, or a new board.
- **D12 — The pin order is worked out from the footprints, never assumed.** Which pin meets which depends on the side of the board, the way the plug is turned
  and, for a flat cable, the side of its contacts. Mercator computes it from the pads' real places. A kind of cable that S4 can't prove is not offered
  automatically.
- **D13 — How pins are given out:** ground beside fast signals, pairs side by side, enough pins for the current of a supply, about one spare in ten, and
  at least one. The user can swap pins in the table, and a pin swapped by hand stays.
  - **As built:** a net with a board connection symbol in it asks for a connection, whether it is a signal or a supply. A supply without a symbol goes along on the connections there are and asks for none. Otherwise
    marking the last signals of a connection as supplies would have taken its connectors off the boards. The user can make an extra pin of a net spare again.
- **D14 — Connectors get data:** family, pitch, rows, plug or socket, what it mates with, the height when mated, current per pin.
  - **Mercator makes these connectors itself** (2026-12-19, while building; this replaces reading them from the library's names, S5). `pcb/src/connectors.ts` has the families: pin headers with their sockets of 2.54, 2 and
    1.27 mm in one or two rows, and 2.54 mm box headers for ribbon cable. Pin 1 of each footprint is its origin, so a larger one keeps every pin in its place (D11), and which pin meets which is known
    from the drawing itself and not from a name. A library's footprint numbers its pins as its maker likes, and starts from its middle.
  - Ratings differ per maker (1 to 4 A for a 2.54 mm header), so the figure is a careful default that the user can change, shown as such.
- **D15 — Kinds, in this order:** boards plugged into each other and 2.54 mm ribbon cables; then cables with JST plugs, and loose wires; then flat cable (FFC), which
  has the most ways to go wrong.
- **D16 — The design's check** lists, beside ERC and DRC: a symbol that doesn't split the circuit (D44); a component without a board; two connectors that don't mate; pins that don't agree; too little
  current; a supply with no source on a board; a header that can't grow any more (D11); a cable shorter than the way between its ends (with an enclosure).
  - **As built** (`worker/pcb-connection-state.ts`): a net without a pin, a supply with too few pins for its current, a supply that no connection takes to a board that uses it, a connector that is not on its
    board, and one on a frozen board that is not as its connection is now. Connectors that don't mate and pins that don't agree can't occur: Mercator makes both ends from one pin table (D12, D14). The cable's length
    comes with the enclosure (M5).
- **D17 — A connection is visible where you work:** a "Connections" window with the pin tables; on the schematic each pin of the symbol (D44) says where it goes in the chosen implementation ("Display,
  J4 pin 5"), or "same board"; on a board, its name at the connector. Choosing a net lights it up on every board.
  - **As built:** the window is `viewer/pcb/pcb-connections-panel.component.ts`, opened from the Board window, the tools and CONNECTIONS. Its facts come with the board's state, and its changes are one op,
    `connection` (`snap/src/pcb-connection-changes.ts`). Where a pin goes is said at the pointer (D45) and not drawn beside every pin: a symbol with eight wires would get sixteen texts that change with the
    implementation in view. The window lists the pins for who wants them all. The supplies with their currents stand in the same window (D13, D44).
  - **A connector's side in a stack follows from the stack's order,** so FLIP leaves it alone and says so.
  - **Messages and checks name the implementation** once there is more than one ("J2 (Stacked)"): two implementations often have the same names for their boards and connectors (`viewer/pcb/board-refs.ts`).

- **D37 (owner, 2026-12-19) — A shared connector has one position, and a move is tried on every board.** "Attempting a move, and if not possible, causing a 'conflict'". The
  rest is Claude's reading of it:
  - **Shared means plugged into each other:** a stack, or two boards on one header. The two plugs of a cable each have a place of their own, and moving one does nothing to the other board.
  - **It builds on what exists:** a tie remembers where its two sides last agreed, and moves the other side along with its tracks (UI D57, UI D43). Links already have conflicts
    that make an export ask first (PCB D22).
  - **The header always moves, on every board** (owner, 2026-12-19: "Q8: A"), and what is in the way is an error of that board's check, as when it grows (D11). So a stack's boards always line up,
    but for a frozen one (below).
  - **Tracks on the header follow when there is room** (UI D43). On the board where the user moves it, one that can't follow comes off (UI D53). On the other boards it stays where it was, and the
    check reports it: nobody loses tracks to somebody else's move.
  - **After the move,** each board's check says what is in the way. Showing it while dragging would run the check of every board for each step of the pointer. Ctrl+Z puts the header back on every board.
  - **A board that is moved as a whole,** with its edge, is shifted in the stack; the header stays where it is for the others.
  - **A frozen board doesn't move along.** There, and only there, the conflict is "the header is 2.54 mm off", and it ends when the board is unfrozen or the move is taken back.
  - On a board that somebody else holds, their tab makes the move (D40): until then that board counts as a frozen one here. The person there sees it happen, with a message.

- **D45 (owner, 2026-12-19) — A net is easy to follow, also through the board connections.** "It should be easy for the user to see which points a specific connection is connected to. [...] hovering a
  connection lights up all pins in the same net." The details are Claude's:
  - **Pointing at a wire, a pin, a pad, a track or a pin of the symbol** lights up its whole net: on every sheet, through every symbol (D44), on every board that is in view, and from M5 in 3D, where nothing can be pointed at yet (F16). It is one
    net everywhere (D6), so the light doesn't stop at a symbol.
  - **A label at the pointer says where it goes:** "SDA, 3 pins: U1.4 on Main, then J2.5 and J4.5, to U3.2 and R5.1 on Display".
  - **A click keeps it lit,** also while moving to another tab. On a touch screen, which has no hover, a tap does this.
  - **Both sides of a symbol show the net's name,** so the schematic can be read without pointing, and on paper.
  - Selecting already lights up a net on the sheets and the board (`worker/pcb-probe.ts`). It has to learn about several boards.
  - **As built:** the pointer rests 120 ms on a wire, pin, track or via, with no command running, and the worker finds the net there. The label has a line for each board, "Main: U1.4, J2.5", with the
    connectors last, as they say where the net goes on. A net of more than eight parts on a board is counted ("and 12 more").
- **D46 (owner, 2026-12-19) — Unrouted lines lead to the header.** On a board, a net that goes to another one has the header's pin as one of its ends, so the unrouted line runs from the component to
  that pin. This follows from D6 and D9 with two additions:
  - **Before the header is placed** there would be no line at all, because the net has one pad there (F30). So the header is placed at the edge at once, and "what is left" names one that isn't.
  - **At the header's pin** stands where it goes on: "Display, J4.5". As built, the label at the pointer says it (D45).

### 4.3 Suggest a split

- **D18 — Mercator proposes, the user accepts.** The user says how many boards and how large, or leaves the size open. The proposal shows the parts per board, the
  nets between them and the pins that takes. Nothing changes until it is accepted, and then it is a new implementation (D42), in one undo step.
  - **What the user can fix:** a block or a sheet to a board; parts that stay together; a board that takes no more parts; few connections against
    evenly filled boards.
  - The same input gives the same answer.
- **D19 — How:** it divides blocks (D44). Where there are no symbols yet, the crystal, the pairs and what the user keeps together are joined first, and every other signal may be cut. Blocks are then
  moved between boards as long as that saves connector pins, within each board's area (the Fiduccia–Mattheyses method). Supplies don't count while dividing; their pins are added after. Each board
  is then arranged by Place all, and the symbols it needs are part of the proposal.
  - **Why this one:** it counts what matters, pins in a connector, and respects the areas. Our annealing (Place all) doesn't guarantee those.
  - It is written in Polyglot, as the rest of the PCB core is (PCB D16).

### 4.4 The enclosure in 3D

- **D20 — The enclosure stays a drawing, and gets a case.** A case is a small set of numbers in the drawing. The solid is built from them each time, and never stored.
  - **Its shape:** a closed shape the user drew, or a box around the boards. When a board takes its edge from this same drawing, only the drawn shape is
    offered, so the two never chase each other.
  - **First version:** walls, floor, lid with an inner lip, rounded corners, posts under the mounting holes, screws for the lid, openings.
  - **Defaults** (mm), each with a source in `mb-6`:

    | | Default | | Default |
    |---|---|---|---|
    | wall | 2.0 | hole for an M3 insert | 4.0 |
    | floor and lid | 2.0 | hole for an M2 insert | 3.2 |
    | board to wall | 0.5 | screw hole | screw + 0.25 |
    | lip, slack | 5.0, 0.2 | opening round a connector | + 1.0 on each side |

    An M2.5 insert takes the hole of an M3 one, 4.0 (ruthex RX-M2.5x5.7; found while building M5). A hole is a millimetre deeper than its insert.
- **D21 — Where a board stands:** its place in the drawing gives x, y and the turn, as now. New are its height above the floor, and whether it lies, lies upside down or
  stands on an edge. Boards that plug into each other take their distance from the connector.
  - A second board is set beside the first, not on it (F2).
- **D22 — Openings follow the connectors.** Mercator takes the connector's body in 3D, finds the wall it faces and makes the opening, with room around it. Nothing
  is stored but what the user changes: another wall, another size, none. Shapes drawn by the user in the top view go through the lid or the floor, and keep
  their ties (UI D57).
  - An opening only ever follows its connector. The owner's two-way link (PCB D22) stays as it is: a board may still take its edge from the enclosure's
    drawing, and D20 keeps the two from chasing each other.
- **D23 — 3D shows the whole.** In the enclosure: the case, all its boards with their parts, and the cables as simple bands. Switches for the lid, the case
  (solid, see-through, off) and each board, and a slider that takes it apart. From a board's own 3D view, one switch adds the rest. Enclosures joined
  by a cable show side by side.
  - **A switch "Enclosure" in the board's own 3D window (owner, 2026-12-20):** "on the 3D viewer panel, I also want to see a new checkbox "Enclosure" that shows/hides the enclosure" (§8.4 item 11).
- **D36 (owner, 2026-12-19) — The whole project in 3D,** with a button that shows or hides the enclosures: "I would love to also let the user see a 3D visualization for
  the entire project/set. a toggle button can be shown that shows/hides the enclosures."
  - It is the same 3D view as a board's and an enclosure's (D23), with more in it: every board, every enclosure, and the cables between them.
  - **What it needs:** a board's 3D is computed by the editor's worker from an open document (`worker/pcb-board-3d.ts`), so the project's view reads its documents one after the
    other, read-only and without an edit lock. The links already read other documents that way (`links/document-links.ts`, `readSource`).
  - It shows one implementation of each design, with a choice of which (D42): two of them together would show every part twice.
  - **Where the enclosures stand:** beside each other, with those that share a cable next to each other. The user can drag them, and **the project remembers it**. With the enclosures hidden
    the boards stay where they were.
  - **Changed while building M5 (2026-12-20):** the plan was that the implementation remembers the places. But they are of several designs and enclosures together, so no single design knows them, and a design would
    have to be opened for editing to move a box in a picture. The project does know all of them: `Project.Places`, a list of "this thing stands there", saved by its own request
    (`POST /api/mercator/projects/{key}/places`) without an edit lock and without changing the project's date.
- **D47 (owner, 2026-12-19) — A bought case too.** The case that Mercator makes comes first, then one that the user loads as a STEP file. It belongs to the enclosure, as the made one does.
  - **The same for both:** the 3D view, where the boards stand (D21) and the checks (D24). The STEP reader exists already, for the 3D models of parts (`viewer/pcb/board3d-models.ts`).
  - **What a STEP file doesn't say:** what is a wall, a lid or a post. So Mercator makes no openings in it and reports only what touches. If the file has the lid as a body of its own, the user
    can name it as the lid, and it comes off in 3D.
  - **The holes to drill** come from the enclosure's drawing, at true size, with the connectors' places (UI D57).
  - It is checked by its real surface and not by its box, because the boards are inside that box. S8 measures what that takes.
- **D24 — Checks in 3D:** a part touches the lid, a wall or another board; a connector doesn't reach its opening; a post stands under a part. Generated bodies are
  exact prisms, so this needs no geometry library. A part with a 3D model is checked by its box, a bought case by its surface (D47).
- **D50 (owner, 2026-12-20) — A tree of the assembly, with what is wrong in it.** The owner asked whether collisions in 3D are reported "similar to how on a PCB layout we report trace collisions/too-close's". They
  were not: M5 names them in the enclosure's 3D window only, knows no "too close", sees two boards that are plugged together only when they stand in an enclosure, and no finding can be accepted. Claude
  proposed to add them to the board's list of checks. The owner: "I think we could probably do it better in a tree-view panel of sorts: the panel shows a tree with the assembly as the root element; each board +
  enclosure is shown as child of that root; the conflicts we currently render inside a PCB editor, could also be shown in that panel under its board (probably keep the conflicts listed where they currently are
  too)". That is the better shape: a collision belongs to the assembly and not to one board.
  - **The owner's:** the assembly is the root, its boards and its enclosure are the children, a board's own checks stand under it, and the Checks window stays as it is.
  - **The owner's, a moment later:** "A collision between boards => a single entry", in a branch of its own beside the boards:

    ```text
    assembly
      board 1
        trace/pad conflict 1A
      board 2
        trace/pad conflict 2A
      physical board conflicts
        physical conflict 1
    ```
  - **The owner's, also:** the tree follows every change by itself, without a button to press. The owner asked why the Checks window "now has to carry a button which the user needs to click, rather than
    having the list updated automatically". That window is older: the PCB work made ERC and DRC commands with a marker window (PCB PRD D13), because a whole DRC took 0.5 to 0.8 s on a board of
    100 × 100 mm. For the tree, the 3D findings come with each assembly the worker makes anyway, and a board's checks run in the worker once the user has stopped changing it, for that board only.
  - **The owner's, 2026-12-20:** "yes, make the Checks window automatic too". The same run fills both, and the Checks window loses its button. This changes PCB PRD D13, in M8.
  - **Claude's, to be changed when they don't please** (they follow from that, or have an ordinary default):
    - A window "Assembly" in a design, in an enclosure's drawing and beside the project's 3D picture, made with `bs-treeview`. A project has a root for each of its assemblies. Boards that are plugged together
      without an enclosure are an assembly too, so they are checked as well.
    - Each line has the number of errors and warnings under it, so a closed branch still says that something is wrong.
    - Everything that touches in 3D is one line in "Physical conflicts": two boards, a board and the case, the lid or a post, and a connector that stays behind its opening. The
      branch is there only when it has something in it. The enclosure's line holds what is wrong with the case itself: no closed shape in its drawing, no room for the lid's screws.
    - Pressing a board's check goes to that board and zooms to it, as in the Checks window. Pressing a collision shows it in the 3D window.
    - Touching is an error. Accepting a physical finding with a reason is left out after all (§8.7, 3).
  - **The owner's, 2026-12-20, on "too close" in 3D:** "Actually physical clearance doesn't really concern me. clearance Is more important for the pcb traces. BUt if you think this is relevant, you can
    implement that". It is left out. Measured before it was: with the default box (rounding 3 mm outside, wall 2 mm, so 1 mm inside, and 0.5 mm of room) a board's
    square corner is 0.29 mm from the rounded inside corner, so every default case would have been too close. The gap test that the contacts use is short of the
    true distance where two corners come nearest, by up to √3, so it would also have warned of things that are further apart. Both can be mended (an inside
    rounding no larger than the room, and the distance between corners and from a corner to an edge as well), for warnings that the owner doesn't need.
    - The checks of a schematic's sheets belong to no board. They stay in the Checks window.
- **D25 — Files for printing:** STL and 3MF, case and lid apart, each one closed solid (F24). S7 says whether our own building blocks are enough. Otherwise
  `manifold-3d` joins them (Apache-2.0, 0.8 MB unpacked, loaded only when needed). Writing a case as STEP is not in this work: it needs a library of several MB. Reading one is (D47).

### 4.5 Projects

- **D26 — The project page becomes an overview in columns:** schematic, boards, enclosures, with the boards in a frame per implementation (D42). The line between two says what it is and how it stands: in step, changes
  waiting (with their number), frozen, source gone, conflicts. Cables run between boards.
  - The number is known for a frozen board. An implementation that isn't open only says "behind": nobody has worked out its changes yet (D42).
  - On a phone the columns stand under each other, and each card lists its links as chips. The lines are left out there.
  - Components and libraries stay a list below.
  - Every card is a real link, and opens the right tab (`?view=`).
- **D27 — The editor states what a document holds, as it states its links** (PCB J2): for a design its implementations, with their boards (name, size, parts, changes waiting, frozen)
  and connections; for an enclosure, its case. So the server still reads no drawing (F17).
- **D28 — A project stays a grouping, without data of its own.** Cables belong to the implementation, places to the enclosure. A document can be in several projects (PCB D21), and
  data in the project would then differ per project.
  - A cable between two *designs* is therefore not possible yet (§9).
- **D29 — "New project" asks what to start with:** a name, how many boards, an enclosure or not. The boards come in one implementation. "New" on the page offers an enclosure, a drawing and a PCB layout,
  and opens what it made. For a layout it asks which schematic it comes from, as the owner put it (D38), or makes a new one, and which implementation it goes in.
- **D30 — The lists show it too.** My drawings and PCB designs get a column with the project and the linked documents, with the same state. The editor shows the
  project's name beside the drawing's, as the way back (F6).
- **D31 — The page is live:** a save in another tab shows within two seconds.

### 4.6 Getting it made, and more

- **D32 — Everything that is ordered goes per board:** Gerber, drill, parts list, pick and place, KiCad. "All boards" makes one zip with a folder for each, a total parts
  list and the cables. Printing has a pin table per connection.
- **D33 — The same board several times:** a number on the board, for four equal sensor boards. It counts in the parts list and can be placed several times in
  an enclosure. Connections to each copy come later.
- **D34 (owner, 2026-12-19: "Good idea. B") — Several boards on one panel.** "One euro-card with everything on it. You receive the fabricated PCB, then cut it in 4 yourself." The details are
  Claude's:
  - **The user picks** boards of an implementation and how many of each, and a size: a eurocard (100 × 160 mm), 100 × 100 mm, another, or as small as fits. Mercator arranges them; they can be dragged.
  - **Three ways to part them:** a printed line to saw along, with room for the saw; V-cuts, only straight across the whole panel; or tabs with small holes, to break.
  - **What it costs at the fab:** JLCPCB charges extra for different designs that come apart, and counts boards in one outline with only printed lines as one design (its help page, 2026-12-19). It doesn't publish
    the amount, so Mercator shows the number of designs and not a price.
  - **Only boards that can be made together:** the same number of layers, thickness, copper, finish and colours. Mercator names the one that doesn't fit.
  - **The panel follows its boards.** It is made from them each time its files are made. The implementation keeps only their places.
- **D35 — A cable drawing** from a connection: both plugs, pin 1, the length, the wires.

**Ideas left for later**, best first: a front panel made as a board; vents, text and light guides in the case; a system
diagram made from the connections.

## 5. Questions for the owner, all answered

A smaller choice that comes up later follows the owner's rule from #850: "The most advanced experience".

- **Q1 — One document for the schematic and all its boards, or a document each?** **Answered: A,** if several people can work on it at the same time (§11).
  - A: one document, shown as separate items in the project. **Recommended** (D1): the sync and undo you like stay as they are.
  - B: a document per board. Closest to your words, and two people could work on two boards. But moving a part is two steps in two documents, and the
    sync has to be built again across documents.
- **Q2 — May Mercator change a connection by itself?** **Answered: B, always** (D11), and the board's check shows what is in the way.
  - A: only when no footprint changes: spare pins, freed pins. **Recommended** (D11).
  - B: always, also larger connectors. Less work, but a routed board can change without being asked.
  - C: never; everything waits in a list.
- **Q3 — Do connectors that Mercator makes appear on the schematic?** **Answered: a hybrid** (D44). A symbol says where signals may cross; the connector belongs to the implementation.
  - A: as a tag at the net ("Display, J2 pin 5"). **Recommended** (D17): the schematic stays about the circuit.
  - B: as real symbols, as KiCad users draw them. More to keep tidy.
- **Q4 — Which connections first?** **Settled by the owner's examples** (a header through a stack, band connectors between enclosures). **Recommended:** boards plugged into each other, and ribbon cables with 2.54 mm plugs (D15).
- **Q5 — What is the case for?** **Answered: both,** the made one first (D20, D47).
  - A: 3D printing, made by Mercator. **Recommended** (D20).
  - B: checking against a bought case. Less to build, but then there is nothing to print.
- **Q6 — "Multiple PCBs or multiple PCB layouts": did you also mean several layouts of the same board,** such as one with large parts and one with small? **Answered: yes, from the start** (D38).
  - A: later; copying the design does it meanwhile, without the sync. **Recommended**.
  - B: now. The same part then stands on more than one board, which every check and parts list must understand.
- **Q7 — One pull request, or one per milestone?** **Answered: one per milestone, with the first two together** (§7), so that no version goes live in which a schematic can be divided over boards
  that can't be connected.
- **Q8 — Panels with different boards?** **Answered: yes, as the last milestone** (D34). PCB §6 left panels to the fabs. They do that for copies of one board, but a mix of boards is yours to make.
  **Recommended:** yes, as the last milestone.

## 6. Spikes

Each ends in a yes or a no. S1 to S4, S11 and S12 come before the first milestone, because they can change D1, D2, D5, D12 and D40.

- **S1 — A board as a layout** (D2). Give `readBoard` and the sync a board, and run a two-board design through them. Also try a plain block instead.
  - **Pass:** a board's checks, fabrication files and 3D are byte for byte the same whether it is alone in the design or one of three. Each board shows only its own
    parts. A DWG export and import keeps them all.
  - **And its size:** with 3 boards of 2,000 pads each, an edit and its sync stay under 50 ms.
  - **And an implementation that was closed** during 20 changes of the schematic opens as the same boards as one that was open (D42). A header that Mercator made is still on its board after a sync (D9).
  - **Answer (2026-12-19, from the code): a layout, and model space for the first** (D2). The sync needs nearly nothing: it matches by part, and within an implementation a part is on one board, so
    `boardSync` gets the footprints of all its boards at once. Three places read "the board's footprints" for it. What is left is telling 25 worker files and about 35 places in the page which
    board. The passes above become M1's tests.
- **S2 — A block that moves to another board** (D3, D8). **Pass:** one Ctrl+Z brings back its footprints, their nets and their tracks; the tray of the right board shows it; no
  board asks for a track to another.
- **S3 — A 2-layer and a 4-layer board in one design** (D5). **Pass:** each has the right number of copper files, the right 3D and the right layers in the list, and
  vias go no further than their own board.
- **S4 — Which pin meets which** (D12). Real footprints: a header and socket stacked, with the socket on top and below; a ribbon with both plugs on the same and on opposite
  faces; a flat cable of both types with contacts above and below.
  - **Pass:** every computed table equals one made by hand from the makers' drawings. And the owner checks one real ribbon cable with a meter.
  - **Answer (2026-12-19): stacked, yes.** The tables are tests (`pcb/src/connectors.test.ts`): with two rows, the connector under its board has pin 2 at the other's pin 1, and so on in pairs; with one row
    the numbers are the same. Flat cable is M7's. On a ribbon cable pin n of every plug is conductor n, whichever side it is on; the meter is still to come.
  - **Fail for a kind:** that kind is not made automatically; the user fills in the table.
- **S5 — Connector data from the library** (D14). **Dropped (2026-12-19):** Mercator makes the connectors between boards itself, so their data is known. It comes back if a library's connector may be
  used for one. The JST plugs of M7 didn't need it: Mercator makes those too, from the maker's own drawings (§8.6 item 6).
- **S6 — A connection that stays right** (D11). A script adds, renames and removes nets, swaps pins, moves parts and undoes it all. **Pass:** no net ever changes pin by itself, the
  header grows when it is full, and undo ends exactly where it began.
- **S7 — A printable case** (D20, D25). A rounded outline, four posts, two openings, a lid. **Pass:** case and lid are closed solids (every edge has two faces), built
  in under 100 ms, and open in PrusaSlicer without repair. Built with our own pieces first, then with `manifold-3d`.
- **S8 — Two boards and a case in 3D** (D21–D23). Measure first what one board takes today, because nobody has. **Pass:** the enclosure shows two 30-part boards within 2 s, and moves
  smoothly on the owner's phone. A bought case of 100,000 triangles is checked against both boards within 1 s. An opening follows its connector to within 0.1 mm. A board 1 mm too high is reported, and one that just fits is not.
- **S9 — The overview** (D26). With 4 and with 30 documents, on a desktop and at 390 px. **Pass:** no new package, usable with the keyboard, and the owner finds the board
  with waiting changes at a glance.
- **S10 — A good split** (D19). The 30-part sample design, and made-up ones of 100 and 300 parts. **Pass:** under 1 s for 300 parts; every board within its area; no more connector
  pins than the best of 1,000 random tries; on the sample, no more than a split made by hand.
  - **Answer (2026-12-20): yes, as far as a machine can say** (measured in Node; the tests are `pcb/src/board-split.test.ts` and `worker/pcb-split.spec.ts`). The division itself, on made-up designs, each
    board between half and one and a half times its fair share:

    | Parts / nets | Boards | Pins | Best of 1,000 random | Time |
    |---|---|---|---|---|
    | 30 / 30 | 2, 3, 4 | 3, 6, 9 | 7, 15, 19 | 19, 4, 6 ms |
    | 100 / 95 | 2, 3, 4 | 3, 6, 9 | 35, 53, 67 | 19, 32, 31 ms |
    | 300 / 280 | 2, 3, 4 | 3, 6, 9 | 119, 163, 198 | 88, 125, 217 ms |

    The whole proposal as the form asks for it, with its connectors and sizes: 8 ms for 30 parts, 43 ms for 100 over 4 boards, 261 ms for 300 over 4. Accepting it takes 0.3 to 2.9 s, most of it Place all.
    Those were rows of ten parts with one net from each row to the next, where the fewest cuts are known: one for each board beyond the first, and that is what it found.
  - **How full a board can be.** Place all on a board with an edge needs the parts' area with their room times 1.4 (10 parts; at 1.25 one part is left over), 1.1 for 30 and 80 parts. So a board with a size counts
    as full at 1/1.4 of it, and a board of any size gets 1.7 times the area, as Place all gives a board without an edge.
  - **Left:** a split of a real design beside one made by hand. That is the owner's to judge.
- **S11 — Two tabs, two boards, one schematic** (D40). Before M1, because it decides how a design is stored; it stays as an automated test. Two tabs each make 200 changes at once, in their own part.
  - **Answer (2026-12-20): yes** (`worker/two-tabs.spec.ts`, §11). A save may be refused because the other tab saved first; it is made anew and goes through.
  - **Pass:** nothing is lost, no handle or id is given twice. A board's own tab arrives at the same board as today's single command does, for 20 recorded changes of the
    schematic. Ctrl+Z in one tab leaves the other's work alone. A track that joins two nets reaches the schematic in the other tab.
- **S12 — The takeover** (F27). Tab 1 adds a net, tab 2 takes over and draws a track. **Pass after the fix:** the net is still there.
  - **Done (2026-12-19).** Read in the code and not run before the fix: nothing but a header operation changes the head a tab sends, and a remote save never made one. Now it does (`worker/remote-save.ts`),
    and a tab forgets its undo steps when another tab changed the same record: an undo would have put the old one back (since M3 only that step and the ones under it: the steps after it can still be undone). Tests: `remote-save.spec.ts`, `header-edit.test.ts`.
- **S13 — A shared header moves and grows** (D11, D37). **Pass:** it stands at the same place on every board that isn't frozen; what is in the way is in that board's check; no other board ever loses
  a track; growing from 2×5 to 2×6 leaves the ten tracks it had connected.
- **S14 — A stack in every order** (D41). Three boards with eight pins between them. **Pass:** for all six orders the table of used, passed and absent equals one made by hand. A pad that only
  passes a pin gives no error. Changing the order 20 times and back removes no track, and the table ends where it began. (A header may stay larger: it never shrinks by itself, D11.)
- **S15 — Blocks** (D44). The owner's regulator and the 30-part sample, with symbols on chosen wires. **Pass:** the blocks equal those found by hand; without supplies left out each is a single
  block, with it they divide; an incomplete symbol names every net that still joins its sides, by a wire or a label, also with three boards in a triangle; both sides on one board give the same board as without the symbol.

## 7. Milestones

| | What | Spikes | Size | Pull request |
|---|---|---|---|---|
| **M0** | The spikes that decide the foundation. Revise §4 from their answers | S1–S4, S11, S12 | M | 1 |
| **M1** | **Several boards.** The new storage (the first half of D40), D1–D8, D32, D38, D39, D42–D44. Tabs per board; names in the enclosure's tabs (F2); a second outline offers to become a board (F1). The takeover fixed (F27) | S15 | L | 1 |
| **M2** | **Connections.** D9–D17, D37, D41, D45, D46; stacked boards and ribbon cables | S5, S6, S13, S14 | L | 1 |
| **M3** | **Working at the same time.** The second half of D40: a lock per part, the sync in the tab that holds the board, requests to the schematic | S11 as a test | L | 2 |
| **M4** | **Projects.** D26–D31, F5–F8 | S9 | M | 3 |
| **M5** | **The enclosure and the project in 3D.** D20–D25, D36, the light of D45 in 3D, then D47 | S7, S8 | L | 4 |
| **M6** | **Suggest a split.** D18, D19 | S10 | M | 5 |
| **M7** | **More.** Panels; JST, wires and flat cable; cable drawing; the same board several times (D33–D35, D15) | | M | 6 |
| **M8** | **The assembly's tree.** The boards and the enclosure with everything that is wrong in them; checks that follow every change; stacked boards without an enclosure (D50; accepting a physical finding is left out, §8.7) | | M | 7 |

- **The order** (owner, 2026-12-19): one pull request per milestone, with M1 and M2 together. M3 is built although sharing (#849) isn't near ("we'll do everything now anyway"): until then it is
  tested, and used, with two tabs of one account.
- **The first pull request is #910, with this file in it** (owner, 2026-12-19: no pull request with only documents, because every merge starts a release run). It stays a draft until M0, M1 and M2 are done.
- **Queueing:** Claude queues each pull request when it is ready, without asking again (owner, 2026-12-19). Going live deletes nothing (D39).
- **What only the owner can do:** check a real ribbon cable with a meter (S4: until then Mercator says with each cable that it has not been measured), look at the overview (S9) and
  the 3D on their own phone (S8), and print the first case (M5).
- **Every milestone ends with:** translations (en, nl, fr), the model and security synchronize where the model changed, the E2E for its scenarios, and a check by hand
  on a desktop and at 390 px. Tests run once, at the end.
- **Before each pull request is queued, its scenarios are gone through in the running app with the browser** (owner, 2026-12-19). What turns up is fixed first, and
  what could not be checked is named.

## 8. Plan

- [x] Research: eleven investigators and a tour of the live site (2026-12-19).
- [x] This file, and the owner's answers (§5, §11).
- [x] M0: S1 (answered, D2), S11 (the records answered, D40; two tabs in M3) and S12 (done). S2 and S3 become M1's tests, S4 opens M2.
- [x] M1: several boards. In this order:
  - [x] the takeover (F27);
  - [x] the model: `PcbBoard`, `PcbImplementation`, records of their own, designs of before converted (D2, D4, D40): `cad/src/pcb-boards.ts`, `pcb-records.ts`;
  - [x] the worker told which board: reading, checks, pours, 3D, fab, Place all (D5, F10);
  - [x] the sync over every implementation's boards, Freeze per board (D3, D6, D48): `snap/src/pcb-board-sync.ts`, `worker/pcb-board.ts`;
  - [x] the page: a tab per board, each with its own overlay, fills and layers (`viewer/pcb/design-boards.ts`, `sketch-view.ts`, `render/src/layouts.ts`);
  - [x] the board connection symbol and the blocks (D44, D49): `pcb/src/circuit.ts`, `snap/src/pcb-schematic-commands.ts`, `worker/pcb-board-symbols.ts`;
  - [x] "Send to board" (D8): `snap/src/pcb-divide.ts`, `worker/pcb-send.ts`;
  - [x] the Board window: the list of boards, new, rename, delete, settings per board; colours on the sheets (D7, F2): `pcb/pcb-boards-page.ts`; a second outline (F1): the op `splitOutline`;
  - [x] implementations: new, copy, other footprints, take over a layout (D42, D43): `worker/pcb-boards-modify.ts`;
  - [x] files per board and for all boards (D32): `pcb/pcb-outputs.ts`, `worker/pcb-fab.ts`, `worker/pcb-kicad.ts`; links, references and print per board (`worker/reference-links.ts`, `worker/enclosure.ts`);
  - [x] the tests and specs, E2E (`MercatorPcbBoardsTests`), the check by hand.
- [x] M2: connections. In this order:
  - [x] the model (D9, D41): `PcbConnection`, `PcbStack`;
  - [x] the connectors' footprints and which pin meets which (D12, D14, S4): `pcb/src/connectors.ts`;
  - [x] the plan: pins, growth, supplies, stacks and cables (D11, D13, S6, S14): `snap/src/pcb-connections.ts`;
  - [x] the connectors on the boards: a free place, one position over a stack, tracks that follow (D37, D46, S13): `snap/src/pcb-connector-place.ts`, `worker/pcb-connect.ts`;
  - [x] the Connections window: kind, connector, size, pins, the stack's order, the supplies (D13, D17, D41): `viewer/pcb/pcb-connections-panel.component.ts`, `snap/src/pcb-connection-changes.ts`;
  - [x] the checks (D16): `worker/pcb-connection-state.ts`;
  - [x] a net lit up everywhere, with its label, and where a pin of the symbol or the connector goes (D17, D45, D46): `worker/pcb-probe.ts`, `viewer/pcb/connections.ts`;
  - [x] the texts;
  - [x] specs, E2E, the check by hand.
- [x] M3: working at the same time (§8.2).
  - [x] the server: a lease per part, a range of handles per tab, the saves in their order, what a connection missed: `DrawingLeases.cs`, `DrawingChannels.cs`, `DrawingService.cs`;
  - [x] the worker: the parts of a command, borrowing, joining what another tab saved, the boards that follow it: `worker/edit-parts.ts`, `worker/work-together.ts`, `worker/pcb-follow.ts`,
    `cad/src/shared-lists.ts`, `render/src/saves.ts`;
  - [x] the page: `part-leases.ts`, `drawing-edit-session.ts`, the lock on a board's tab;
  - [x] S11 and the specs, the check by hand.
- [x] M4: projects (§8.3).
  - [x] the server: what a design holds and which board a link is about, the overview, the places of the lists, the channel: `DrawingService.cs`, `ProjectService.cs`, `ProjectChannel.cs`;
  - [x] the worker states the boards with its saves: `worker/stated-content.ts`, `worker/document-links.ts`;
  - [x] the page: `projects/project-overview.ts`, `projects/overview-lines.ts`, `projects/project-page.component.ts`;
  - [x] "New project with boards…" and "New" on the page: `projects/new-project.service.ts`, `import/drawing-upload.service.ts`;
  - [x] the lists' columns and the project's name in the editor: `projects/drawing-places.ts`, `library/library-nodes.ts`;
  - [x] the specs, the server's tests, and the E2E (`MercatorProjectTests`);
  - [ ] the check by hand.
- [ ] M5: the enclosure and the project in 3D (§8.4).
  - [x] a solid from prisms, with its files for a printer (S7, D25): `view3d/src/prisms.ts`, `print.ts`;
  - [x] the case, where the boards stand, the openings, the checks, a bought case (D20-D22, D24, D47): `libs/mercator/enclosure`;
  - [x] the worker that puts it all together, and the stage that shows it (D23): `viewer/assembly/`, `viewer/stage3d/`;
  - [x] the enclosure's window, the board with everything round it, lit nets in 3D (D23, D45): `assembly/enclosure3d-panel.component.ts`, `pcb/pcb-board3d-panel.component.ts`;
  - [x] the project in 3D, and where its things stand (D36): `projects/project-3d.component.ts`, `Project.Places`;
  - [x] the texts, the specs, the E2E (`MercatorPcbWorkflowTests`, `MercatorProjectTests`), S8 in Node;
  - [ ] the check by hand, at 1440 and 390 px.
- [ ] M6: suggest a split (§8.5).
  - [x] the division, in Polyglot (S10, D19): `Mercator.Pcb/pg/split.pg`;
  - [x] what stays together, and a net cut for any number of boards: `pcb/src/board-split.ts`, `board-cut.ts`, `board-blocks.ts`;
  - [x] the proposal and its acceptance, in the worker: `worker/pcb-split.ts`, `worker/pcb-boards-modify.ts`;
  - [x] the command and its form: `snap/src/pcb-split.ts`, `pcb/pcb-split-dialog.component.ts`;
  - [x] the texts, the specs, the E2E (`MercatorPcbBoardsTests`);
  - [ ] the check by hand, at 1440 and 390 px.
- [ ] M7: more (§8.6).
  - [x] the panel: `pcb/src/panel-pack.ts`, `panel.ts`, `panel-fab.ts`, `snap/src/pcb-panel.ts`, `worker/pcb-panel.ts`, `pcb/pcb-panel-dialog.component.ts`;
  - [x] its files, and the number of a board in the parts lists (D33): `pcb/pcb-outputs.ts`, `worker/pcb-fab.ts`;
  - [x] cables with plugs, loose wires, flat cables (D15): `pcb/src/connectors.ts`, `snap/src/pcb-connections.ts`, `pcb-connector-place.ts`, `enclosure/src/cables.ts`;
  - [x] the drawing of a cable and what it is made of (D35): `pcb/src/cable-drawing.ts`, `pcb/cables.ts`;
  - [x] several copies of a board in an enclosure (D33): `worker/reference-links.ts`, `enclosure/src/settings.ts`, `assembly/assembly-desk.ts`;
  - [x] the texts, the specs, the E2E (`MercatorPcbBoardsTests`);
  - [ ] the check by hand, at 1440 and 390 px.

### 8.1 Open ends of M1 and M2

Known and not done yet. A line goes when it is.

- **Left as it is:** an import goes to model space even when another board is in view, and image zones work on model space only (the log says so). An OUTLINE with two corners in one line ends
  without a word, and "Pin R1-2 () is not connected" shows empty brackets; both were so before.
- **Only on a developer's machine:** the Angular development server stops serving the import's worker after it rebuilt, so an import, or a new enclosure, then says "The import stopped". A fresh start serves it.

### 8.2 M3: how it is built (Claude's; revised 2026-12-20 after reading the code it starts from)

**The idea in two lines.** A board that another tab holds is treated as a *frozen* board (D4), which the sync, the checks and the connectors already know. And a command that needs a part another
tab holds *borrows* it for a moment.

1. **Parts.** A name that means nothing to the server: '' for the whole drawing (every drawing that is no design), and in a design `s` (the sheets, nets, components, implementations, and what
   the header keeps of the design) and `b<id>` (a board: its record, and the shapes in its space). '' and any other part exclude each other. Taking and restoring a snapshot ask whether
   anyone else holds any part.
2. **The lease** is per drawing and part, in memory as before. One call takes and renews: the tab names the parts it wants, and the answer says which it holds, which another tab holds, the
   content's version, and its range of handles. A tab wants every part that is free, so alone it has all of them and nothing changes for it.
3. **A save names the parts it changed,** which the worker works out from the operations. The server refuses it when another tab holds one.
   **The save itself takes the lease of a board it makes, and ends that of a board it deletes** (`DrawingLeases.ClaimForSave`, `Saved`). The save says which boards it deletes (`gone`), the answer
   which parts the tab gained (`gained`), and the other tabs hear it right after the save. So there is no moment in between in which another tab can take such a board. The server forgets what was
   deleted when a snapshot is restored or a file is uploaded, because the board may be back then. In the page, the worker says which boards it made (`made`): the tab holds them from then on.
4. **What has no holder is the rest of the head:** the tables (layers, styles, blocks), the dictionaries, and the header's other members. Two tabs may both add a layer. When another tab's save
   arrives, a table's list is merged with this tab's waiting changes: theirs, with what this tab added and without what it removed. A header member that waits here stays this tab's.
5. **A save made on an older version** is taken back, waits until the live channel has brought that version, and is made anew on it. The server merges nothing. When the channel does not bring it
   in ten seconds it is a conflict, as today. The channel now sends each tab its messages in the order of the saves, and a tab that connects again says which version it has and gets the saves after
   it: the server keeps those of the last two minutes, at most 1 MiB per drawing.
6. **Handles.** The first tab goes on from the seed, without an end. A tab that comes beside it gets a range 2²² further on, and the first hears where its own ends. The seed in the header is the
   highest handle any tab used, so a drawing opened later starts above all of them. Ids need no range: only the holder of `s` gives them out.
7. **Borrowing.** The worker knows which parts the tab holds. A command that would change another one is not done: the worker puts the design back as it was and says which part it needs. The page asks
   the holder, which saves, lets it go and says for whom; the page then runs the command again, on the drawing as it is by then, saves, and gives the part back. The holder takes it
   back at once. After eight seconds the one that asked hears that the part is busy. Undo and redo are commands like any other here.
   - **Two commands that each need what the other tab has** would wait for each other. The tab whose name (a random one) comes first goes first; the other gives it all that it needs and asks again
     afterwards. But a tab that has lent something waits until that command is done before it asks for anything, and gives it whatever else it needs. Without that rule a tab that does one command
     after the other never lets the other one finish.
   - **A loan is a loan:** the release says so, and the part always goes back, also when it comes too late for the command.
   - **Undo beside another tab.** A step that would put something on what another tab deleted since (an erased footprint back on a board that is gone) is forgotten, with the steps before it. And an undo
     in a design leaves the footprints, layers and styles it made when the server has them: the other tab may have placed that footprint a moment ago. They stay in the drawing unused, as they do after
     erasing the symbols.
   - **A new connection borrows both its boards** (`EditParts.needBoards`), so its two connectors are one step. *Known limit:* a connection that Mercator makes by itself, because a net now crosses to a board
     that another tab has, gets its connector there from that tab. That changes the record the step changed too, and the step can't be undone any more.
   - While a command waits, the tab still saves, gives parts away and takes in what others save. Only edits wait, and bringing a board in step is an edit.
8. **Following.** The tab with the schematic brings along the boards it holds, in the same command, as today. After another tab's save, or when a tab gets a part, the worker makes the plan again and
   does what it may: on its own boards the footprints, pads, copper and connectors; with `s` the nets that no board holds any more. Nothing to do is the usual answer, and that ends it: the plan of a
   board that is in step is empty. It is not an undo step, because undoing it would only put the board out of step. When a part it needs
   is busy, it tries again three seconds later.
9. **The page.** Whether it may edit is about the part in view. "Edit here" asks for that part. The tab that holds it hands it over by itself, once its changes are saved, when the part is not on
   screen there, or no longer; sketches side by side are all on screen, and nothing is in a browser tab that is behind another one. Otherwise it asks its user, as today. A mark on a board's tab says that
   another tab has it.
10. **Tests.** S11: two designs open over a server in memory (`worker/two-tabs-test-kit.ts`: the real session, leases and worker logic), forty random changes each; the merge, the range, the leases and
    the save on the server; two pages of one account in the browser.

**Not done:** merging two people's changes within one board (D40, "not chosen"). **Known limit:** three tabs whose commands need each other's parts at the same moment can wait in a ring;
after eight seconds one of them hears "busy" and the rest goes on.

### 8.3 M4: how it is built (Claude's, 2026-12-20, after reading the code it starts from)

1. **What a design holds is stated with its saves, as its links are** (D27, F17). `Drawing.Boards`: each board's id, name, size, number of parts, parts without a place, changes waiting, frozen, and
   its implementation. `Drawing.Connections`: each connection's boards, kind, pins and signals. The worker works them out from the plan that also fills the Board panel, so the two can't differ.
   - **A link says which board it is about** (`DrawingLink.Board`). Until now two boards with their edge from one drawing were one link.
   - **A statement without a save:** a design that was imported, or saved before this, states its boards once when a tab that may edit opens it (the worker's `state` message, from the tab that has
     the schematic). It is a `PATCH` without operations, which leaves the version and the modified time alone, needs no lease, and must name the version it is about. One that the server doesn't take is
     no failed save: the next save says it. Until then the page shows a design as what every new one is: one board, without numbers.
   - D48 took away the case "an implementation that isn't open is behind" (D26): every implementation follows in the same command.
2. **The overview** (D26) is a grid of three columns, with the lines in an SVG behind the cards. No package: the cards are ordinary HTML, and one function (`overview-lines.ts`) turns the cards' places
   into paths. A row per design; an enclosure that two designs stand in is shown once, with a line from each.
   - Each card says its links in words too. On a phone these are the chips. On a wide screen only a screen reader gets the ones that a line shows and that are up to date: what asks for something
     (updates waiting, frozen, a conflict) is in words there as well.
   - An enclosure that shows a board and also gives that board its edge has one line, in the state that asks for most.
   - Drawings that no design has a link with, and style drawings, symbols, footprints, components and libraries stay lists below. So a surveyor's project looks as it did, with its links as chips per drawing.
3. **Live** (D31): the channel `project` over the tab's one WebSocket (#916). It says only *which* document changed: the project, a member, or what a member copies from. The page then reads the overview
   again, at most once a second, and follows anew when the project's documents are others. The news comes from the store (`ISparkChangeFeed.OnCommitted`), so every way to change a document counts, a rename in
   a list too.
4. **New** (D29). "New project…" on the list asks for a name, the number of boards and an enclosure. The page's "New" offers a drawing, an enclosure, a PCB design, a board and a component, and opens what it made.
   - A design with several boards is made in the browser, with the plan that "New board" uses. It states its boards as soon as it is stored, so the page shows them before an editor opened it.
   - A new board asks which design, and which implementation, and then opens that design with the form of "New board" (`?view=new-board-<implementation>`). Nothing is made behind the user's back in a design that another tab has open.
   - **An enclosure is made with its links stated,** as copies that were never taken (their time is 1970, `NEVER_COPIED`), and takes the boards in when it is first opened for editing. So the page shows
     "updates waiting" until then. Until now only the way through the design's Enclosure tab did that.
   - A step that fails undoes the ones before it: the project, the design and the enclosure go again.
5. **The lists** (D30): the columns "Project" and "Linked to" on My drawings and the PCB lists, only when a drawing of that list has some: a surveyor without projects sees no empty columns. They come from
   one request per list, `GET /projects/around?kind=…`; the editor asks the same for its one drawing, and shows the project's name in front of the drawing's, as a link.
6. **The address opens a board:** `?view=board-3`, beside `sheet`, `board`, `3d` and `new-board`.

### 8.4 M5: how it is built (Claude's, 2026-12-20, after reading the code it starts from)

1. **A solid is a list of prisms, added and cut one after another** (`libs/mercator/view3d/src/prisms.ts`, S7). All outlines are laid over each other once on a whole-number grid and divided where they
   cross. The plane falls apart in faces that share their edges, and each face times each layer of height is a cell that is in the solid or not. So the result is closed whatever the case looks like,
   without a repair step and without a package. A wall, a post with its hole, an opening in a wall and the lid's lip are all such prisms. What can't be one is a round hole in an upright wall: openings
   in walls are rectangles.
2. **The case** (D20) is `CadHeader.enclosure`, a small object of its own in the head of a drawing, changed by one header operation, so undo, saving and another tab get it as they get the units. A DXF or
   DWG drops it, as it drops the links to the boards that the case is made round.
   - **Its outline** is a box round the boards, or a closed shape that the user drew: the largest one that holds the boards, or the one picked. That shape is the outside of the wall, the inside, or
     the board's edge (then the wall stands the board's clearance away from it). With a board that takes its edge from this drawing only the last is offered.
   - **Openings drawn by the user** are closed shapes on the layers `Case lid` and `Case floor`: what is on such a layer goes through it. A layer needs no list to keep up when a shape is copied or
     erased, and the ties of UI D57 work on them as they do now.
   - **Heights** are worked out: the floor, room under the lowest board for its leads (and for the posts' inserts), the boards, room above the highest part, the lid. Each can be typed instead.
3. **Where a board stands** (D21) comes from three places, in this order.
   - **Its stack.** A design already says which boards are plugged together, how they lie over each other and how far apart (`PcbStack`, `PcbConnection.height`, M2). The lowest of them that the drawing
     shows gives the place; the others stand on it, wherever their copies were drawn. The user can take a board out of its stack.
   - **The insert** gives x, y and the turn. A copy that was mirrored shows the board from below, so that board lies upside down: what the drawing shows from above is what the case holds. So there is
     no second place where "upside down" is kept; the switch in the window mirrors the copy.
   - **The case** keeps the height above the floor, and on which of its four edges the board stands, if it does: for each copy of a board by itself, as the drawing can show a board twice (D33).
4. **3D of the whole is worked out in a worker of its own** (`assembly.worker.ts`): the records of the designs and the enclosures go in, boards in 3D, cases, openings, cables and checks come out. The
   drawing's own worker stays free, and the same worker serves a board's 3D window, an enclosure's, and a project's page. What is open in the editor comes from the editor's worker, with what isn't saved.
5. **One stage for all three** (`Stage3dComponent`): canvas, views, full screen, PNG and `.glb`. The board's window, the enclosure's and the project's put their own switches under it.
6. **Checks** (D24) compare triangles with prisms, by looking for a direction that separates them. Everything on a board is a prism already; a board's plate is cut into triangles first. What is
   checked against, a wall, the lid, another board or a bought case, is triangles. So a bought case needs no other method (D47). Touching is allowed up to 0.1 mm: a board rests on its posts.
7. **Files** (D25): STL (binary), one for the case and one for the lid, and a 3MF with both side by side; the lid lies on its outer face, as it is printed. Mercator looks at the mesh once more
   before it writes it, and refuses with the reason when an edge doesn't have exactly two faces.
8. **The project's page gets a tab "3D"** (D36), `?view=3d`: every enclosure with its boards, and the boards that are in none, in one row, those joined by a cable next to each other. With "Move" on, a press
   takes hold of one and moves it. From then on every thing keeps the place it has, also those nobody moved: a row that closes up would move what the user didn't touch.
9. **A board without an edge stands somewhere too:** the box round its parts is its plate until it has one. Without that its height was infinite, and a cable to it had no end (found with a design of two
   boards that were just divided). The picture shows that plate too, see-through, and names the boards: without it their parts hung in the air (found in the running app, with a stack of which three boards had
   no outline yet). A board with neither an outline nor parts is not in the picture, which names it under itself; when every board is that empty, the picture says that there is nothing to show yet.
10. **How deep something is in a bought case** is measured against the whole flat piece of wall and not against one triangle: out of a small triangle the way is always short, so a file with many triangles said 1.2 mm
    where it was 1.75 (found while measuring S8). Pieces count as one wall when they lie in one plane and hang together, so the two sides of an opening stay apart.
11. **The switch "Enclosure"** (D23, the owner's) stands beside the switches of the board's layers and puts the case round the board, see-through, with its lid. It is the same case as in the enclosure's window,
    turned back to where the board lies, so the layers' switches and colours keep working. An enclosure without a case still shows its lines (UI D58), and a board that stands in no enclosure says so. It is off at
    first: the window is about the board, and a case needs other drawings to be read. With "Everything around it" on, in the enclosure's window too, the same switch takes the place of "Hidden" in the list
    of looks; the project's page keeps its own button for it (D36).

**S7, answered (2026-12-20).** A case of 104 × 56 × 32 mm with rounded corners, eight posts with holes and two openings: 5,196 triangles, every edge with exactly two faces, in 14 to 32 ms in Node, at four
angles in the plane. 3,000 random solids of up to nine shapes each, cut and added at random: not one open edge and no failure. Two that touch along a line only (1,155 of those random ones did) are
counted apart, because a slicer can't tell which belongs to which; the case avoids it. Opening it in a slicer is left for the owner's first print.

**S8, measured in Node (2026-12-20).** Two boards of 31 parts each (30 and the connector), plugged together, in a made case:

| | surface parts | parts with leads | limit |
|---|---|---|---|
| read both boards, make the case, check everything, first time | 238 to 273 ms | 133 to 203 ms | 2 s |
| the same again, warm | 99 to 164 ms | 116 to 181 ms | |
| after a change of the case only | 36 to 51 ms | 41 to 57 ms | |
| the scene for the graphics card | 17 to 28 ms, 17,160 triangles | 27 to 28 ms, 40,311 triangles | |
| a bought case of 202,800 triangles, checked | 53 to 124 ms | 138 to 256 ms | 1 s (for 100,000) |

An opening is made from its connector's own box each time, so it follows it exactly. A part 1 mm too high is reported and one that just fits is not (`enclosure.test.ts`, `assembly-desk.spec.ts`). In the running app a
real project is in 3D 1 to 3.5 s after its tab is pressed, reading and all, and an enclosure with its board turns at the screen's own rate (a frame every 6 ms) on a laptop's built-in graphics. Smooth movement
on the owner's phone is theirs to see.


### 8.5 M6: how it is built (Claude's, 2026-12-20, after reading the code it starts from)

1. **The form asks, the worker answers** (D18). SUGGESTSPLIT opens a form with two boards of any size. Each change in it (a board, a size, a part put on a board, a signal kept on one) is a new question;
   while one is being answered only the newest waits. Nothing is stored before "Accept". The question holds everything the answer follows from, so the same input gives the same answer.
   - A board whose width or height is left empty is as large as its parts need, with their connectors; the form shows that size in grey.
   - "Equally full boards" keeps each between 85 and 115% of its fair share, "Something in between" (the start) between 50 and 150%, "Few connections" gives each at least 15%. The fair share follows the sizes.
   - Boards that are alike are numbered by their parts: the first part of the schematic is on the first board.
2. **What moves as one** (D19, D44): the parts on a net that is kept; parts whose pins stand on one point, or that only a wire without room for a symbol joins, because the schematic can't be cut there; and a part
   that hangs on supplies only with its neighbour. Kept are the nets the user keeps, a crystal's signals and differential pairs. The last two now hold for "Send to board" as well: it never proposes to cut them.
   - A crystal is a part Y1 or XTAL1, or one that is called so ("Crystal_GND24"), or an X or Q with a frequency. X1 alone is often a connector.
   - What still joins the sides of a board connection symbol is said for every net, also for one that is kept: the user put the symbol there.
   - In a proposal, a net the user keeps stays whole, also where a symbol stands in it: the user says so in the form that shows the result. One that nobody asked for (a crystal's, a pair's) gives way to a symbol.
3. **What a cut costs.** A net costs a pin for every board beyond the first. A piece of it that has no board connection symbol costs as much again. So a place the user chose goes first, unless it takes more
   than twice the pins.
4. **The connectors are those the design would get:** the proposal runs the same planning as the followers do (`planConnections`, D9) on boards that don't exist yet. Their room is only known after the division,
   so it is made again with that room kept free, at most four times.
5. **Accepting** is one step, joined from several: the new implementation with its boards, with the copper and the rules of the board in view; their edges; the schematic cut and the parts sent, which brings the
   symbols and, through the followers, the connectors; and Place all on each board, at most 1.5 s each. What finds no room waits in the tray, and the command line says how many on which board.
   - A part that is for no board (D3) stays so, and the footprints chosen for the implementation in view come along (D12).
   - It is refused when the schematic has other parts than the proposal, or when a net can't be cut. Both are looked at before anything is made.
   - A net that goes to three boards is cut twice. Where only a name joins the parts, each board but one gets a name of its own (SIG_2, SIG_3).
6. **A signal pressed in the form is kept on one board** from then on: accepting stores it with the net (`PcbNet.keep`). This closes the open end of M2, where nothing in the interface could set it.

### 8.6 M7: how it is built (Claude's, 2026-12-20, after reading the code it starts from)

1. **A panel is one board that is made of others** (D34). The implementation keeps only the size, the way the boards come apart, the gap, the strip and the places (`PcbPanel`). Each time files are asked for,
   `panelFabBoard` joins the boards as they are then into one `FabBoard`, and everything that writes files takes that like any other. Nothing of a panel can go stale.
   - The second copy of a part is `R1_2`, on the panel and in the total parts list alike. A board's number (D33) is how many of it are on the panel at first, and how often its parts count in the total.
   - Boards that can't be made together are named with the reason: layers, thickness, copper, finish, colour of the mask or of the print.
2. **Three ways apart.** The gap starts where the way needs it and can be changed.

   | Way | Gap | What is drawn | Only |
   |---|---|---|---|
   | Printed lines, to saw | 2 mm | the outline is the whole panel; a line of silk round each board | any shape |
   | V-cuts | 0 | a line across the whole panel per cut | rectangles, side by side |
   | Tabs, to break | 2 mm, 1.6 at least | the outline goes round the boards; tabs of 5 mm with 6 holes of 0.6 mm, one per 50 mm of side | any shape |

   - A strip round the panel can be added, for a machine that places the parts.
   - No hole of a tab comes within 0.2 mm of copper: the tab goes elsewhere, and Mercator says it when there is no such place.
3. **Arranging** (`panel-pack.ts`) lays boxes so that straight cuts from side to side part them one after another: somebody who saws does just that. For V-cuts, boards of one height stand in rows. A board
   of another shape can be dragged into the room another leaves. With the keyboard the arrows move it, and R turns it.
4. **What the fabs want** (read 2026-12-20):
   - JLCPCB (https://jlcpcb.com/help/article/pcb-panelization, updated 2026-11-10): a panel with V-cuts is 70 × 70 to 475 × 475 mm, its boards have no gap, two cuts that run beside each other are 2 mm apart, at
     most 25 each way, and not in a board of 0.4 mm. More than 5 designs cost extra, more than 10 are refused. Not for its Economic assembly.
   - JLCPCB (https://jlcpcb.com/blog/v-cut-panelization-standards): the cuts belong on the layer of the outline, marked "V-CUT", and only straight. So that is where they go for JLCPCB; another fab gets a file of
     its own with the Gerber function `Vcut`.
   - JLCPCB (https://jlcpcb.com/help/article/different-design-in-your-pcb-files, 2026-11-16): boards in one outline with only printed lines between them are one design. That is why that way is the first.
   - PCBWay (https://www.pcbway.com/helpcenter/panel_issues/Instructions_and_methods_for_panel_PCB___FPC_flexible_PCB.html): 1.6 mm between boards that are milled apart, 5 or 6 holes to a tab of 0.55 to
     0.6 mm with at least 0.35 mm between them, strips of 5 mm or more; copper 0.4 mm away from a V-cut, and a board of more than 0.6 mm.
   - Eurocircuits (https://www.eurocircuits.com/technical-guidelines/panel-guidelines/customer-panel-by-customer/): 2 mm between boards that are milled, none for V-cuts. Of AISLER nothing was found.
5. **The kinds of connection** (D15) are now: plugged into each other, ribbon cable, cable with plugs, loose wires, flat cable. The last three join two boards and no more. All of them keep the pin table, the
   checks and the growing of M2; only the connector differs (`ConnectorMount` 'cable').
   - The connector that Mercator draws has its cable on the side that looks over the edge of its board. A flat connector lies on its board, so it is turned to the edge it stands at.
   - In 3D a flat cable leaves its connector along the board, and other cables leave upwards.
6. **Their connectors:**
   - JST XH, 2.5 mm, 2 to 16 pins, 3 A (https://www.jst-mfg.com/product/pdf/eng/eXH.pdf): holes of 1.0 mm. The sheet gives 0.9 mm from 3 pins up, and advises larger ones in glass fibre. Plug XHP-n, contact
     SXH-001T-P0.6.
   - JST PH, 2.0 mm, 2 to 16 pins, 2 A (https://www.jst-mfg.com/product/pdf/eng/ePH.pdf): holes of 0.8 mm for the sheet's 0.7 +0.1. Plug PHR-n, contact SPH-002T-P0.5S.
   - Hirose FH12, 0.5 mm, contacts below. The maker's site refused, so its footprint is what two others agree on: KiCad's `Hirose_FH12` and the one LCSC publishes for C506791 (fixing pads of 1.8 × 2.2 and
     1.8 × 2.3 mm; Mercator has the first). **Not confirmed by a source:** its 0.5 A per pin and its height of 2 mm.
   - Holes for wires: 2.54 mm apart with 1.0 mm drills (2 A), and 5.08 mm apart with 1.5 mm drills (5 A). Those are Claude's careful figures. They are no part, so no parts list and no machine gets them.
   - The makers' numbers stand with each connector as `Manufacturer` and `MPN`, where the parts lists look for them.
7. **A flat cable turns its pins round.** With the contacts on the same side at both ends, pin 1 of one connector meets the last pin of the other; with them on opposite sides, pin 1 meets pin 1. Both kinds are
   sold and look alike. The connection says which one it is made for (`oppositeSides`), and the second board's connector is wired for it, so the signals meet. The window and the drawing say which to buy.
   **The owner should check one with a meter** before a board is ordered with it (S4).
8. **The drawing of a cable** (D35) is one page of A4: both connectors as they stand on their boards with pin 1 filled, each wire with its signal and its pin at both ends, the length, and what it is made of. A
   ribbon and a flat cable come as a whole, so their spare wires are drawn; other cables do without those. The page is made by the plot library from a drawing (`cable-drawing.ts`), with the user's own texts.
   - "Cable drawing" in the Connections window gives one. "All boards" puts every drawing in the folder `cables`, with a list to buy from: plugs, contacts, and wires with their length (D32).
9. **Several copies of a board in an enclosure** (D33). Putting a design in an enclosure sets as many copies beside each other as the board's number says, at most 20; more or fewer are made by copying or erasing
   them like any shape. Each copy has its own place, height and side (`CaseBoard.copy`, the handle of its insert). What is set of a connector's opening counts for all copies: the boards are the same.
   A stack and a cable go to the first copy. Connections to each copy come later, as D33 says.

### 8.7 M8: how it is built (Claude's, 2026-12-20, before writing it; D50)

What is there to start from: a check covers the whole design, every sheet and every board, and only runs when asked (`runErc` in the page, `pcbErc` in
the worker, answered by `pcbCheck` and a `pcbDrc` for each board). DRC fills every pour first, 0.5 to 0.8 s for a board of 100 × 100 mm. The page
hears of every change (`edited`), and nothing re-runs a check on it. The 3D findings (`contacts`) are made only for boards in an enclosure.

1. **Checks follow the changes** (owner, D50; PCB D13 changed). After a change and 0.8 s without another, the page asks the worker to check. A change
   on a sheet checks every board, since the board follows the schematic; one on a board's own tab checks that board and the design's own rules. The
   answer replaces the markers of what was checked and keeps the others. One check runs at a time; a change during it asks for one more afterwards.
   Opening a design checks it once. The Checks window has no button any more: it says "Checking…" while it does, and its counts stay.
2. **The assembly worker checks the other designs.** In an enclosure's drawing and on a project's page, the boards belong to designs that are not
   open there. The assembly worker already reads them with the editor's own readers (`closedDrawing` in `read-design.ts`); it runs `pcbCheck` and
   `pcbDrc` the same way, with the assembly when the window asks for it (`AssemblyAsk.checks`), once for each state of a design (`DesignIn3D.checks`).
   Nothing is stored: two tabs can't disagree about a result, and a design that changes is checked again. The page's own design gives its live markers
   instead. A sheet's findings belong to no board and stay in that design's Checks window.
3. **The physical findings** come with every assembly, also for boards that are plugged together without an enclosure (`contacts` for those units
   too). They move from the case to the unit (`AssembledUnit.problems`).
   - **Not "too close":** the owner doesn't need it (D50). Touching is an error, a connector behind its opening and a case without its shape are warnings.
   - **Accepting one is left out** (Claude's, 2026-12-20, taking back its own pick in D50). A collision is something to change. What is meant to be in
     something else, the plugs of boards that are plugged together, is left out of the check already. Accepting one would need stored data in the
     enclosure's drawing and in the design.
4. **The tree** is made by a pure function from the units and the markers (`assemblyTree`), so a spec can follow it without a page:
   - a root per assembly: the enclosure's name, or the design's for boards without one;
   - under it each board ("Design: Board" when the tree holds more than one design, as the enclosure's window says it), with its markers, errors first;
   - the enclosure, with what is wrong with the case itself (no closed shape, no room for the lid's screws, a post too low or in the way);
   - "Physical conflicts", only when there is one, with one line for each: both things named, and by how much.
   - Each line carries its count of errors and warnings, and a closed branch adds up what is under it.
5. **Where:** a tool window "Assembly" in a design and in an enclosure's drawing (`ASSEMBLY_PANE`), and a panel beside the project's 3D picture. A
   design shows the assemblies its boards stand in, and its own boards without an enclosure.
6. **Pressing a line:** a marker of the open design shows it, as the Checks window does, and a board goes to its tab. A board or a marker of another
   design opens that design on that board's tab (`?view=board-N`), where its own Assembly window lists the marker. A physical finding, the case's line
   and "Physical conflicts" open the 3D window, where the marks are red already (D24).

## 9. Out of scope

- A cable to each copy of a board that is there several times (D33).
- A cable between two designs, with a schematic each (D28). Boards of one design in several enclosures are in scope.
- Rigid-flex boards; signal quality through a connector. Simulation has its own plan ([mercator_simulation_PRD.md](mercator_simulation_PRD.md)).
- Sheet-metal cases, snap fits and sliding lids; writing a case as STEP.
- Ordering from inside Mercator.

## 10. Risks

- **A wrong pin order ruins real boards.** It is the most common mistake in the field (F20), and here Mercator would make it. S4 includes a real cable, and a kind that
  isn't proven isn't automatic.
- **Places that still mean "the" board.** 25 calls in 12 files read it (F10), and the page has its own. A forgotten one shows the first board's data on the second. The
  board becomes a required argument, so the compiler finds them.
- **Larger documents.** Three boards are three times the shapes in one document. Only the open implementation is loaded (D42), and S1 measures it.
- **The first pull request is the largest and changes the storage.** A fault there holds up everything else. That is why S1 and S11 come before it, with real numbers.
- **Two tabs are not two people.** They share a fast line, and nobody walks away while holding a board. Slow lines and forgotten locks may only show up with #849.
- **Symbols at the wrong place.** The fewest wires isn't the best cut: hence "keep together" (D44), and a proposal instead of a change.
- **A case that looks right and doesn't print.** S7 opens it in a slicer, and the first real one should be printed before M5 is called done.
- **Nested frames of reference in 3D:** a part on a board that stands upside down in a case. Each placement gets a test with a known point.
- **The split disappoints.** People divide by function, not by pins. That is why it proposes, and why sheets can be kept together.

## 11. Log

- **2026-12-20, M8 tried in the running app** (1440 × 900 and 390 px; English and Dutch). It passed:
  - the tree beside a project's 3D picture, in an enclosure's drawing and in a design. A design that isn't open had the same findings as on its own page:
    31 errors and 49 warnings on one board. Its sheets' findings stay in its own Checks window.
  - a board pressed in the project opens its design on that board's tab, and a marker pressed in a design shows it.
  - a case 3 mm high: "PCB layout goes 0.6 mm into the lid" and the connectors' lines appear in "Physical conflicts", each once. Pressing one opens the 3D
    window, and with the height back to its own the branch goes.
  - after the autorouter's result is kept, both windows say "Checking…" with the counts kept, then show 36 errors (the board 15) instead of 52 (31). Undo
    brings 52 back, with no button pressed.

  Found and fixed:
  - The designs that aren't open could not be checked, and with them the whole 3D picture failed ("view.layoutOwners is not iterable"). The check reads the
    placed parts as the worker's edit layer has them, and the stand-in for a closed drawing had only the board's readers. It now names the parts of every
    space, with their records, as the worker's scan of the cells' text does.
  - A check that fails no longer takes the picture with it: that design's boards are left without findings.
- **2026-12-20, M8.** Written on top of M7. The checks follow every change: a change on a board's tab checks that board, any other checks them all, and one runs at a time; the Checks window and the
  to-do line have no button left but "Show", for what was found. The Assembly window is a tree made by a pure function (`assemblyTree`, with a spec), in a design, in an enclosure's drawing, and beside
  the project's 3D picture. The other designs are checked by the assembly worker with the editor's own readers, once for each state of a design, and their markers go into the tree. The physical findings
  moved from the case to each unit, so boards that are plugged together without an enclosure get theirs too. Left out: "too close" (the owner, D50) and accepting a physical finding (§8.7, 3).
- **2026-12-20, M7 tried in the running app** (1440 × 900 and 390 px; English, Dutch and French). It passed: a panel of two boards, and of three with a board made twice, in each of the three ways apart, with a
  strip; turning and moving a board with the keyboard, also on a panel of a fixed size; a panel too small, which names what doesn't fit; the panel kept, and its files made as one board with the second
  copy's parts numbered `C1_2` in the parts list and the placement file alike; every kind of connection with its connector, what to order for it, and its length; a cable's drawing (pin 1 filled, the spare
  wires grey, what it is made of); a board made twice standing twice in its enclosure, each copy with its own height. Found and fixed:
  - A design with one board had no way to its board's form, so how many are made could not be set where it matters most: the Board window listed the boards only from two up. It lists one too now, without
    a delete button.
  - The list of connectors in the Connections window was built anew with every kind of connection (Angular's warning NG0956): it was tracked by the object instead of by its name.
- **2026-12-20, M7.** Written on top of M6. Two things were wrong at first. Bare holes for wires stood in the parts list as a part to buy; marking them "not placed" would have taken them out of the 3D view, and
  their cable with them, so the board that the files are made from says it instead (`FabPart.bare`). And the first drawing of a cable let long texts run off the page, which only a picture of it showed.
- **2026-12-20, M6.** Written on top of M5. One division counted a symbol of the user's as worth nothing, so it cut beside it just as gladly; hence the double price of §8.5 item 3. The first division of four equal parts
  put R3 and R4 on the first board: nobody expects that, so boards that are alike are numbered by their parts.
- **2026-12-20, M6 tried in the running app** (1440 × 900 and 390 px; English, Dutch and French). It passed: the form on nine designs, each answered within 0.3 s, also one of 80 parts; a design without parts, which
  says so; what matters most, a part put on the other board, several parts at once, a size that is too small, a board that takes only what is put on it, a third board and its removal; a signal kept on one board and let
  go; a proposal of two and of three boards accepted (80 parts in half a second, every part placed, the outlines closed, one connector per board at one place, a stacking header in the middle one); one undo that takes
  all of it back, also right after accepting, and redo; all of it after a reload. Found and fixed:
  - A signal that the user keeps on one board still crossed when a board connection symbol already stood in it (§8.5 item 2).
  - After accepting, the new boards stood tiny in a corner: the view was fitted before anything stood on them.
  - After a reload on a sheet, the page went back to the first implementation; after an undo of the proposal too. It now remembers the board it was about, and goes back to the one before when that one is gone (D42).
  - The message about the new connection named the implementation as "()", because the page hears of an implementation later than of its connectors. The message carries the name now.
  - "Accept" was disabled without a reason when a name was missing or used twice. The form says so.
- **2026-12-20, the switch "Enclosure" tried in the running app** (D23, §8.4 item 11; 1440 × 900 and 390 px; English, Dutch and French). It passed: the case round a board, there 1.7 s after the first press, with the
  layers' switches beside it, and the board alone again after; each board of a stack of five in the same case, where it lies in it; the same switch with everything round the board and in the enclosure's own
  window; the project's button. Found by the owner's question: the window had a switch with this name already, but only for the flat lines of an enclosure, from before it had a case.
- **2026-12-20, M5 tried in the running app** (1440 × 900 and 390 px; English, Dutch and French). It passed: four real projects in 3D, one with a stack of five boards; the case solid, see-through and hidden, the boards
  taken apart, a thing moved; the case's numbers, an opening's side and size, a board on its edge and upside down, undo and redo, and all of it after a reload; the files for a printer (no open edge in either); a
  bought case from a file, with its lid named, that says what it touches once it is moved; a board's own 3D window with everything round it. Found and fixed:
  - Boards without an outline looked like parts in the air: a see-through plate stands in for them, with a line that names them, and a board with nothing on it yet is named instead of shown (§8.4 item 9).
  - A case round a board that stands on its edge was 1.5 mm too thin: the leads of a connector were not counted when the connector comes out through a wall.
  - "Upside down" did nothing after a reload, without a word. The window knows the board's copy by its handle, and the worker only found shapes by a handle once they had been touched. Every command looks them up now
    (`readShapes` in `view.worker.ts`).
  - A change of a number or a choice also arrived as the browser's own `change` event, because the outputs had that name, and failed in the worker. They are called `caseChange` now.
  - A `.glb` from any of the 3D windows lay on its side in other programs, and here when it was read as a bought case: glTF files stand with y up. This was so for a board's file too, since the 3D view came
    (`docs/mercator_pcb_PRD.md`, P7).
  - When the worker's file could not be loaded, for instance because a release had taken it away under an open page, the window said "Putting it together…" for ever. It says so now, and to reload.
  - A case that was shown again was larger than the view, which had closed in on the boards. The view takes it in again, unless the user has turned it.
- **2026-12-20, M4.** Written on top of #916. Simpler than planned: no socket per project (§8.3 item 3). Found on the way: the Dutch and French texts called a PCB design two different names (F8), and a
  link from two boards to one drawing was stated as one.
- **2026-12-20, M4 tried in the running app** (1440 × 900 and 390 px; English, Dutch and French). It passed: a project with two boards and an enclosure made in one go; the enclosure opened in a second tab, after which
  the page in the first says "up to date" by itself; a third board made from the project's page; a board's card that opens the editor on that board, and back; adding, removing and renaming; a refused quota, which
  leaves nothing behind. Found and fixed:
  - The page of a new project showed one board instead of two, and its enclosure was linked to the first only: nobody told the server about the boards before an editor opened the design. It states them at once now.
  - "Name and description" showed "Loading…" for ever. The server finds a type in upper and lower case, the pages of ng-spark didn't. They do now (`findEntityType`).

- **2026-12-20, a record that others still refer to.** With boards that come and go, about 1 simulated run in 60 ended in "Record X is referred to, but missing". Two causes, both an undo beside another tab:
  - it put a footprint back on a board that the other tab had deleted since (seeds 401 and 446). `EditHistory.forgetOver` only looked at the records the other tab changed itself, and now also at what
    a step's records refer to;
  - it took away a footprint definition that the other tab had just placed (seed 281). This one was stored, so the drawing might not have opened again. The undo now keeps what another tab may know
    (`keepingEntries`, `EditSaves.mayBeKnown`).
  A spec for the second one found a third: a new connection could not be undone at all while the other tab had one of its boards (§8.2 item 7).
  As a net under both: when another tab's save and what waits here can't go together, the tab says "conflict" and takes in neither (`EditSaves.breaks`), instead of a drawing with a hole in it.
- **2026-12-20, the lease of a board that comes or goes.** A tab let go of a deleted board at once, the other tab took it, and the save that deletes the board was refused for good, because it names that part. A
  spec showed it; no probe had ever deleted a board. The first answer, in the page alone (keep the part until that is saved), moved the gap instead of closing it: CI's forty-changes test ended in a conflict,
  and with boards made and deleted 8 of 24 simulated runs never came to rest. Between "the tab decides" and "the server knows" there is always a moment for the other tab. The save itself now takes and ends
  the lease, on the server (§8.2 item 3). Found beside it: a part of a deleted board stayed in the lists of what is lent and what another tab has, so a tab could wait for a loan that never came back,
  or ask the server every second; and a tab that was asked for a part before it had the answer to its own lease call did not react, so the other one waited eight seconds.
- **2026-12-20, M3 tried in the running app, with two real tabs** (1440 × 900 and 390 px; English, Dutch and French). It passed: a board handed over with and without a question; both tabs drawing and saving at
  once; each renaming the other's board at the same moment; everything erased on the schematic and taken back, after which the other tab's board had its footprints and tracks where they were; a tab without a
  connection, which says "Not saved, trying again" and has both tabs' work once it is back; an ordinary drawing, which still goes from tab to tab as a whole. A tab in the background is slow at all of this (seconds
  instead of 0.15 s), because the browser slows its timers down. The E2E test is `MercatorPcbBoardsTests.Two_tabs_edit_one_design_at_once_each_its_own_board`.
- **2026-12-20, M3 tried with two tabs in one process** (S11's kit, as a probe: 80 random changes in each tab, about 200 runs with two tabs and 50 with three). In every run that ended, the tabs and the server
  had the same drawing. The last 88 runs, with every fix below in, all ended so. What it found, all fixed:
  - a tab that changed a shape another tab had made could not save any more: it didn't know which cell that shape is saved in;
  - a board went to the other tab just before this one had heard that its own worker was still bringing it in step, which then read as a conflict;
  - a part that was lent on by the tab that had borrowed it belonged to nobody in the end, and both tabs waited for it;
  - two tabs that work without a pause took from each other what they needed half of (§8.2 item 7);
  - a board that could not follow, or became due again while it waited for a part, stayed out of step until the next save; and one that had to follow with the same change as the time before did not
    follow at all, so a connector moved, put back and moved again stayed behind;
  - another tab that touched a record of one old step took away every undo step, the newest too. Only the touched step and the ones under it go now;
  - what runs beside a waiting command could start an edit, which then waited for itself;
  - two pages that closed at the same moment: one let go, and the other took what came free in its last milliseconds. Nobody could edit for two minutes after that. A page that closes takes nothing now;
  - a save with a footprint, something that goes, and then the footprint's text stopped the other tab ("Record 151 is referred to, but missing"), one time in forty runs: what goes is taken away first
    now, and the rest is loaded together. That fault was older than M3.
- **2026-12-19, tests for what none ran yet of M1 and M2** (a net that only a name joins, the names at a symbol, a whole board moved in its stack, FLIP on a connector, a supply with too few pins, an
  implementation taken away). One of them found a fault: a layout taken over brought its copper areas and not the vias that lead to them, so a board with a ground plane lost its ground vias. Fixed (D43), and
  tried in the running app.
- **2026-12-19, the rest of M1 and M2 tried in the running app** (the same design, at 1440 × 900 and at 390 px, in English, Dutch and French). It passed: the files, the KiCad project, the print and the parts list of one board and
  of all; a second outline that becomes a board; an enclosure with four boards; a cut-out tied to a connector, which follows it while the connectors of the other boards go along; a board's edge taken from another drawing. Found and fixed:
  - "Connect them", for a supply that stands apart, made a connector of ten pins for one net. It gets the size of the supplies it is for now; a connection that the user makes by hand still starts with ten.
  - `NEWIMPLEMENTATION` could not be typed: the keymap takes names of at most 16 characters, and left the longer one out without a word. It is `IMPLEMENTATION`, and a spec looks every name up.
  - A print of a board drew its tracks as hairlines, and PLOT opened on the sheets while a board was in view.
  - The parts list counted the connectors of every implementation together.
  - The Dutch texts said "bord" where the rest of Mercator says "print" and "printplaat".
- **2026-12-19, M2 tried in the running app** (four boards, two implementations, a stack and a ribbon; 1440 × 900). Found and fixed:
  - Marking the nets of a connection as supplies took the connection away (D13).
  - Messages and checks of two implementations looked the same; they name the implementation now (D17).
  - "Complete the symbol" from the right-click menu asked for the symbol again, and said nothing when there was nothing to complete (D44).
  - The unplaced tray offered to send a connector to another board; a connector belongs to its connection.
  - An empty choice in a `bs-select` showed nothing: `<option value="">` does (mintplayer-ng-bootstrap#515).
  - Standard parts had no other footprint to choose (D42).
  - The Board and Layers windows opened under everything else, and not in the panels' column: a place "under" a window that stands alone means under the whole row (mintplayer-ng-bootstrap#516, worked around in
    `editor/tool-windows.ts`).
  - The board's name was cut off in the Board window; its part counts are under it now.
  - A copied implementation had each board's sheet of paper twice, and the second was drawn around the board (`ownerEntities`).
  - When the board or sheet in view was deleted, the next one opened in a window of its own over the whole page (`withoutGoneSketches`).
  - Taking over a layout that was the same already took the tracks to the connectors off. The form proposed the first board, not the one with the same parts (D43).
- **2026-12-19** — The Connections window, the checks of the connections and the light on a net built (§8). Decided on the way: where a pin goes is said at the pointer and in the window, not drawn (D17); a new connector
  may take the place of the one that the same change takes away.
- **2026-12-19** — M2's core built: the model, the connectors, the plan and the placing (§8). Decided on the way: Mercator's own connectors (D14, S5 dropped), boards are plugged into each other by
  default (D9), the checks after a move and not during it (D37). Found: what follows a command read the design as it was before it when a plan had taken a board away; it now reads it as the command leaves it
  (`cad/src/pcb-design-after.ts`).

- **2026-12-19, M1 tried in the running app** (a design with three parts, two boards, two implementations; 1440 × 900). Found and fixed:
  - "Send to board" offered the whole circuit first, so one Enter emptied the board (D8).
  - A new board stayed behind when the send to it was refused; it is now asked first whether the send can be done.
  - Undo and redo of a send with a save in between asked the server for a cell that was gone.
  - The wires that a symbol cuts pointed to an end mark that was never stored.
  - A board's layout was still taken for a sheet by printing, the sheet commands and the links.
- **2026-12-19, building M1.** D48 and D49 came from building. The owner asked to check every pull request in the running app before it is queued (§7), and to keep this file current, because the session is summarised now and then.
- **2026-12-19, read again after the grill** (asked by the owner). What didn't agree, and is settled now:
  - The sync would have taken off the headers that Mercator makes, because they are not in the schematic (D9, checked in the code).
  - The take-over tool was said to work between two boards of one implementation, which never share a component (D43 against D42).
  - "A shared connector has one position" also seemed to hold for the two plugs of a cable (D37).
  - Swapped pins and the place of a shared header belong to the implementation, not to the schematic (D4, D40).
  - "Every board at once" holds for the open implementation only (§1, D42), and the project page can't count the changes of a closed one (D26).
  - A frozen board next to one whose header grows (D11); a block on several sheets (D3); a label that goes around a symbol (D44); a stack's header that stays larger (S14).
  - No milestone had the fix of F27.
- **2026-12-19, the grill** — The owner added the whole project in 3D (D36) and asked to be grilled on this file. The answers go into §4 and §5 as they come.
  - **Q1: A, one document, on a condition.** Several people must be able to work at the same time, each on their own board, "from the start". Their example: boards joined by a
    header (HDR2X5) "at the same position on each board"; one person who moves it "would potentially cause problems to the other person working on the other board".
  - **New: a stack of boards.** "PCB 3 needs pinned connections to PCB 1 which PCB 2 doesn't need. That means the way of stacking determines whether these pins need to pass
    through PCB 2 too."
  - **A shared connector that moves:** try it on every board, and a conflict where it can't (D37).
  - **Several layouts of one schematic: yes** (D38), and **no backward compatibility** (D39).
  - **Which parts a new layout gets:** the owner answered with a better model, implementations (D42), and allowed another data structure.
  - **Two implementations sharing a board: no.** Claude proposed the choice per board; the owner chose copies, with a tool that takes a layout over (D43).
    The owner, on Claude's details: "It's not a real copy of a layout, but updating the positions according to another layout - yes, your interpretation is correct."
  - **Connectors on the schematic:** a hybrid, the board connection symbol (D44). Claude added the exception for supplies: without it GND would make every schematic one block. The owner added that a symbol must split the circuit completely.
  - **Who places the symbols:** Mercator suggests, the user accepts (D44).
  - **A full header:** it grows by itself, also on a routed board, and the conflicts go to the board's check (D11). Claude proposed to wait on routed boards. **The same
    rule** holds for a header that moves and for another stack order ("Q8: A": D37, D41).
  - **Sharing (#849) comes after several boards,** as its own pull request: "B - but sharing may not be in the near future". Claude proposed to build only the
    storage before that; the owner chose all of D40 now: "we'll do everything now anyway".
  - **The case:** made by Mercator and, after that, a bought one from a STEP file (D47).
  - **Several boards on one panel:** yes, in the last milestone, also to saw apart by hand (D34).
  - **Delivery:** one pull request per milestone, with the first two together, and the connections moved forward for that (§7).
  - **Two notes of the owner:** a net lights up as a whole when pointed at (D45), and unrouted lines lead to the header (D46).
  - Three investigators looked into the first two: F26–F30, D40, D41, S11–S14. Claude checked their main claims in the code. One proposed that only the schematic ever writes the nets; a
    board does so too at times, which D40 answers with a request.
- **2026-12-19** — The owner's request (§1). Eight read-only investigators: the model and sync, splitting and connections, 3D and enclosure, projects, and four on other
  tools (multi-board twice, enclosures, cables and project views). Claude tried the live site, checked the central claims in the code, and counted the connector footprints
  in the shipped library.
  - **Corrected on the way:** one investigator feared that nets between boards would give false "unrouted" lines for ever. That holds only when the boards share one model
    space; with a board as its own layout, each sees its own pads (D6).
  - **Not followed:** storing the cables in the project (D28).
  - **Not verified:** the sources for D20's defaults are guides and other tools' settings, not standards. Ratings of connectors come from a few datasheets. How Altium handles the same
    board twice, and what PCBWay charges for mixed panels, was not found.
