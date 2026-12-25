# Mercator PCB: who makes a board, and what they can do — plated component holes, and vias under a part (#947) — PRD and plan

Follows `docs/mercator_pcb_quality_PRD.md` (QP below), which made the makers (§4.3 there); "MB" is `docs/mercator_multi_board_PRD.md`. Decisions here are C-D1 and on.

## 0. Resume here

- **State (2026-12-25):** built, M0 to M6. The spikes' answers are in §6.1, what was built otherwise than first decided is in §11.
- **NEXT:** nothing here; what CI finds in the pull request.
- **Branch:** `feat/947-mercator-pcb-capabilities`. This file goes in with the code, in one pull request.
- The raw reports, with a line or a page per claim, are in the git-ignored `tmp/pcb-capabilities/` (`1-plated-holes.md`, `2-via-under-part.md`,
  `3-makers-and-prior-art.md`). What counts from them is in this file; where the owner's answers differ from them, the answers count.

## 1. Goal

Issue #947, the owner, 2026-12-24, "Ask whether the user has the ability to create plated-through pads":

> If the user can create plated-through pads on his PCBs, a pad can have both a top-trace and bottom-trace.
> However, if that's not the case, the app should consider a trace that's opposite the solder-side of a pad (pad, not via) as not-connected or an error.
> In that case the user must introduce a via to which the traces are routed

The owner, 2026-12-25:

> Some capabilities already depend on the selected manufacturer. We can expand this to whether the manufacturer or user has the ability to create
> plated-through pads, or has to use vias instead. Sometimes, the user may or may not also be able to place a via under a component.

> Ditch the rules, each board gets a manufacturer, or inherits it from the project, or inherits it from the account

**Done when:**
1. The first design asks who makes the boards, and the user can be that maker themselves.
2. A board has a maker of its own, or its implementation's, or the account's, and says which. Another choice changes the check of every board that follows, and back again
   clears what it brought.
3. With a maker that plates, a through-hole pad made in the app joins both sides, in the check and in the files for the fab.
4. With one that does not, ROUTE offers the via that is needed, and one click repairs a track that is on the wrong side already.
5. With a maker that cannot have vias under parts, VIA, ROUTE and the autorouter make none there, and the check finds those that got there otherwise.

## 2. Findings

Everything here was **read** in the code at `80b66d25f`; nothing was run. Paths: V = `apps/Mercator/Mercator/ClientApp/src/app/viewer/`, W = V + `worker/`,
S = `libs/mercator/snap/src/`, P = `libs/mercator/pcb/`.

### 2.1 The issue's first two sentences are built

#913 (2026-12-19) did it. `PcbMaker.PlatesHoles` says what the maker can do, the board keeps a copy (`PcbRules.platesHoles`), and `padCopper`
(W `pcb-board-items.ts:338`) gives a component's pad copper on every layer only when its footprint says "plated" **and** the maker can; else on the soldering
side alone. The unrouted lines, the autorouter, the check, the files and 3D follow the pad's layers. A track that ends on the other side is the error
`padBodySide` (P `pg/drc.pg:866-894`), and ROUTE refuses to end there. The check runs by itself, 800 ms after an edit (V `drawing-viewer.component.ts:3349`).

| Maker | Plates component holes |
|---|---|
| JLCPCB, PCBWay, Eurocircuits, Aisler (2 and 4 layers) | yes |
| Hand-made, rivets; hand-made, wires | no |
| None chosen, or "I don't know yet" | counts as no |

### 2.2 What is missing or wrong there

| # | Finding |
|---|---|
| F1 | **Pads made in the app are not plated, at a fab either.** The wizard, the pin headers and connectors (`holePad`, P `pg/wizard.pg:248`) and the pad dialog (V `pcb/pcb-pad-dialog.component.ts:67`) leave `plated` off. A board for JLCPCB with such a header has copper on one side of it, and its holes go to the drill file for holes **without** plating. FAB does warn, with a count. This follows Q1's answer in QP §5, which came before the rule that the maker decides too (Q-D21b). |
| F2 | **A QFN's thermal vias are not plated.** The wizard's own comment calls them "plated holes" (`wizard.pg:575`), but they are made with the same `holePad` (`:608`). The pad they should cool is on the part's side; their copper is only on the other. So they join nothing, with any maker. A fault, whatever Q1's answer is. |
| F3 | **No help with the via,** the issue's last sentence. The repairs of `padBodySide` are "Other side", and "Plate the holes" when the maker plates (V `pcb/pcb-checks-state.ts:31`). ROUTE's V key makes a via, but the refusal does not say so. |
| F4 | **The refusal gives wrong advice.** "Change layer, or plate the hole in the footprint" is said also when the maker cannot plate, where plating the footprint changes nothing. It names neither the part nor the side, as Q-D16 asked. |
| F5 | **The question is easy to miss.** "How do you make your boards?" is a card in the Board window. It is hidden for somebody who is not signed in (V `pcb/pcb-maker-card.component.html:2`), and an account that answered once is not asked again: its maker is put on the next board with a line in the log. |
| F6 | **One's own abilities cannot be set by themselves.** For one board RULES has a "plates holes" checkbox. For all of one's boards it takes a maker of one's own. |
| F7 | **A maker chosen for one board changes the net classes of the whole design.** `applyMaker` (W `pcb-board-edits.ts:346`) raises `design.netClasses` to what the maker can make, and nothing lowers them again. The check holds a net to the larger of its class's clearance and the maker's minimum. So one hand-made board (0.4 mm) makes the boards for JLCPCB fail too, and choosing the first maker again does not clear the errors. |

A visitor without an account may change shapes (`securityPosture.txt`), so F5 is about them too. Not known: why the owner filed the issue after #913. F1, F3 and F5 are
each enough to meet it.

### 2.3 A via under a part: nothing exists

- No maker, rule or check speaks of it. `viaInPad`, a warning, is about solder that runs into a via, and lets three or more pass.
- **What is known of a part's extent.** Its courtyard, with its side, is on the board that the check reads (`Board.courtyards`). The body's size and height are
  only for 3D, and often guesses: 5 mm for a part with leads, 1 mm for others (W `pcb-board-3d.ts`). How far a body stands off the board is a constant for
  drawing, not a fact.
- **Areas that stop vias and let tracks through exist already,** for keep-outs: `barredAt` (S `pcb-barriers.ts:109`), which VIA and ROUTE ask, and the
  autorouter's `AutoKeepout.noVias`. The router pushes no vias, only tracks.
- **But a courtyard cannot simply become a keep-out:** the board's list of those also feeds the pours and the KiCad export.
- **The autorouter's `viaOk` ignores a keep-out's layers** (P `pg/autoroute.pg:3286`), so an area on one side would also stop a blind via of the other.
- **The way out of a pad gets longer.** Every pad lies in its own part's courtyard, so its via has to be outside. With wide vias that may leave connections open.
- `RouteBoard`, what the tools work with, has no courtyards yet.
- No repair moves copper today.

### 2.4 What makers can do, and what others do

Pages read 2026-12-25; the addresses are in report 3.

- **Fabs:** no page that could be read forbids a via under a part. JLCPCB warns of shorts between vias without solder mask and metal parts. For a fab the answer is yes.
- **By hand:** a rivet has a collar on both sides, a wire a drop of solder on both sides. **Reasoned, not from a source, and wrong for the owner's rivets, which end up fully flat (§5, G5):** neither fits under a chip, a SOIC or a
  QFN; under a DIP or a raised resistor it can. Galvanic plating and conductive paste are flat. No source gives a height.
- **A component's lead may go through a rivet,** says Bungard's own manual, once both collars are soldered. The owner's rule that a hole is either a via or a
  component's (Q-D12) is a way of working, not a limit of rivets. So the two facts are independent, and each needs its own switch.
- **Other programs:** KiCad, Altium and EAGLE say it with an area and a yes or no, never with a height. KiCad's rules can forbid vias in a courtyard. None was found
  that knows "plates component holes" as a maker's ability apart from vias.

## 3. The shape of it

1. **A board's limits are its maker's, and nothing else.** No numbers on the board that somebody typed.
2. **Three places to choose the maker:** the account, the implementation, the board. The nearest one that has an answer counts.
3. **The user is a maker too.** Their abilities are theirs to change; those of a shared maker are an administrator's.
4. **What a user wants and what a maker can do stay apart.** A footprint wants a plated hole, a net class wants a clearance; the maker's limit is applied over it for each board,
   and never written into it.
5. **Where something is not possible, the app offers the way round:** the via.

## 4. Decisions

"Owner" marks the owner's answers of 2026-12-25 (§5); what follows from them, and the rest, is Claude's.

### 4.1 Whose board it is

- **C-D1 (owner). Account, then implementation, then board.** The implementation, not the project page: a design can be in several projects (PCB D21), whose makers could contradict each
  other, and an implementation "is what is ordered and built" (MB D42). With one implementation the page calls it the design's.
- **C-D2 (owner). A board follows** what is above it, unless it has a maker of its own. Another choice above changes all that follow, in one undo step per design, and the check runs. No track
  or via moves.
- **C-D3 (owner). It follows until its files for the fab are made.** FAB then pins the maker, with its numbers of that moment, on the board. The card says since when, and "Follow again" undoes it.
  A message after a switch names the pinned boards that did not follow. This changes QP Q9, by which a board took the account's over when it was made.
- **C-D4. The board still stores the numbers it is checked with** (`PcbRules`), as the workers and somebody who only reads the design have no account to ask. For a board that follows they are a
  copy that the editor brings up to date when the design opens and at each choice.
  - New: `PcbBoard.makerFrom` (`board`: its own; `above`: it follows; empty: a board from before, C-D5), `PcbBoard.pinned` (the day), `PcbImplementation.maker` with
    `makerName` (empty: it follows the account). The board's maker itself stays in its `PcbRules`, so there is one place for it.
  - All boards of the design are brought up to date together, also those of an implementation that is not open: the design's header has them all (SP1).
  - Only an editing tab brings them up to date, once per board and maker in a session: what the user takes back with undo is not pressed on them again.
- **C-D5. Boards from before** have a maker's id or none: an id becomes the board's own choice, none means that it follows. Read that way; no migration.
- **C-D6. A panel is ordered as one:** boards on one panel with different makers are a warning, `panelMakers`, and its files pin all of them.

### 4.2 The makers

- **C-D7 (owner). "Myself" is in the list of everybody who is signed in.** The first time it is chosen, it asks how vias are made (rivets, wires, not at all), whether a component's hole can be
  plated, and whether a via can be under a part. It is a `PcbMaker` of the user's own, started from the hand-made maker that fits, and the card changes it afterwards. "Not at all" gives one layer of copper.
  - Several makers of one's own, as today, stay possible: a copy of JLCPCB for its finer work at a surcharge, for instance.
- **C-D8 (owner). A shared maker's abilities are shown, and locked.** Only administrators change them; a user reports what is wrong, as now (Q-D21h). The server holds that already.
- **C-D9 (owner). The board's own rules go.** The minimums, the plating checkbox and the via holes leave the RULES window. What is the design's stays: the sizes to draw with, the net classes, each
  net's class. The window is called "Net classes"; `RULES` stays as a second name of the command.
- **C-D10. A new ability, `PcbMaker.ViasUnderParts`,** on by default. The fabs and "Hand-made, rivets" have it on: the owner's press (Bungard Favorit) gives "a via that's fully flat". "Hand-made, wires" has
  it off, for the solder on both sides. The seeder brings the shared makers up to date; a maker or a board without the field has it on.
- **C-D11. An import** follows like any board. The sizes and net classes of its file are kept as wishes; the minimums in it are not, as they were somebody else's maker.

### 4.3 Wishes and limits

- **C-D12 (owner). A net class keeps what the user typed, and each board applies the stricter of the two** (F7): clearance and track width the larger, a via the nearest that can be made. One function does
  it, `netSizes` (S `pcb-rules.ts`), for ROUTE, the autorouter, the pours and the check. The window shows under a size what counts instead, for each maker of the design's boards: "0.4 for Hand-made, wires". `applyMaker` raises no class any
  more; this replaces that part of QP Q-D1.
- **C-D13 (owner). A pad made in the app starts as plated** (F1): the wizard, the connectors, the pad dialog. The maker has the last word, so nothing changes on a hand-made board. A footprint can still say
  "not plated" for one hole. This changes QP Q1.
- **C-D14. A QFN's thermal vias are plated** (F2). With a maker that does not plate, the check says once per part that they join nothing (`thermalHoles`, a warning).
- **C-D15. Footprints that exist** keep what they say. On a board whose maker plates, the card says how many holes are not plated, with one button that plates them all, in one undo step. Mounting holes are left alone.

### 4.4 The way round

- **C-D16 (owner). ROUTE offers the via.** Pointing at a pad that is soldered on the other side shows the track with a via before the pad and the last bit on the soldering side; the click on the pad takes it. V still
  puts one elsewhere. What it offers depends on the board:

  | The board | ROUTE |
  |---|---|
  | The hole is plated | Joins it, no via |
  | Not plated | Offers a via, of a size that the maker has |
  | The same, and no vias under parts | The same, with the via outside every part |
  | One layer of copper | Refuses: there is no other side |

- **C-D17. The refusal says what helps** (F4), where there is no place for a via. It has three texts: change layer with a via before the pad; the same or plate the hole, only when the maker can; and on one copper layer, put the part on the other side. It speaks of "that pad", the one
  that was pointed at, and does not name the part.
- **C-D18. "Join it with a via"** is a repair of `padBodySide` (F3), the first one when the hole cannot be plated. It is C-D16's work on a track that is there. The button always stands at the error; it changes the board only when that leaves fewer errors and no new kind, and says so when there is no room.

### 4.5 A via under a part

- **C-D19 (owner). Where it is not possible, it counts for every part,** with leads or without.
- **C-D20. "Under a part" is its courtyard, on the side of its body;** without one, the box round its pads. The via's whole copper counts. A via through the whole board is held to the parts on
  both sides, a blind one to those on the side it reaches, a buried one to none. The margin of the courtyard is room for the solder.
- **C-D21. One function gives the areas,** `viaBarredAreas(board)`, for `barredAt` (VIA and ROUTE), the autorouter and the drawing. They are never among the board's keep-outs, which also feed the pours and the
  KiCad export. The autorouter's vias always go through the whole board, so its `viaOk` needs no layers. VIA and ROUTE show the outlines of the areas while they are at work.
- **C-D22. The check has an error, `viaUnderPart`,** with the via and the part: for a part moved onto a via or turned over, an import, or another maker. `viaInPad` is silent for the same via. Moving and placing
  a part never refuses.
- **C-D23. No repair for it at first:** the text names RIPUP and AUTOROUTE for that net. It gets "Move the via out" in this pull request if SP2 finds that C-D16's work does it as well.
- **C-D24. A footprint's thermal holes are not vias,** and fall under C-D14.

### 4.6 Asking

- **C-D25 (owner). The first design that is made or imported asks "Who makes your boards?",** with Myself, the shared makers, one's own, and "I don't know yet". The answer is the account's, so it is asked once.
  It is a window of its own over the first design that opens in the editor, so a design that is made and one that is imported ask in the same way. Closing it asks again at the next visit; "I don't know yet"
  does not. The card in the Board window stays, to see and change it.
- **C-D26. "I don't know yet" counts as not plated,** as now, and each error that comes from it (`padBodySide`, `thermalHoles`) has a button "Choose a manufacturer".
- **C-D27. A visitor without an account** has the card too, with the shared makers, for this design only: the implementation and its boards. There is no account's maker and no "Myself", which need a place to be kept.
- **C-D28. The card says where the maker comes from,** in a line under the choice: chosen for this implementation, your choice for all your boards, or the day its files for the fab were made. A board's own choice shows in its own list.

## 5. The grill (owner, 2026-12-25)

| # | Question | Answer |
|---|---|---|
| G1 | What does "plated" on a footprint's pad mean? | The owner: "It really depends on what the manufacturer can do", with a default manufacturer, one per project and one per board. Read as: pads made in the app start as plated, the maker has the last word |
| G2 | Where does the level between the account and the board live: the project page, the design, or the implementation? | **The implementation** (owner). A design can be in several projects (PCB D21), so a project's maker could contradict another's; an implementation "is what is ordered and built" (MB D42) |
| G3 | What happens to the boards that exist when the implementation's maker changes? | **They follow** (owner), unless a board has a maker of its own; one undo step, and the message names the boards. The account's is still only taken over once (QP Q9). Owner: "switching manufacturers may change trace-clearance, so validation errors may be triggered" |
| G4 | How do net classes and makers work together? (F7) | **A class keeps the user's wish, and each board applies the stricter of the two** (owner). Nothing is overwritten, so choosing the first maker again clears the errors. The net class form shows where another number counts. Replaces the raising of QP Q-D1 |
| G5 | Where vias under parts are not possible, does that count for every part? | **Every part** (owner: leaned to surface parts only, fine with Claude's answer). No "stands clear" on a footprint. **And the owner's Favorit press gives "a via that's fully flat"**: so "Hand-made, rivets" **allows** vias under parts; only "Hand-made, wires" forbids them. The press's page (bungard.nl, read 2026-12-25) says nothing about flatness, so this rests on the owner's own experience. |
| G6 | What does ROUTE do at a pad that is soldered on the other side? | Offered: a preview with the via in it, a second click takes it, else a refusal that says why. The owner: "it all depends on what a user can and cannot do". Read as yes, by the board's abilities: a plated hole is simply joined; else a via of a size the maker has, outside parts where it may not be under them; on one copper layer only the refusal. If SP3 finds the places poor, it becomes a refusal that names V |
| G7 | How does the user tell what they can do? | **The user is a manufacturer too** (owner): "he can change his own options/capabilities, but he cannot change capabilities for existing manufacturers. Only admins can". So the list has "Myself", whose abilities can be changed in the card; a shared maker's are shown and locked. The same answer confirmed G6 |
| G8 | What may still be changed in RULES on a board with a shared maker? | **The board's own rules go** (owner): "Ditch the rules, each board gets a manufacturer, or inherits it from the project, or inherits it from the account" (project = implementation, G2). So the minimums, the plating checkbox and the via holes leave the RULES window. What is the design's own stays there: the sizes to draw with, the net classes, and each net's class. An import: C-D11 |
| G9 | How long does a board keep inheriting? | **Until its files for the fab are made** (owner). Until then it follows the levels above it and the maker's new numbers; then it pins the maker with the numbers of that moment, and a button makes it follow again. A message after a switch names the pinned boards that did not follow. Changes QP Q9 (taken over when the board is made) |
| G10 | When does the app ask, and what counts until then? | **When the first design is made or imported** (owner). "I don't know yet" counts as not plated, and the errors that come from it have a button to choose a maker |

## 6. Spikes

None changes tracked code. No test suite and no bench runs on the owner's machine; a probe is a small script on a few cases.

| # | Question | Done when | Decides |
|---|---|---|---|
| SP1 | How does a board follow? Where is the maker worked out, and what happens with undo, with two tabs on one design, with an implementation that is not open, and for somebody who only reads? | The path is written down here for each of the four, and a probe switches an implementation of three boards, one with its own maker and one pinned, in one undo step | C-D2 to C-D4 |
| SP2 | Can a via be put before a pad, with its tracks, by what `MovePlan` (S `pcb-move.ts`) and the router have? | A probe on ten cases: free, crowded, a header at 2.54 mm with vias of 3 mm, two tracks on one pad, wires with the via outside the courtyard. What it finds, what it refuses, and whether it is quick enough for a preview | C-D16, C-D18, C-D23. If the places are poor, ROUTE only refuses and names V |
| SP3 | How many footprints have no closed courtyard, or an odd one: the wizard, the shipped parts, imports from KiCad, EAGLE, EasyEDA and LibrePCB? | A count per source, and what the box round the pads misses for the worst five | C-D20's fallback, and whether arcs and circles must count |
| SP4 | What do C-D12 and C-D13 change in designs that exist? | The guide's boards: errors and drill files before and after | C-D15, and whether the guide's pictures change |

### 6.1 Answers (2026-12-25)

- **SP1, read in the code; the specs of §8.2 hold it.** The design's header has the rules of every board, whichever implementation is open. So one change of the worker (`{op: 'maker'}`) sets the choice and all
  the boards that follow, in one undo step, and nothing is left for "when it opens". The page works out who follows what (`makerFor`, S `pcb-maker-levels.ts`), as only it knows the account. Two tabs: only the one
  that edits does it. Somebody who reads sees the copy on the board. Undo: C-D4.
- **SP2, a probe with the function itself (`viaBeforePad`, S `pcb-via-join.ts`), each pin joined in turn from one side:**

  | Case | Pads joined |
  |---|---|
  | A header 1x8, a terminal with 3 poles, a resistor; rivets of 3 mm and 1.6 mm, wires of 2 mm, and a fab's fine vias | all |
  | A header with two rows, a DIP-8 | 4 to 8 of 8 to 10; the others are in the back row, behind the tracks of the front one |

  The via is at most 4.3 mm from the pad with vias of 3 mm, and 1.4 to 2.3 mm mostly. The slowest search took 85 ms, and it is done once per pad and start. No via came to a barred place. So ROUTE offers it, and the
  repair has it. `MovePlan` was not needed. "Move the via out" (C-D23) is not the same work, and is not built.
- **SP3, read; no count.** The wizard always makes a closed courtyard. KiCad's may be loose lines or a circle, which the board's reader skipped; they are joined now, and the box round the pads takes the place of one
  that cannot be. There is no shipped pack of parts in the repository to count, so how often that happens is not known.
- **SP4, read.** Only pads and footprints that are made from now on change; one that exists keeps what it says. The check already took the larger of class and maker. The guide's boards were not checked before and after.

Dropped: measuring how far a rivet stands off (the owner's are flat), and the autorouter's bench with areas under parts. The rivet boards are not touched by that rule any more; a test on
one hand-made board with wires (§8.4) takes its place.

## 7. Milestones (one pull request)

| # | What | Proof |
|---|---|---|
| **M0** | SP1 to SP4, their answers in §6.1 | This file |
| **M1** | Wishes and limits: C-D12 to C-D15 (F1, F2, F7) | §8.1; by hand: a header and a QFN on a board for JLCPCB, to the drill files |
| **M2** | Whose board it is: C-D1 to C-D6, C-D9, C-D11 | §8.2; by hand: a hand-made prototype and a JLCPCB product in one design, switched and back |
| **M3** | The makers and asking: C-D7, C-D8, C-D10, C-D25 to C-D28 | §8.3; by hand: a new account's first design, and a visitor's |
| **M4** | Vias under parts: C-D19 to C-D24 | §8.4; by hand: a board with wires through VIA, ROUTE and AUTOROUTE, and a part moved onto a via |
| **M5** | The way round: C-D16 to C-D18 | §8.5; by hand: the issue's own case, while drawing and from the error |
| **M6** | The guide (`docs/guide-mercator-pcb.md`), QP's changed decisions marked there, texts in three languages, the browser check, the pull request | Its checks |

**What the new ability touches** (C-D10), after `PlatesHoles`:
- **Server:** `PcbMaker.cs`, `PcbMakerStarters.cs`, `PcbMakerService.cs` (`CopyOf`), the export of personal data in `MercatorAccountHooks.cs`; the model JSON and its hashes by
  `--spark-synchronize-model`, never by hand; `translations.json`.
- **The board's copy:** `PcbRules` in `libs/mercator/cad/Mercator.Cad/pg/pcb/pcb.pg` with the golden `records-schema.golden.txt`; `DrcRules` in `drc.pg`; W `pcb-board-view.ts`.
- **The rules and the page:** S `pcb-rules.ts` (the type, applying, "differs"), V `pcb/pcb-makers.service.ts`, `pcb-maker-card`.

## 8. Tests

Written with the code, run by CI. **F** = fails on today's code.

### 8.1 Wishes and limits (M1)

| File | What it asserts | |
|---|---|---|
| S `pcb-rules.test.ts` | `netSizes` gives the stricter of class and maker, for each size; the class itself is untouched | F |
| W `pcb-plating.spec.ts` | One board hand-made, one at JLCPCB, one class: each is held to its own number; another maker and back clears the errors | F |
| P `wizard.test.ts`, `connectors.test.ts` | Pads with a hole are plated, a QFN's thermal ones too | F |
| W `pcb-plating.spec.ts` | A wizard header: both sides with a maker that plates, the soldering side with one that does not; "Plate them all" is one undo step and leaves mounting holes alone | F |
| P `fab.test.ts`, `drc-holes.test.ts` | Such a header is in the drill file for plated holes; `thermalHoles` once per part without plating | F |

### 8.2 Whose board it is (M2)

| File | What it asserts | |
|---|---|---|
| V `pcb/pcb-maker-page.spec.ts` | Board, implementation, account, none: the nearest answer counts; the card says which | F |
| W `pcb-boards.spec.ts` | Another maker on the implementation: followers change, one with its own does not, a pinned one does not and is named; one undo step; no copper moves | F |
| the same | An implementation that was not open is up to date after it opens; a reader changes nothing | F |
| W `pcb-fab-files.spec.ts` | Making the files pins the maker and its numbers; "Follow again" takes the present ones; a panel pins all its boards; `panelMakers` | F |
| CAD `pcb.test.ts` | A board from before: an id is its own choice, none means that it follows | F |
| P `design-drawing.test.ts` | An import keeps its sizes and classes, and no minimums | F |

### 8.3 The makers and asking (M3)

| File | What it asserts | |
|---|---|---|
| Mercator.Tests `PcbMakerTests.cs` | Only "wires" forbids vias under parts; a maker stored without the field allows them; a copy keeps it; "Myself" is made once per user; a user cannot change a shared one | F |
| V `pcb/pcb-maker-page.spec.ts` | A shared maker's abilities are locked, one's own are not; a visitor sees the shared ones and no "Myself" | F |
| E2E `MercatorPcbMakerTests.cs` | A new account's first design asks once; "I don't know yet", then "Choose a manufacturer" at an error, clears it | F |

### 8.4 Vias under parts (M4)

| File | What it asserts | |
|---|---|---|
| S `pcb-barriers.test.ts` | Refused under a part, for the via's edge too; allowed beside it, and for tracks; no courtyard: the box round the pads; through, blind and buried vias against both sides | F |
| P `autoroute.test.ts` | A board with wires: no via under a part, and routed whole; an area on one side leaves the other side's blind via | F |
| P `drc.test.ts` | `viaUnderPart` on either side; no `viaInPad` beside it; nothing when it is allowed | F |
| W `pcb-kicad`, `pcb-pour` specs | The areas are not in the KiCad export, nor in the pours | |

### 8.5 The way round (M5)

| File | What it asserts | |
|---|---|---|
| S `pcb-route.test.ts` | Each row of C-D16's table; the refusal's text for each kind of maker | F |
| W `pcb-plating.spec.ts` | "Join it with a via": no error left, one undo step; not offered without a place | F |
| E2E `MercatorPcbMakerTests.cs` | The issue's case: hand-made, a header on the top, a track on the top: the via is offered and taken, and the check is clean; the same at a fab needs none | F |

## 9. Out of scope

- Other abilities that differ between makers and that `PcbMaker` does not know: solder mask, silkscreen on one or both sides, covered vias (Aisler has none), filled vias in
  pads, slots, castellated holes, blind and buried vias. Each can follow the way of C-D10 later; an issue on the owner's word.
- How high a part stands, and "stands clear of the board" on a footprint.
- A maker on the project page (C-D1), and one board in two projects by itself.

## 10. Risks

- **More people without an answer get errors about plating** (C-D26). The button at the error has to catch that.
- **Files made only to look at them pin the board** (C-D3). The message after a switch names it.
- **The via that ROUTE offers may be far from the pad** (C-D16): 3 mm wide, between pads of 2.54 mm. SP2 decides.
- **C-D13 changes what a fab makes:** holes that were not plated now are. That is what other programs give, and FAB shows it.
- **A maker whose numbers change** changes every board that follows it, at the next opening. The check says so, and the card names the day of the numbers.
- **Courtyards of imported parts** may be missing or odd (SP3): a false refusal is worse than a missed one, so in doubt the area is the smaller.

## 11. Log

- **2026-12-25:** three investigations (plated holes, vias under parts, makers and other programs), and this file. Found: most of the issue was built in #913; F2, a
  fault that nobody had reported. Checked again by hand in the code: `padCopper`, `holePad` and the thermal vias, `barredAt`, `viaOk`, the repairs, the starters, the card.
- **2026-12-25, the grill:** ten questions (§5). It turned the free numbers per board into one choice of maker on three levels, made the user a maker, and found F7. The owner's press makes flat vias, so
  the rule about vias under parts is for boards with wires only.
- **2026-12-25, built.** Changed while building: the fields of C-D4, the note in C-D12's window, how C-D16's via is taken, the texts of C-D17, when C-D18 is offered, the autorouter in C-D21, where C-D25 asks, and C-D28's line; each is written there. Checked by hand in the browser with a new
  account: the question at an imported design, answered with "Myself" and wires; a track on the top to a header's pin, which ended with a via; the headers turned over, and "Add a via" at both errors; another maker and
  undo; the window "Net classes".
- **Not written of §8:** the specs that a board with wires is autorouted whole, that the barred areas are not in the KiCad export nor the pours, and that no maker question comes back by "Choose a manufacturer" in
  the E2E test. The areas are a list of their own that neither reads, and the button has a unit test.
