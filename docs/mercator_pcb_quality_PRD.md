# Mercator: boards that can be made — bottom parts, vias, plated holes and the autorouter — PRD and plan

**Status (2026-12-20):** investigated, grilled and built: Q1 to Q4 of §7. Every question of §5 is answered. The decisions in §4 marked "owner" are the owner's;
the others are Claude's, open to the owner's override.

This file is both the PRD and the plan. It comes before M3 of `docs/mercator_multi_board_PRD.md` ("MB" below), by the owner's word of 2026-12-19.
It builds on `docs/mercator_pcb_PRD.md` ("PCB"), `docs/mercator_pcb_followups_PRD.md` ("FU") and `docs/mercator_command_ui_PRD.md` ("UI").

## 0. Resume here

- **Built:** Q1, Q2, Q3 and the files per fab (§4.7) are in #913. Q4, the autorouter (§4.5, §4.6), is the second pull request, from the branch
  `feat/mercator-autorouter`; what it became is in §4.6, its numbers are in §6.1 (SP7).
- **NEXT:** M3 of MB.
- **The fabs' sites:** the owner signed in at JLCPCB, PCBWay and Aisler for the checks of SP4 and SP9. Eurocircuits answered 503 that day: which way it turns
  the parts on the bottom is the one thing left to find out there (§6.3). Only
  boards without a name are uploaded, and nothing is ever ordered, submitted for a quote by people, or put in a cart.
- **Autodesk Fusion** (the successor of EAGLE) is on the owner's computer, as a trial that ends in the middle of January 2027. The owner lets Claude use the Windows
  control to focus, maximise and work in Fusion, and for nothing else. Use: the same boards through Fusion's autorouter, to compare Q4's numbers with; and files
  that a Fusion of today writes, for the import from EAGLE.
- Every conclusion is in this file (owner, 2026-12-19: "We must keep track of the conclusions we've drawn from the research"). The raw reports with a line or a
  page per claim, the probes and the screenshots are in the git-ignored `tmp/pcb-quality/` (`1-mirroring.md`, `2-vias.md`, `3-autorouter.md`,
  `4-through-hole.md`, `5-prior-art.md`, `probe.ts`, `sp4/`).

## 1. Goal

The owner, 2026-12-19:

> - are the components on the bottom side of the PCB mirrored?
> - Can we do some investigation to see whether the via's work and behave as expected?
> - Can we now spend some time (like 18 hours non-stop) improving the auto-router, if necessary?
> - Also make sure that, when a through-hole component is placed on one side of the board, either
>     - the trace connecting to the pad is on the other side of the board OR
>     - the pad is plated
>
> The app should help users prevent this sort of mistakes

**Done when:**
1. A part on the bottom is right in every output, and tests hold it there.
2. A via that the app makes passes the app's own check under every fab preset, and is refused where it cannot be.
3. No track can end at a through-hole pad where nobody can solder it, without the app saying so; the routers avoid it.
4. The check reports no error that is not there, and misses no copper outside the board or over a hole.
5. The autorouter meets the numbers of §4.5 on the fixed set of boards.

## 2. Findings

"Seen" = tried in the running app on 2026-12-19 (the local test design "demo-30 (2)", 1440 × 900). "Read" = proved by reading the code. Paths: W =
`apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/`, S = `libs/mercator/snap/src/`, P = `libs/mercator/pcb/`.

### 2.1 Parts on the bottom: mirrored, and right on the board

A footprint on the bottom is its block with `xScale = -1`, its turn negated, `pcb.part.bottom` set: mirrored about its own upright axis, as KiCad does.
- Seen: U1 (SOIC-16) flipped. Its pads go to the bottom copper, pad 8 goes from the lower left to the lower right, its name reads mirrored, the bottom
  pour keeps off its pads and joins the pad of its own net, and in 3D the body hangs under the board, its name not mirrored when seen from below.
- Read: pad 1 worked out by hand for top and bottom, at 0° and 90°, and through FLIP. Right in each.

What is wrong or missing:

| # | Finding | How sure |
|---|---|---|
| B1 | The pick-and-place file gives a bottom part's turn without any correction (P `src/fab.ts` `fabCplRotation`), and no test has a bottom part. JLCPCB's own page says nothing of it, and its rule has reportedly changed at least three times (a maintainer of KiBot). | Read; which turn is right is open (SP4) |
| B2 | Two ways of placing leave the name and value of a bottom part unmirrored, so they cannot be read on the made board: a part placed on the board first (W `pcb-modify.ts` `placeFirst`), and a layout taken over onto another footprint (W `pcb-boards-modify.ts` `takeLayoutCommand`). Neither calls `settleTexts`. | Read |
| B3 | "Place all" puts every part on the top; there is no other choice (S `pcb-arrange.ts:130`). | Read |
| B4 | The board cannot be looked at from below in 2D. In 3D, "Bottom" turns the board over its long edge, so the names read upside down. | Seen |
| B5 | No test holds the geometry of FLIP: not on an asymmetric part, not at 90°, not for its pads' layers. | Read |

### 2.2 Vias: the ordinary way works, the edges do not

Making a via with ROUTE, VIA and the autorouter, its net, its span, the pours, the check's own rules for vias, the Gerber and the drill files per span
all work as designed and mostly have tests. What does not:

| # | Finding | How sure |
|---|---|---|
| V1 | **A via at the default size fails the check under three of the four fab presets.** The default is 0.6 mm with a 0.3 mm hole, a ring of 0.15 mm. JLCPCB's preset asks 0.18, Aisler's 0.2; Eurocircuits' asks a hole of 0.45. A preset changes the minimums and leaves the net classes as they are. | Seen (JLCPCB: "An annular ring of 0.15 mm; the smallest is 0.18 mm") |
| V2 | **The check reports clearance errors around a pour that keeps its clearance**: "0.2 mm apart; the rule asks 0.2 mm", 24 times on a board of 30 parts. With JLCPCB's preset on; none with the board's own rules. Nothing else about the board differed. | Seen; **corrected by SP1:** it has nothing to do with the preset or the minimum width, every set of rules gives them |
| V3 | **A via, or any copper, outside the board is accepted, and the check does not see it** unless it is near the edge: it measures the distance to the outline only (P `pg/drc.pg` "Copper to the board's edge"). | Seen |
| V4 | VIA, ROUTE and DRAG do not know the board's edge, keep-outs or holes without copper (S `pcb-route-world.ts`: a pad without layers is skipped). The autorouter knows the first two, not the holes. Copper over such a hole is drilled away, and nothing says so: the check compares holes with holes only. | Read |
| V5 | **DRAG leaves a via in the middle of the track behind**, without a word. | Seen |
| V6 | Vias in a part's own pads (under a QFN) stay behind when the part moves; its tracks do follow (S `pcb-move.ts`). | Read |
| V7 | IPC-2581 writes every via as a hole through the whole board, so blind and buried vias are lost (P `src/fab-ipc.ts`). The Gerber set has them right. The KiCad export writes a micro via as a blind one. | Read |
| V8 | RIPUP for all nets takes the vias that someone placed by hand between two pours too. | Read |
| V9 | A via's size, hole and layers cannot be changed afterwards, and every via is covered with solder mask: no test points. | Read |
| V10 | "Take layout" can bring a blind via to a layer that the other board does not have. | Read |
| V11 | Nothing says that a via sits in a surface pad, where the solder runs into it. | Read |

### 2.3 Through-hole pads: nothing protects the user

- A pad with a hole is either `PlatedHole`, with copper on every layer, or `Hole`, with none (PCB D18's kinds). So a plain hole with copper, the pad of
  every home-made and single-sided board, cannot be said.
- The unrouted lines, the routers, the pours and the check join copper by layer alone. A track that arrives on the body's side counts as connected.
- A board can have one copper layer, and it is the **top** one (S `pcb-stack.ts`: "a 1-layer board has F.Cu alone"). A through-hole part placed as usual
  stands on it with its body on the copper. That is the mistake itself, and the app's own default makes it.
- The files of a one-layer board say that its holes are plated (Excellon PTH, IPC-2581 `PLATED`).
- A KiCad footprint whose pads have copper on one side becomes one with plated pads on all layers, without a word. EasyEDA's unplated pad loses its copper.
- A net on a hole without copper (an earthed mounting hole) is only "not routed", without the reason.

### 2.4 What others do

- None of the programs whose manuals could be read has a check for this mistake by name. KiCad's users switch off the pad's join to the copper areas, so
  that the check complains. Altium has a "Plated" tick on the pad and jumper wires as parts. Fusion's autorouter has a one-sided mode: the bottom only,
  without a preferred direction.
- JLCPCB: a single-sided board is not plated, and its through-hole parts are soldered on the side opposite the body. But its single-sided boards of 0.4,
  0.6, 0.8 and 2.0 mm are made double-sided, so plated. One layer does not always mean unplated.
- **Rivets, as the owner uses them** (Bungard Favorit; bungard.nl, its machine's and its rivets' pages, read 2026-12-19). Hole inside / outside / head, in
  mm: 0.4 / 0.6 / 0.9, 0.6 / 0.8 / 1.3, 0.8 / 1.0 / 1.6, 1.0 / 1.4 / 2.2, 1.2 / 1.6 / 2.6, 1.5 / 1.9 / 3.1. The drill is 0.1 mm wider than the outside, so
  0.7 mm for the smallest; the machine's page lists drills of 0.6, 0.8, 1.0, 1.5, 1.7 and 2.0 mm, which does not agree with that rule. The board may be
  1.5 mm thick at most. Neither page speaks of a component's lead through a rivet.
  - **The app's default via, 0.6 mm with a hole of 0.3 mm, cannot be made this way:** the smallest head alone is 0.9 mm wide.
  - The app's default board is 1.6 mm thick, more than the machine's page allows.
- Autorouters: §2.5.

### 2.5 The autorouter

Measured on 14 generated boards of two layers, with everything on the top but the headers, at the default rules (0.2 mm tracks and clearance) unless
said otherwise. The probe and how to run it are in `3-autorouter.md`.

| Board | Connections | Routed | Left | Seconds | Vias | Track ÷ straight line |
|---|---|---|---|---|---|---|
| S9's board, 40 parts, seeds 1 to 5 | 104–114 | 99.1, 99.0, 98.1, 96.5, 100 % | 1, 1, 2, 4, 0 | 0.7–3.2 | 55–107 | 1.27–1.57 |
| dense, 60 parts | 165 | 99.4 % | 1 | 1.8 | 120 | 1.37 |
| small, 14 parts | 35 | 100 % | 0 | 0.1 | 16 | 1.26 |
| ground as copper / ground through a pour | 115 / 116 | 100 % | 0 | 0.6 | 46 / 36 | 1.24 / 1.19 |
| a QFP-64 at 0.5 mm, rules 0.15 / 0.2 | 32 | 100 / 96.9 % | 0 / 1 | 0.6 | 23 / 29 | 1.18 / 1.21 |
| a 2×20 header to a QFP-32 | 40 | 100 % | 0 | 1.9 | 44 | 1.11 |
| 100 parts | 295 | 92.9 % | 21 | 7.7 | 209 | 1.46 |
| 160 parts | 491 | 94.5 % | 27 | 10.2 | 376 | 1.34 |

No board had a clearance, short, width or edge error in the check.

- **Why connections stay open:** what is kept is never moved again. The passes stop improving after about 15 of the 40, with a few conflicts left. Then each
  open connection gets one rescue, in which all kept copper is a wall (P `pg/autoroute.pg`, "The rescue"). For all eight open connections of S9-3,
  S9-4 and the dense board that were looked at, a way exists when other tracks may be pushed aside, and none when they may not.
- **More of the same does not help:** three times as many passes gives 3 more of 706 connections; other costs for vias and directions give fewer.
- **The QFP at 0.2 mm rules** is another cause: the grid leaves about one cell per pad to start from.
- **How it looks:** 0.5 to 1 via per connection, and about a fifth of the segments shorter than 0.6 mm (staircases). Sharp angles and tracks along pads
  hardly occur.
- **What it does not know:** pairs, length groups, blind vias, holes without copper (V4), plated or not.
- **What the user has:** the choice of nets, and Stop. Not why a connection stayed open, nor where. It runs on the page, one connection at a time (33 to 183 ms
  each), and a browser slows that down to about one a second in a hidden tab.
- **The yardstick:** a commercial autorouter (DeepPCB, its own figures) says that about 90 % of two-layer boards with up to 100 connections reach 95 % or
  more, with 0.28 vias per connection in the middle of its boards; on boards of 200 to 500 connections the middle one reaches 99.1 %. What people dislike most in routed boards: many vias, odd angles, and power and ground that still need work by hand.

- **A second yardstick, measured here:** Fusion's autorouter on the same boards with the same rules (2026-12-19, effort "Low"). It tries five variants at once: one
  of its TopRouter, four of its grid router. Our own check finds no error in what it made.

  | Board | Ours: open, vias, mm of track | Fusion's TopRouter | Fusion's grid router |
  |---|---|---|---|
  | small, 35 connections | 0, 16 | 0, **5**, 451 | 0, 20–23 |
  | S9, seed 4, 114 connections | 4, 107, 1910 | 0, **50**, 1622 | 0, 107–147 |
  | dense, 165 connections | 1, 120, 2037 | 0, **49**, 2111 | 0, 130–140 |
  | 160 parts, 491 connections | 27, 376 | 0, **383**, 7083 (about a minute and a half) | 3–11, 564–650 |

  So these four can be routed whole, the three smaller ones with less than half of our vias. The ten others of the bench were not tried. The grid router needs more vias than ours, but it leaves less open: it takes up
  what is in the way. TopRouter also branches off from the middle of a track of the same net, where that is nearer than a pad.
  How: the bench's boards as `.brd` files (`to-eagle.ts` beside the probe), `AUTO` in Fusion's command line, a ULP of ours (`fusion/dump.ulp`) that writes the tracks and
  vias as text, and `fusion-measure.ts`, all in the git-ignored `tmp/pcb-quality/`.
- **What other autorouters do,** from their manuals and papers (no GPL source was opened, and none may be: Freerouting is GPL). Ours negotiates already, as
  PathFinder does (McMurchie and Ebeling). What it lacks and they have:
  - taking up what is in the way, with limits. Fusion has three: how many tracks may be taken up for one, how deep that may nest, and how many may be open at once.
    When a limit is reached it puts everything back;
  - the way out of fine-pitch pads worked out first, per part (Altium's fan-out passes). One project reached 73 of 464 nets as long as it had none;
  - passes at the end: straighten, leave a pad along its long axis, take out vias. Altium has a slider for fewer vias against time;
  - several orders of the connections, the best one kept, and Stop at any moment;
  - on a board with one copper layer: no preferred direction (Fusion). A preferred direction is a cost everywhere, never a wall;
  - nobody's autorouter is praised for pairs; the advice is to route those by hand and lock them.

**So:** good for boards up to about 60 parts, but it seldom finishes the last few connections, and it falls short from about 100 parts. The gap is one missing
step, not a matter of more computing or tuning. (That was the router before Q4. What it does now is in §6.1, SP7.)

## 3. The shape of it

1. **The check tells the truth first** (V1–V5). Every other milestone is judged by it, the autorouter most of all.
2. **A hole is either a via or a component's.** A component's hole has copper on its soldering side only, unless its footprint says that it is plated.
   What is joined, where a track may arrive and what the files say follow from that.
3. **The bottom side** gets its tests, its two text faults, and a view from below.
4. **The autorouter** is improved against numbers, on boards that the corrected check has passed.

## 4. Decisions

### 4.1 The check and the pours

- **Q-D1. A preset fits the net classes too.** *(Changed 2026-12-25, `docs/mercator_pcb_capabilities_PRD.md` C-D12: a class keeps what the user typed, and each board applies the stricter of class and maker.)* Choosing one raises a class's clearance, track, via and hole that fall below its minimums, shows the old
  and the new value in the form before Apply, and never lowers one. A class saved below the board's minimums says so at the field.
- **Q-D2. A via's ring and hole have minimums of their own,** apart from a component hole's (`minViaAnnularRing`, `minViaDrill`). The presets took the
  stricter of the two, which refuses vias that the fab makes every day. The values come from the fabs' own pages (SP5).
- **Q-D3. A pour never comes nearer than its clearance,** whatever the minimum width: the cause is fixed in the pour (SP1). The check gets a tolerance of
  1 µm for rounding and no more; a larger one would hide real errors.
- **Q-D4. Two new errors:** `copperOutside` (copper not inside the board's edge, or inside a cut-out) and `copperOverHole` (copper over a hole without
  plating, or nearer to it than the clearance).
- **Q-D5. `viaInPad`, a warning,** for a via in a surface pad of its own net, not for a pad with three or more vias: that is a thermal pad, where they belong.

### 4.2 Vias

- **Q-D6. VIA, ROUTE, DRAG and the autorouter keep to the board's edge, the keep-outs and the holes without copper,** through one list of obstacles that
  `routerOf` puts in the world for every net. A click there is refused with the reason ("outside the board", "in a keep-out", "on a hole").
- **Q-D7. A via in a track is a corner of it.** VIA on a track divides it there, so DRAG, MOVE and the shove keep the join.
- **Q-D8. A via inside a pad of a part that moves goes along,** also with MOVEPART, FLIP, "Send to board" and "Take layout".
- **Q-D9. RIPUP takes tracks, and the vias that a track reaches.** A via that only joins pours stays (the rule of MB D43, turned round).
- **Q-D10. A via has its rows in Properties:** size, hole, from and to layer, and "covered with solder mask" (`PcbVia.tented`, on by default). Gerber, 3D and
  KiCad follow the last.
- **Q-D11. IPC-2581 gets one drill layer per span,** as the drill files have; KiCad's export writes a micro via as micro; a via to a layer that the other
  board lacks stays behind, and the command says how many.

### 4.3 Plated holes

- **Q-D12 (owner, 2026-12-19). A hole is either a via or a component's, never both.** The owner makes vias with a device, after which no lead goes
  through the hole: "either plate-through or either a component through it, non-via". So:
  - a component's hole is **not plated by default**, and its pad then has copper on **one side only, the soldering side**, opposite the part's body;
  - a pad can be marked as plated, and then has copper on every layer, as today;
  - a via is always conducting, on a home-made board too, and needs no warning there.
- **Q-D13 (owner, 2026-12-19). The footprint decides.** Every part with a footprint has its pads as the footprint has them, on every board and in every
  implementation. Two parts with one footprint that differ are "none of our concern": copy the footprint.
- **Q-D14. One fact is added, `PcbPad.plated`.** *(Changed 2026-12-25, `docs/mercator_pcb_capabilities_PRD.md` C-D13: a pad made in the app starts with it on.)* A pad made in the app starts with it off; one from a library or a file has what its source says (Q-D21b).
  The sides follow from it, from the board's maker and from the part's side, in one place, the board's reader
  (W `pcb-board-items.ts` `padCopper`). The unrouted lines, the routers, the pours and the files already go by a pad's layers, so they
  follow. The drawing does not read the board: `draw.ts` (`isBareLead`) has the same rule, and a maker that changes the plating has the parts with leads drawn
  again (W `leadsDrawnAgain`). On the body's side there is only the hole, which copper keeps clear of (Q-D4, Q-D6).
- **Q-D15. A via and a component's hole never share a place.** VIA and ROUTE refuse it ("a component goes through this hole"), and the check has an error,
  `viaInHole`, for one that got there by a move.
- **Q-D16. While routing,** a click on such a pad on the body's side says why it does not join: "R3 is soldered on the bottom: its hole is not plated."
- **Q-D17. The check names the cause.** A track that ends at a pad on the body's side is an error of its own, `padBodySide`, at the pad, beside the open
  connection. It comes up when a part is flipped, or when its footprint's pads change. `holeNet`, a warning: a net on a hole without copper.
- **Q-D18. One click repairs it,** in the Checks window: "Other side" puts the track on the soldering side when it fits there, and "Plate the holes of this
  footprint" changes the footprint.
- **Q-D19. The autorouter** ends at a pad on its soldering side, by itself since the pad has no copper elsewhere, and makes vias as on any board.
- **Q-D20. The files and the 3D view follow the pad:** a hole that is not plated goes to the drill file for those, has no barrel in 3D, and has copper and a
  mask opening on one side.
- **Q-D21. One copper layer asks which side** (2.3): Board setup offers "Copper on: the bottom / the top", with the bottom chosen when a through-hole part
  stands on the top.
- **Q-D21b (owner, 2026-12-19). What a footprint says of plating counts only where the maker can do it:** "It all depends on what the user can do." A
  footprint keeps what its library or file says. On a board whose maker cannot plate a component's hole, the pad has copper on its soldering side only,
  whatever the footprint says. So a pad is plated when its footprint says so **and** the board's maker can.
- **Q-D21d (owner, 2026-12-19). What a maker can do is a preset, and it is looked up in this order: the board's own, else the account's, else none.** *(Changed 2026-12-25, `docs/mercator_pcb_capabilities_PRD.md` C-D1: the implementation is between the two.)* "Our
  app should take care of all these different scenarios, different users, different tooling. Probably by having the user pick a sensible default."
  - A preset says, beside the minimums it has today: whether a component's hole can be plated, the via sizes there are and which one is the default, the
    thickest board, and the numbers of copper layers. The fabs' presets get these, and there is one for hand-made boards with Bungard's rivets.
  - The account's is not set at first. The first board then asks "How do you make your boards?", with the presets and "I don't know yet".
  - With none set, a component's hole counts as not plated (Q-D12), and the Board window says that no maker is chosen.
  - **A board takes the account's preset over when it is made** (owner, 2026-12-19), and a board without one takes it over once the account has one. After
    that a change of the account's leaves the board alone.
  - **What does not fit the board's maker is an error of the check,** as two tracks that are too close are: `padBodySide` for a track that only a plated
    hole would have joined, `viaSize` for a via the maker has no tool for, `boardThickness`, and `copperLayers`. Choosing another maker changes nothing
    on the board by itself; the check then lists what no longer fits, with a repair where there is one ("Give these vias the nearest size").
- **Q-D21g (owner, 2026-12-19). The makers are Spark documents, chosen from a list that a SparkQuery fills:** "each manufacturer (including hand-made or
  ...) can have its own parameters (track width, minimum via size, copper spacing, ...). when the user selects another manufacturer in the dropdown,
  validation errors are cleared or produced." This takes the place of the fixed list of fabs in S `pcb-rules.ts` and of the presets in the user's
  settings (`MercatorUserSettings.PcbPresets`); "preset" in Q-D21d reads as "maker" from here on. Proposed with it:
  - the board keeps a copy of the numbers it was made for, beside the maker's id, so a later change of the maker does not change a finished board. The Board
    window says when the maker's numbers are newer, and takes them over on a click;
  - one choice per board: it also gives the names of the files and the convention for parts on the bottom (Q-D25), which FAB asks for separately today;
  - choosing another maker runs the check at once. Today the check runs only when asked for.
- **Q-D21h (owner, 2026-12-19). Administrators keep the makers that everyone sees; a user has makers of their own, and can report one.** With what Spark has:
  - the maker is an entity with Spark's own list and edit page. A row filter shows the shared ones and one's own, as the code libraries do with their
    starters (`CodeLibraryActions.GetRowFilterAsync`), and a custom action copies a shared one;
  - a report is a small entity too: the maker's name, its website, a remark, and optionally one of the user's own makers with its numbers. It serves for a
    missing maker and for a number that is out of date. Signed-in users may create one; administrators read them and get a notification
    (`AddNotifications`, which Mercator has), and one action makes the maker with the report's numbers a shared one;
  - not Contributions: there the latest version wins without anyone looking at it, and these numbers decide whether a board can be made.
- **Q-D21c. A rivet's hole has a fixed size** (§2.4). A maker that presses rivets lists them, and a via's drill is chosen from that list; the width of its
  copper stays free (3 mm to start with), from the maker's smallest ring up.
- **Q-D21e (owner, 2026-12-19). A via size and a track width, each remembered by itself.** The owner's hand-made boards had tracks of 0.6 mm and vias of
  3 mm. The size used last is the next one's, per maker; each maker's preset gives the first. VIA and ROUTE place it at once, and a tool nested under
  each asks for it first and stores it. The autorouter takes both and shows them in its form. A net class with sizes of its own goes first.
- **Q-D21f (owner, 2026-12-19). A hand-made board's two sides do not line up exactly:** "the inaccuracy of the placement of the trans could have caused vias
  not to line-up". So its preset has a wide smallest ring for a via, and the check holds every via to it.
- **Left out:** a hint for pads under a connector's plastic. With plated holes nothing is wrong with them.

**Decided while building** (Claude's, 2026-12-19):

- **Where the question stands.** "How do you make your boards?" is a card at the top of the Board window, not a dialog over the drawing. When the board
  has no maker and the account has one, the page applies it once per board and session, as a step that can be undone, and says so. The account's maker is
  empty until somebody answered, and "doesn't know" is an answer of its own. The first maker chosen also becomes the account's; after that a button "Use for
  my new boards" does it.
- **A typed minimum keeps the maker.** The board then differs from it, and "Take them over" brings its numbers back. "No maker" keeps the numbers and only
  clears whose they are.
- **Net class 0 is the board's own sizes,** the first row of RULES' table. *(Changed 2026-12-25, `docs/mercator_pcb_capabilities_PRD.md` C-D9: the window has the sizes and the classes, and no limits any more.)* Choosing the same maker again raises what fell below; another maker starts with
  the sizes used last with it, else its own.
- **The side of one copper layer** is `PcbBoard.copperBottom`. The layers keep their numbers, and the drawing keeps both copper layers, so nothing is
  renumbered (SP2).
- **A component's pad without copper** (a surface pad on the side that has none) is an error of its own, `padNoCopper`.
- **The names of the files** are the maker's unless another fab is chosen in FAB; that choice goes when the maker changes. Without either they are the
  plain X2 names; they were JLCPCB's.
- **An imported board** sets its sizes from the rules it came with, and counts as one whose maker plates holes when any of its footprints has a plated one.
- **The repairs** (Q-D18) are offered only where they help: "Other side" is refused when errors stay or others come, "Plate the holes" is there only with a
  maker that can. Each is one undo step, and the check runs again.

### 4.4 The bottom side

- **Q-D22. Every way of placing a part ends in one function** that also settles its texts, so B2 cannot come back.
  That is `fillFootprint` (W `pcb-board-items.ts`); a footprint that only moves goes through `moveFootprint` (W `pcb-board-edits.ts`).
- **Q-D23. "Place all" and the tray can place on the bottom,** with the choice in the same place as for one part: F, "On the other side".
  - A part starts on the top, except on a board with one copper layer: there it starts on the side where its pads reach the copper. A surface part goes on
    the copper's side, one with leads opposite it, and one with both where the most of its pads have copper.
  - F turns all parts over, those that are on the board too, and what is on the other side alone is then out of their way. A connector of a stack stays on
    the side that its board's place in the stack asks.
- **Q-D24. The board seen from below:** a switch beside the board's other view switches mirrors the 2D view, so a bottom part and its text read as they
  will on the made board. Every tool keeps working in it. In 3D, "Bottom" turns the board over its short edge, so the text reads upright.
  - It is the tool PCBBELOW (FLIPVIEW), a switch in the Board window and a badge on the pane that also turns the board back. It belongs to the pane, so
    another zoom or layer leaves it on.
  - Turning over also takes the current layer to the same kind of layer on the side that is now in front, unless a command is at work.
  - A window is told from a crossing by its direction on the screen, as the user draws it.
- **Q-D25. The pick-and-place file states its convention,** and FAB has a choice for parts on the bottom: "as seen from above" (as now) or "as seen from
  below", remembered per board, with the maker's as the first. Which one JLCPCB takes is SP4; until it is known, the file's form says that it is not checked.
  - **As seen from above:** the turn on the board, 0 being the footprint mirrored about its upright axis. **As seen from below:** the turn that somebody sees
    who turned the board over like a page, 0 being the footprint as it is drawn; it is the other with its sign turned round.
  - The turn per footprint in FAB's table says how the part lies in the reel, so on the bottom it works the other way round. It was added there as on the
    top, which was wrong.
  - FAB also says how many holes of components are not plated on a board whose maker can plate them.

### 4.5 The autorouter

Judged by numbers on the fixed set of boards of §2.5, which becomes a bench beside the router (P `src/autoroute-bench.ts`):

| | Before | Target | Now (one run of at most 60 s per board) |
|---|---|---|---|
| Left open on S9 (seeds 1–5) and the dense board together | 9 of 706 | at most 1 | 0 |
| Left open at 100 and at 160 parts | 21 and 27 | at most 3 and 5 | 0 and 0 |
| The QFP-64 at 0.2 mm rules | 1 | 0 | 0 |
| Vias per connection, S9 | 0.5–0.9 | at most 0.5 | 0.26–0.48 |
| Segments under 0.6 mm | about 20 % | under 8 % | 17–24 %, see below |
| The hand-made board: rivets of 3 mm, tracks of 0.6 mm, 37 connections | not measured | set after SP7 | 0 open, 18 rivets |
| Errors in the check | 0 | 0, always | 0 |
| Time, 60 / 160 parts | 2 s / 10 s | at most 10 s / 60 s | whole after 2 s / 20 s; after that it makes the board better |

The target for short segments was a wrong one: those that are left are the 45° step from one lane to the next and the way into a pad, not staircases.

What Fusion's TopRouter does on the same boards (§2.5) is the goal beyond these targets: nothing open, and 0.15 to 0.45 vias per connection up to 60 parts.

- **Q-D26. Kept copper can be moved.** An open connection takes the cheapest way through other nets' tracks; those are taken up, it is laid, and they are laid
  again. When that leaves more open than before, everything goes back as it was. Bounded per connection, so it ends.
- **Q-D27. The passes stop when they stop helping,** and the time goes to other orders of the connections; the best result is kept.
- **Q-D28. A clean-up at the end** takes out staircases, and pairs of vias that a track on one layer can do without. The kernel checks each change.
- **Q-D29. A finer grid near fine-pitch pads,** for the way out only. *Not built: not needed.* With exact claims (§4.6) the fine-pitch board is whole on the ordinary grid.
- **Q-D30. It runs in a worker,** so the page stays free and a hidden tab goes on.
- **Q-D31. The user steers and sees:** "fewest vias" or "shortest", which layers, and how long it may take; the best result so far while it runs; and for
  each open connection where it is and what stands in its way.
  - *As built:* AUTOROUTE asks nothing first. It starts at once with the settings of last time and draws its best board while it works; the bar over the drawing says how
    many connections, vias and millimetres that has. Stop (or Enter) at any moment gives that board, so there is no field for the time.
  - **Settings**, in the bar, opens a small form: few vias and short tracks, as few vias as possible, or as short as possible; and a checkbox for each copper
    layer. Opening it stops the run; applying it routes again, and dismissing it leaves the best board there was. What it goes for is remembered in the browser, the layers with the drawing while the
    page is open.
  - When it ends, the bar and the command line name the nets that stay open: those for which there is no way at all, and those that others are in the way of, with
    these others. Where they are, the unrouted lines show, which stay for exactly those.
- **Q-D32. It knows the holes** (Q-D6) **and the soldering side** (Q-D19).
- **Q-D33 (owner, 2026-12-19). The work goes on as long as the router still gets better, for up to about 18 hours.** The targets above are the least, not
  the end. Each change is measured on the whole bench and kept only when a number gets better and none gets worse; §11 gets a line with the numbers per
  change. It ends at the 18 hours, or when three changes in a row gain nothing.
- **The bench gets a set of hand-made boards:** tracks of 0.6 mm, vias of 3 mm, gaps of 0.4 mm, headers soldered on one side. Their target is set once they
  are measured: some may be impossible on two layers.
- **Left out at first:** pairs, length groups and blind vias in the autorouter. ROUTE does them by hand; they come up when the time allows.

### 4.6 The autorouter: how it is built

P `pg/autoroute.pg` is the search, `pg/router.pg` the kernel that has the exact shapes. One `step()` is one connection. The phases:

1. **Negotiate** (PathFinder): every connection takes its cheapest way over a grid whose pitch is the narrowest track and the smallest gap. Copper of others costs, and what is
   fought over gets dearer. It stops after three passes in a row that bring the conflicts no further down (Q-D27); 6 and 40 passes were slower and no better.
2. **Lay:** what the kernel allows is kept, in order.
3. **Repair** (Q-D26): an open connection is sought with the others' copper as a cost. What is in its way is taken up (at most three connections without a loss), it is laid, and
   those are laid again. When that leaves more open than before, everything goes back. Pads and the user's own tracks are never taken up.
4. **Improve**, until it is stopped or 30 tries per connection bring nothing: take up one connection, or a few that lie together, and lay them again at the prices of the end
   result (a via is worth 25 pitches of track, or 100, or 8, as the user asks). A result that is a little worse is kept for a while, which lets it out of a
   corner; that allowance shrinks to nothing over a round of 20 tries per connection, and the next round starts from the best board again.
5. **Tighten** (Q-D28): the tracks of the best board are pulled straight, checked by the kernel.

What made the difference, in the order in which it was found (SP7 has the numbers):
- taking up what is in the way: nearly all of the open connections;
- **exact claims:** each step on the grid claims the nodes that a track of that width, a via and a hole need there, per net, worked out from the shapes instead of a rounded
  number of cells. The old one lost a node on each side of most pads, which shut the fine-pitch parts in;
- starting and ending anywhere on the copper of the own net, so that a track branches off (T-junctions) and joins what is there already;
- judging by one cost, and going on after the first whole board: half of the vias.

What was tried and gave nothing: precomputed step masks (the search is 58 % of the time, and they made it no faster), taking up more than about six connections at once,
a share of allowance between 0.002 and 0.02.

- **Around it:** P `src/autoroute-run.ts` runs it in slices of 30 ms with news at most every 0.4 s, and several runs together, each with another seed, of which the
  best board counts. The page starts up to four of them in workers (two cores are left for the rest of the computer) and routes by itself when no worker comes to
  a result (Q-D30). The command asks for a `CommandIo.autoroute`, so it knows nothing of workers.
- **A line of the ratsnest may begin or end on a loose track, a via or filled copper**, not only on a pad: a stand-in pad on that copper is what the router gets
  (`RatsnestConnection.spots`). Found in the browser: an older design whose tracks come to header pads that are soldered on the other side now. Ten of its 16 lines
  had the same pad nearest to both ends, and were counted as open without being tried.
- **It knows** (Q-D32) holes without plating as copper of no net on the layers where the pad has none, pads with copper on the soldering side alone, the distance between holes
  (`minHoleToHole`), each net's own clearance, existing vias with their drills, and layers that the user leaves out (a keep-out for tracks over the whole board).
- **The bench** goes into the repository as P `src/autoroute-bench.ts`, from the probe in `tmp/pcb-quality/probe.ts`: the 14 boards of §2.5, and with them a
  board of 4 layers, one with parts on the bottom, one with headers that are not plated, one with rivets, and one with different clearances: 17 in all. Run by
  hand; no errors in the check is a condition, not a number.

### 4.7 The files per fab (Claude's, 2026-12-19, after the owner's "keep figuring out how we can create the correct files")

- **Q-D34. The turn of a fab's own parts is known per kind of package, and FAB's form shows it in grey.** A pick-and-place file says how far a part is turned
  from the way it lies in the fab's library, and each library has its own zero. It is found from the footprint alone: where pin 1 is, counted from the middle of
  the part, against where the fab has it (P `src/fab-turns.ts`). A turn that somebody types goes before it, 0 too, and is kept per fab
  (`PcbRotationOffset.fab`).

  | Package | JLCPCB (SP9) | Eurocircuits (its guide: IEC 61188-7, level B) |
  |---|---|---|
  | Two pads; a row of pins (header) | pin 1 left | pin 1 left |
  | Two rows or four sides (SOIC, TSSOP, SOT-23-5 and -6, SOT-363, DIP, LQFP, QFN), crystals of four pads | pin 1 lower left | pin 1 lower left |
  | Three pins and one opposite, or a tab as wide as the body (SOT-23, SOT-223, SOT-89, TO-263-5) | pin 1 lower right | pin 1 lower left |
  | Two leads and a big tab (TO-252) | pin 1 upper left | pin 1 lower left |
  | A header of two rows that counts across | pin 1 lower left, 2 above it | the same |

  - It says nothing, and the form shows 0, when pin 1 is not found by its number, stands in the middle of a side, or the pins count the other way round; and
    for a TO-92 or a potentiometer, whose libraries differ from part to part.
  - PCBWay and Aisler get no turn of their own: PCBWay's people place by the silkscreen, and Aisler reads pin 1 from the board itself.
  - Parts of one package can differ in JLCPCB's library (a QFN-32 and a JST XH did), so the form still asks to look at the fab's preview.
- **Q-D35. Each fab gets the columns its own pages ask for,** and a part's fields are found under the names that KiCad, EAGLE, EasyEDA and the shops use
  (P `src/fab-fields.ts`), its own before its component's.
  - JLCPCB: the maker's number is the Comment of a part without LCSC's number; its search finds parts by it.
  - PCBWay: its sample's columns, with "SMD" or "thru-hole" per line. Only surface parts are in its pick-and-place file, as its page asks.
  - Eurocircuits: value, maker, maker's number, shop and the shop's number; `TopLayer` and `BottomLayer`.
  - Any other: what most of them read, with the maker's number and LCSC's.
- **Q-D36. A part's place is the middle of its pads,** not its footprint's origin, which for a header is mostly pin 1. JLCPCB's parts have their origin in the
  middle of the middles of their pads, and Eurocircuits asks for the middle of the body, which is the same place for what can be placed by a machine.
- **Q-D37. Aisler reads parts from a native board or ODB++ only:** "No assembly is possible with traditional Gerber files". FAB's form says so when parts are to be
  placed, with a button that makes the KiCad project.
- **Q-D38. The KiCad project is complete for who reads the board alone:** the parts' fields are on the board too, a part that is left out says so (`dnp`), and a
  mounting hole is `board_only`, so it is no part to buy or place. The import from EAGLE keeps the attributes of a part's device, where its maker's number is.

## 5. Questions for the owner

| # | Question | Proposal, or the answer |
|---|---|---|
| Q1 | Is "plated" a fact of the board, or of each pad? | **Answered (owner, 2026-12-19): each pad, not plated by default** (Q-D12). First the board, changed right after. *(Changed 2026-12-25, `docs/mercator_pcb_capabilities_PRD.md` C-D13: a pad made in the app starts as plated, and the maker has the last word.)* |
| Q2 | May a part be marked "can be soldered on both sides"? | **No** (follows from Q5's answer: a component's pad has copper on one side, or is plated) |
| Q3 | Vias on a board without plating: forbidden, or allowed with a warning that each needs a wire? | **Allowed, without a warning** (follows from Q5's answer: the owner has a device for them) |
| Q5 | Is a pad's plating a fact of the footprint, or can each placed part differ from it? | **Answered (owner, 2026-12-19): the footprint** (Q-D13), and a hole is either a via or a component's (Q-D12) |
| Q7 | A footprint from a library or an import that says "plated": does it keep that, or start as not plated too? | **Answered (owner, 2026-12-19): it depends on what the user can do** (Q-D21b): it keeps it, and it counts only where the maker can plate |
| Q8 | Where does the app learn what the maker of a board can do? | **Answered (owner, 2026-12-19): the board's preset, else the account's, which is not set at first** (Q-D21d) |
| Q9 | When the account's preset changes, do boards without a preset of their own change with it, or did they take it over when they were made? | **Answered (owner, 2026-12-19): taken over when the board is made,** and what does not fit its maker is an error of the check (Q-D21d). *(Changed 2026-12-25, `docs/mercator_pcb_capabilities_PRD.md` C-D2, C-D3: a board follows its implementation or the account until its files for the fab are made.)* |
| Q10 | How wide is the copper round a rivet? | **Answered (owner, 2026-12-19): 3 mm to start with; the size used last is remembered from then on.** VIA places one of that size; a tool nested under it asks for the size first and stores it. Proposed with it: the hole belongs to the size, and it is remembered per maker, so a fab's board does not start at 3 mm |
| Q11 | Does the remembered size count for ROUTE's vias and the autorouter's too, or for VIA alone? | **Answered (owner, 2026-12-19): a via size and a track width, each remembered by itself;** ROUTE and the autorouter use both (Q-D21e) |
| Q12 | The smallest gap between copper on a hand-made board | No longer a question: a number of the maker "Hand-made, rivets" that anyone can change in a copy (Q-D21g); it starts at 0.4 mm |
| Q13 | Who may change the makers that everyone sees? | **Answered (owner, 2026-12-19): administrators,** "optionally provide a way to let users report a missing manufacturer - use the Spark-features wherever possible" (Q-D21h) |
| Q14 | In which order, and in how many pull requests? | **Answered (owner, 2026-12-19): two.** Everything but the autorouter, then the autorouter (§7). The faults that are live today go out with the first |
| Q4 | For SP4, may a small test board be uploaded to JLCPCB's order page to see how it turns bottom parts? Nothing is ordered. | **Answered (owner, 2026-12-19): yes, by Claude in the playwright_node browser,** with the owner signed in there. A test board without any name in it; it stops before an order. Until it is known, the maker's entry says that the turn of bottom parts is not checked |
| Q15 | When is the autorouter good enough? | **Answered (owner, 2026-12-19): keep going as long as it still gets better, for up to about 18 hours** (Q-D33) |

## 6. Spikes

| # | Question | Done when |
|---|---|---|
| SP1 | Why does a pour come nearer than its clearance when the minimum width is 0.1 mm? (V2) | The cause is named, and a freshly filled pour gives no clearance error under any preset, at any turn of a pad |
| SP2 | Can a one-layer board have its copper on the bottom without renumbering the layers everywhere? Either `PcbBoard` says which side it has, or it stays a board of two layers with one shut. | A through-hole and a surface part on each side give the right pads, unrouted lines and files, in a probe |
| SP3 | Does copper on one side hold everywhere from the reader's mask alone: the connectivity, the pours, the shove, the autorouter, the Gerber set, 3D? And the hole on the body's side, as something to keep clear of? | A probe per consumer, for a part on the top and on the bottom |
| SP4 | Which turn does JLCPCB expect for a bottom part? (B1) | A board with an asymmetric part at 0°, 90°, 180° and 270° on each side, compared in the fab's viewer |
| SP5 | The fabs' numbers for a via's hole and ring, apart from a component hole's (Q-D2) | Each with its page and date |
| SP6 | The view from below: mirror the camera, or the drawing? | Picking, snapping, the text and the window selection are right in a probe |
| SP7 | Does moving kept copper (Q-D26) close the gap, and what does it cost in time? | The probe's numbers for the first two rows of §4.5's table |
| SP8 | The autorouter in a worker: how the board gets there, and how the best result so far and Stop come back | A run of 160 parts with the page free, and one in a hidden tab |
| SP9 | What does each fab read from our files, for each kind of package? | The app's own files of boards with all common packages, on both sides, in the fabs' own viewers |

### 6.1 Answers

- **SP1 (2026-12-19).** Two causes, and neither is the preset. The round corners of an obstacle's clearance are chords that lie up to the arc tolerance
  (0.01 mm) inside the true arc, so a pour came up to 0.010 mm too near to a rectangle's corner and to a track, at every minimum width. And the check
  compared without any allowance for rounding, so 0.19999 mm was an error too, shown as "0.2 mm apart; the rule asks 0.2 mm". On 144 pads, tracks and vias:
  141 to 144 false errors under each of three sets of rules, at every minimum width tried. The pour now inflates by the arc tolerance as well, and the check
  allows 0.001 mm: none left. By hand: the routed board with
  its pour has none under any of the makers.
- **SP2 (2026-12-19, in the code).** Yes: the board says it (`PcbBoard.copperBottom`). Its one layer has index 0 as before; what needs a side asks
  `copperOnSide` and `sideOfCopper` (P `src/fab-board.ts`), and what needs the layer of the drawing `boardCopperLayers`.
- **SP3 (2026-12-19, by reading).** Everything after the board's reader goes by a pad's `layers`, `drill` and `plated`. The files and the 3D view need
  nothing: a drill that is not plated goes to the file for those, and copper and mask follow the layers. One place took "not plated" for "no copper": the
  check (`drc.pg` `hasCopper`); it goes by the layers now. What was missing is the hole itself as an obstacle, on the layers where its pad has no copper:
  the pour, the routers and the autorouter each have a way to say "copper of no net", and take it so.
- **SP6 (2026-12-19, in the code; by hand still to do).** The camera. The view has a `mirror` beside its turn, in the one place where the render library
  goes from the drawing to the screen and back (`view-math.ts`), so drawing, picking, snapping, the grid and the gestures follow without knowing it. A
  mirrored copy of the drawing would have asked each tool to translate its points. Only what goes by left and right by itself had to learn of it: the window
  selection, and the field that a text is typed in.
- **SP4 (2026-12-19, in JLCPCB's own viewer; nothing ordered).** **As seen from below**, so that is in JLCPCB's entry now. Four SOT-23 on each side at 0°, 90°, 180°
  and 270°, written as seen from above: on the top all four were 180° off, which is that package's own turn in JLCPCB's library (an offset per footprint). On the
  bottom those at 0° and 180° were off and those at 90° and 270° were right, which only `offset − turn` explains. A second board, with SOT-23 (offset 180) and
  SOIC-8 (offset 270) on both sides and the turn as seen from below, was right for all eight. The uploads showed two more things:
  - **Our drill file was wrong** for every hole at a whole millimetre, and is in production. It said `X22Y15`, and a number without a decimal point is read in a
    fixed format: JLCPCB put that hole in the board's corner. Numbers have a point now (`X22.0Y15.0`, as KiCad writes them), and the tests' reader refuses one
    without.
  - JLCPCB shifts the bottom copper by itself when the bottom has the same parts at the same places as the top: it lines the two up. Our files were right, and with
    other parts on the bottom nothing moved.
- **SP5 (2026-12-19).** From the fabs' own pages. "Ring" is the copper beside the hole.

  | | Via: drill, ring | Component hole: drill, ring | Copper to an unplated hole | Other |
  |---|---|---|---|---|
  | JLCPCB | 0.15, 0.05 (0.075 preferred) | 0.15 (0.5 advised), 0.18; 0.15 from 4 layers | 0.2 | via to via 0.2, pad to pad 0.45; boards of 0.4 to 4.5 mm; 1 to 32 layers |
  | PCBWay | 0.15, 0.15 | 0.15, not found | not found | 0.2 to 3.2 mm; 1 to 14 layers |
  | Eurocircuits, class 6C | 0.25, 0.125 | 0.25, 0.175 (0.125 from a tool that is 0.1 wider) | 0.2 | up to 2.4 mm; the preset's drill of 0.45 was wrong |
  | Aisler, 2 layers | 0.3, 0.2 (0.175 at the least) | 0.5, 0.3 | 0.25 | 1.6 mm; no blind or buried vias |
  | Aisler, 4 layers | 0.25, 0.1 | 0.5, 0.2 | 0.25 | 0.8 and 1.6 mm; tracks and gaps of 0.125 |

  Pages: jlcpcb.com/capabilities/pcb-capabilities; pcbway.com/capabilities.html; Eurocircuits' classification table of 07/05/2024; Aisler's community pages
  3735 and 3733. Aisler's numbers differ per number of layers, so its two services are two makers. PCBWay says that a bottom part's turn is "from a top point
  of view", which is what we write today; JLCPCB says nothing of it, and takes the other one (SP4). KiCad 8 has one choice for the solder mask of all vias of a board, so a via that
  is open by itself does not survive a KiCad export.

- **SP7 (2026-12-20, the bench).** Yes, and it costs seconds. One run per board, at most 60 s each; "whole after" is when the last connection was made. No board has an
  error in the check, and the check finds as many missing links as the router says it left open.

  | Board | Connections | Open: before → now | Vias: before → now | Track, mm | Whole after |
  |---|---|---|---|---|---|
  | S9, seeds 1 to 5 | 104–114 | 1, 1, 2, 4, 0 → 0 | 55–107 → 43, 27, 37, 55, 39 | 1451, 1212, 1227, 1592, 1307 | 0.6–2.5 s |
  | small | 35 | 0 → 0 | 16 → 11 | 405 | 0.1 s |
  | dense | 165 | 1 → 0 | 120 → 62 | 2037 → 1844 | 2 s |
  | 100 parts | 295 | 21 → 0 | 209 → 157 | 3440 | 7 s |
  | 160 parts | 491 | 27 → 0 | 376 → 267 | 6070 | 20 s |
  | QFP-64, rules 0.15 and 0.2 | 32 | 0, 1 → 0 | 23, 29 → 11, 13 | 428, 434 | 0.1 s |
  | header to QFP-32 | 40 | 0 → 0 | 44 → 25 | 2049 | 0.5 s |
  | parts on both sides | 114 | – → 0 | 70 | 1601 | 2 s |
  | power nets of 0.5 mm | 114 | – → 0 | 64 | 1672 | 3 s |
  | four layers | 165 | – → 0 | 48 | 1766 | 1 s |
  | hand-made: rivets, 0.6 mm | 37 | – → 0 | 18 | 1129 | 0.3 s |
  | one layer | 37 | – → 5 | 0 | 1003 | never; perhaps it cannot be |

  Beside Fusion's TopRouter (§2.5) it needs 267 vias against 383 at 160 parts, 55 against 50 on S9-4, 62 against 49 on the dense board with 13 % less track, and 11 against 5 on the
  small one, also with less track. Three seeds on each of six boards: nothing open in 18 runs, and 2 % between the best and the worst. **The plateau of Q-D33:** the last changes
  (rounds, the size of the allowance, the moment to stop negotiating) moved the cost by less than that 2 %.
- **SP8 (2026-12-20, in the running app).** The board goes to a worker as it is, by structured clone: the generated classes hold fields alone. News comes back at most every 0.4 s,
  a board only when it is a better one. A design of 80 parts (164 connections) with four workers: whole after 1.8 s, 49 to 64 vias later on, and the page's longest frame in 21 s was
  150 ms. Stop gives its board within a second. A hidden tab could not be tried there (the browser under test calls a page behind another tab visible); a worker's timers
  are not slowed down in one.
  In the check, the routed design has no finding about copper; on the older design all 16 findings "is not routed here" went and none came.
- **SP9 (2026-12-19, in the fabs' own pages; nothing ordered).** Two boards with 31 parts of 23 packages, on both sides and at different turns, their files made by the
  app in the browser.
  - **JLCPCB, the first board:** 14 of 15 LCSC numbers were found, the 15th was out of stock. With the table of Q-D34 as it was then, pin 1 was on pin 1 for SOT-23,
    SOT-23-5, SOT-223, SOT-89, SOIC-8, TSSOP-20, LQFP-48, a 3225 crystal, a 0603 LED, SMA, a 3216 tantalum and an electrolytic capacitor. Wrong were a TO-252 (180°) and a
    header of four pins (90°), so these two have rules of their own.
  - **The second board, after that:** all 12 kinds of part were found, 10 of them by the maker's number in the Comment alone. TO-252 and the header were right on the top and
    on the bottom, and so were DIP-8, TO-220, SOD-123, SOT-363 and SOT-23-6. TO-263-5 and a header of two rows were wrong and have rules now, **which were not uploaded
    again**. A QFN-32 and a JST XH had their pin 1 elsewhere than other parts of the same package.
  - **Aisler, the KiCad project of the second board:** taken ("production data is ready"), parts on both sides, its blue mark for pin 1 on our pin 1 for every part on the
    top, at every turn. The mounting hole was in the list of parts before Q-D38 and is not any more, and parts with a maker's number were chosen by it.
  - **Aisler, the Gerber set of the first board:** 90 × 66 mm, two layers, the smallest drill 1 mm, every hole in the middle of its pad, and the mounting hole
    recognised as not plated. Its help asks for drills in inches; ours in millimetres are read right.
  - **PCBWay** has no viewer. Its page says "Only surface mounting parts are listed in the Centroid" (pcbway.com/assembly-file-requirements.html).
  - **Eurocircuits** could not be reached for an upload (503). From its guides: the columns, and the zero of IEC 61188-7 level B. A parts list out of a board file is not
    accepted.

### 6.2 What the check by hand found

In the browser, on the branch of Q1 to Q3 (2026-12-19). Right: the maker's question and its answers, the errors that come with rivets and go with JLCPCB, the
account's maker on a new design, ROUTE that refuses a pad's body side and says why, FLIP, "Other side" in one click, and the board from below.

| # | Found | Now |
|---|---|---|
| H1 | Holes at whole millimetres without a decimal point in the drill file. **Live in production until this is out:** a set of files made before has to be made again | Fixed (SP4) |
| H2 | The first maker that somebody chose reached the board twice, once more as the account's: two messages and two undo steps | Fixed (`pcb-maker-page.ts`) |
| H3 | A pad whose hole is not plated was drawn in the colour of its part's side, while its copper is on the other: the track was blue and the pad red. Whoever hides a layer, or prints one to etch it, missed the pads | Fixed (Q-D14) |
| H4 | Opening a design whose board had no maker yet put the Checks window over the drawing, because the board took the account's maker over and the check ran by itself | Fixed: the check runs when somebody chooses a maker |
| H5 | Another fab chosen in FAB's form kept the turn of bottom parts of the board's maker. JLCPCB's differs from the others', so its files would have been wrong for any other, and the other way round | Fixed: the form takes the chosen fab's, and says it when nobody checked that one |

**For the owner to think of, not built:**
- A plated pad is on one copper layer in the drawing, so a print of the other layer lacks it. Who etches a board at home prints that: a "print the copper"
  that has every layer whole, mirrored or not, would serve them.

**How a fab's turn is found** (SP4), to do it for another one: four SOT-23 (three pads, so no turn looks like another) on each side at 0°, 90°, 180° and 270°,
the files made by the app's own writers, uploaded with the parts list and the pick-and-place file, and the fab's placement viewer compared per part. The top
gives the package's own turn; only then does the bottom say which convention it takes. Use other places on the bottom than on the top (JLCPCB lines up what is
equal), and a second board with the answer filled in as the proof. JLCPCB's viewer can hang at "Processing files…" the first time: load the page again, and choose
"Do not place" again in the step before it.

### 6.3 What the files for the fabs had wrong

Found with SP9 and by reading, all of it fixed on the branch of Q1 to Q3 (2026-12-19).

| # | Found | Now |
|---|---|---|
| K1 | Mounting holes in the KiCad project counted as parts, so Aisler asked for a component for each | Q-D38 |
| K2 | The board of the KiCad project had none of the parts' fields, so whoever reads the board alone had no numbers to buy by | Q-D38 |
| E1 | The import from EAGLE dropped the attributes of a part's device, the maker's number among them | Q-D38 |
| B1 | The parts list, and the fields of the KiCad project, had only what stands on the part itself, not what its component has for all of them | Q-D35 |
| B2 | PCBWay and Eurocircuits got no number but LCSC's, which they do not use | Q-D35 |
| C1 | The pick-and-place file had the footprint's origin: a header was placed half its length off | Q-D36 |
| T1 | Nothing filled in the turn of the fab's own parts: a SOT-23 was half a turn off at JLCPCB, a SOIC a quarter | Q-D34 |

**Still not known:** which way Eurocircuits turns the parts on the bottom. Its guide does not say, so the form says that it is not checked.


## 7. Milestones

| # | What | Proof |
|---|---|---|
| **Q1** | The check and the vias: Q-D1 to Q-D11 (SP1, SP5) | The tests of §8.1; by hand: each preset on a routed board without false errors |
| **Q2** | The makers, their reports and the remembered sizes: Q-D21c to Q-D21h; then plated holes: Q-D12 to Q-D21b (SP2, SP3) | The tests of §8.2; by hand: a home-made board of two layers with a header and vias, and a single-sided one, to their files; another maker chosen on a finished board, and back; a report from a user to an administrator |
| **Q3** | The bottom side: Q-D22 to Q-D25 (SP4, SP6) | The tests of §8.3; by hand: a board with parts on both sides, seen from below |
| **Q4** | The autorouter: Q-D26 to Q-D33 (SP7, SP8) | The numbers of §4.5 and the tests of §8.4; by hand: a board of our own routed to the end |

(Q1 to Q4 here are milestones, not the questions of §5.) Two pull requests (owner): Q1 to Q3 together ("what the app makes can be made"), and Q4. After them
comes M3 of MB. Q-D1's part about the presets is built in Q2, on the makers.

The files per fab (Q-D34 to Q-D38, SP9) go with the first pull request.

## 8. Tests

Each is written with the code it holds. Those marked **F** fail on today's code: they are the proof of the fault. P = `libs/mercator/pcb/src/`.

### 8.1 The check and the vias (Q1)

| File | What it asserts | |
|---|---|---|
| P `drc.test.ts` | For every preset: a via of every class the preset fitted gives no `annularRing` or `drill` | F |
| P `pours.test.ts` | For every preset and for pads turned by 0°, 30°, 45° and 90°: the check of a fresh fill gives no clearance error | F |
| P `drc.test.ts` | A via and a track far outside the board, and in a cut-out: `copperOutside`; inside: nothing | F |
| P `drc.test.ts` | A track, a via and a pour over a hole without plating: `copperOverHole` | F |
| P `drc.test.ts` | One via in a surface pad: `viaInPad`; four in one pad: nothing | F |
| S `pcb-route.test.ts` | VIA and ROUTE's via are refused outside the board, in a keep-out and on a hole, each with its reason | F |
| S `pcb-route.test.ts` | DRAG of a track with a via in its middle keeps the via joined | F |
| P `autoroute.test.ts` | No track or via over a hole without copper | F |
| S `pcb-move.test.ts`, W `pcb-move-parts.spec.ts` | Vias in a moving part's pad go along, and a following track keeps its join at a via | F |
| P `fab-ipc.test.ts`, `kicadwrite.test.ts` | A blind and a buried via keep their span; a micro via stays micro | F |
| S `pcb-divide.test.ts` | A blind via to a layer that the other board lacks stays behind | F |
| W `pcb-ripup.spec.ts` | RIPUP for all nets leaves the vias that only join pours | F |
| P `pours.test.ts` | A blind via makes no hole in a pour on a layer it does not reach; one of the pour's net joins it on an inner layer | |
| S `properties-pcb.test.ts` | A via's rows: size, hole, layers, mask; one undo step each | F |
| W `pcb-boards-modify` spec | Choosing a preset raises the classes below it, and never lowers one | F |

### 8.2 Plated holes (Q2)

| File | What it asserts | |
|---|---|---|
| P `connectivity.test.ts` | A pad that is not plated joins on its soldering side only; a part on the bottom turns that round; a plated one joins on both | F |
| P `drc.test.ts` | `padBodySide` for a track that ends on the body's side; nothing on the other side, nor at a plated pad | F |
| P `drc.test.ts` | `viaInHole` for a via in a component's hole, plated or not; `holeNet` for a net on a hole without copper | F |
| P `drc.test.ts` | A track on the body's side keeps clear of the hole, and may pass where the copper ring would have been | F |
| P `router.test.ts`, S `pcb-route.test.ts` | A track ends at such a pad on the soldering side only, and the refusal says why; a via in the hole is refused | F |
| P `autoroute.test.ts` | No track ends on the body's side; a net between a part on the top and one on the bottom gets its via | F |
| P `pours.test.ts` | A pour of the pad's net joins it on the soldering side, and keeps clear of the hole on the other | F |
| P `fab.test.ts`, `fab-ipc.test.ts`, `board-3d.test.ts` | Such a pad: the drill file for holes without plating, copper and mask on one side, no barrel | F |
| S `pcb-stack.test.ts` | One layer: the side asked for, with the bottom proposed when a through-hole part stands on the top | F |
| P `kicad.test.ts`, `eagle.test.ts`, `easyeda.test.ts`, `librepcb.test.ts` | What an import makes of a plated and of an unplated pad, as Q7 is answered | F |
| W a new `pcb-plating.spec.ts` | The reader's layers for each kind of pad and side; FLIP turns them round and reports the tracks left behind; each repair is one undo step | F |
| E2E `MercatorPcbMakerTests.cs` | Headers on the top: a track to them is refused on the top and taken on the bottom; after FLIP the check points at it, and "Other side" repairs it | F |

The makers and the sizes (all new, so there is nothing to fail today):

| File | What it asserts |
|---|---|
| Mercator's .NET tests, store-neutral | A user sees the shared makers and their own, not another user's; cannot change or delete a shared one; an administrator can |
| the same | Copying a shared maker gives one of the user's own with the same numbers |
| the same | A report reaches the administrators as a notification; making it shared copies its numbers; a user cannot read another's report |
| W a new `pcb-maker.spec.ts` | Board's maker, else the account's, else none; a new board takes the account's over, and a later change of the account's leaves it alone |
| the same | Choosing another maker changes no copper, runs the check, and is one undo step; choosing the first one again clears the errors it gave |
| the same | A maker changed after the board took it over: the board keeps its numbers, and says that there are newer ones |
| the same | A footprint that says "plated" has copper on both sides with a maker that plates, and on the soldering side only with one that does not |
| P `drc.test.ts` | `viaSize`, `boardThickness` and `copperLayers` against a maker's numbers |
| S `pcb-route.test.ts` | VIA and ROUTE take the sizes used last; the nested tools ask and store; a net class with sizes of its own goes first; each maker has its own |
| E2E `MercatorPcbMakerTests.cs` | The first board asks how boards are made; another maker in the list gives errors, and back again clears them |

### 8.3 The bottom side (Q3)

| File | What it asserts | |
|---|---|---|
| W a new `pcb-flip.spec.ts` | FLIP and a mirroring move of a part with four different pads, at 0°, 30° and 90°: each pad's place, turn and layer; FLIP twice gives back the same; the same from an EAGLE board, and when placed there | |
| the same | The name of a bottom part is upright and reads from below, for every way that a part comes there, `placeFirst` among them | F |
| the same | The side a part goes on of itself, for surface parts and parts with leads, with copper on both sides, on the top and on the bottom alone | F |
| W `pcb-boards.spec.ts` | The texts of a bottom part are mirrored after another footprint was chosen and after "Take layout" onto another footprint | F |
| P `fab.test.ts` | The pick-and-place row of a bottom part, in both conventions | F |
| P `board-3d.test.ts` | Body and leads of a bottom part: under the board, the leads through the right holes | |
| P `kicadwrite.test.ts` | A bottom part at 90° | |
| P `eagle.test.ts` | A mirrored part comes in on the bottom (it was there; LibrePCB's files are libraries, without a board) | |
| P `drc.test.ts` | Two parts at one place, one on each side: no courtyard error (it was there) | |
| S `pcb-stack.test.ts` | The side a part goes on, from its pads | F |
| S `pcb-arrange.test.ts` | "Place all" on the bottom: what it places, what it moves, and what is in its way | F |
| S `selection.test.ts` | Seen from below, a window and a fence go by their direction on the screen | F |
| render `view-math.test.ts`, `gestures.test.ts`; `view3d`'s camera | From below: a point on the screen and back, zoom and drag, and "Bottom" in 3D | F |

### 8.3b The files per fab (§4.7)

| File | What it asserts |
|---|---|
| P `fab-turns.test.ts` | The turn for 19 packages at JLCPCB and Eurocircuits, and for the same ones turned and on the bottom; when it is not known; the middle of the pads |
| P `fab-fields.test.ts` | The fields under the names of KiCad, EAGLE, EasyEDA and the shops, "unknown" as empty |
| P `fab.test.ts` | Each fab's columns line by line; a typed turn, 0 too, before the fab's own; no parts with leads in PCBWay's pick-and-place file |
| P `kicadwrite.test.ts`, `eagle.test.ts` | Fields, `dnp` and `board_only` on the board; a device's attributes on its part |
| W `pcb-fab-files.spec.ts` | From a design: the component's numbers in the parts list and in the KiCad project, the turns per footprint, the typed turns per fab as one undo step |
| the dialog's spec | The fab's turns in grey, the typed ones sent for that fab only, the note and the button for Aisler |

### 8.4 The autorouter (Q4)

| File | What it asserts | |
|---|---|---|
| P `autoroute.test.ts` | A track branches off its own net's track, and joins copper that is there already | F |
| P `autoroute.test.ts` | Two connections that shut each other out on one layer are both laid | F |
| P `autoroute.test.ts` | The QFP-64 at 0.5 mm and the hand-made board are routed whole, with no error in the check | F |
| P `autoroute.test.ts` | An open connection says which nets stand in its way, or that there is no way | F |
| P `autoroute.test.ts` | Vias keep off the holes of any net; the larger clearance of two nets counts | F |
| P `autoroute.test.ts` | Each board that it tells of is better than the last; the same seed gives the same board | |
| P `autoroute-run.test.ts` | Stop, drop, news; several runs: other seeds, the best one counts, one that fails is left out | |
| App `pcb-pour-via.spec.ts` | A line that begins or ends on a loose track or via becomes a connection | F |
| S `pcb-autoroute.test.ts` | The best board while it works; Stop keeps it, Escape leaves the board as it was, one undo step; the settings and the layers left out; what is said of open connections | |
| App `pcb-autoroute.spec.ts` | The form, the settings of last time, and the page that routes when no worker does | |
| E2E `MercatorPcbWorkflowTests` | AUTOROUTE on a small board, then the check without errors | |

The whole bench is too long for CI; it is run by hand (`MERCATOR_BENCH=1`).

## 9. Out of scope

- Rivets as parts of their own.
- Reading whole KiCad and LibrePCB boards: there is no import for them today.

## 10. Risks

- **Boards that were fine get errors** (`copperOutside`, `copperOverHole`). That is the purpose; the presets' lower minimums for vias take more away than
  the new ones add.
- **Boards with parts already placed change:** a track that reached a through-hole pad on the body's side is open from then on. That is the mistake this is
  for, and the stored designs are test data.
- **A board for a fab** gets component holes without plating when no maker was chosen, or when the footprint was drawn here: a weaker joint than other programs
  would give. FAB says how many there are before it makes the files, when the maker could have plated them.
- **The first pull request is large.** The faults that are live today wait for all of it (Q14). Its milestones are separate commits, each with its tests.

## 11. Log

- **2026-12-19:** five investigations (the bottom side, vias, the autorouter, through-hole pads, other programs), and a check by hand that found V2 and V3,
  confirmed V1 and V5, and showed the flipped part to be right. This file written. The owner then answered the questions of §5; from that came the rule that a
  hole is a via or a component's, the makers as Spark documents, and the sizes that are remembered.
- **2026-12-19, Q1:** the pour's clearance and the check's new findings; then tracks, vias and pours that keep off holes, keep-outs and the edge.
- **2026-12-19, Q2:** the makers as documents, their reports, the maker of a board and of an account, the sizes used last, and plating by footprint and maker.
- **2026-12-19, Q3:** one function that fills a footprint's texts, "Place all" on either side, the board from below, and the turn of bottom parts in the
  pick-and-place file. Found on the way: the turn per footprint had the wrong sign on the bottom.
- **2026-12-19, by hand:** the first maker that reached the board twice, and the pads that were drawn on the wrong side (§6.2). The conclusions that were only in
  private notes are in this file now: the other autorouters (§2.5), how ours will be built (§4.6), and how a fab's turn is found (§6.2).
- **2026-12-19, SP4:** test boards in JLCPCB's viewer: it takes the turn of bottom parts as seen from below. Found on the way: holes at whole millimetres were
  written without a decimal point, so a fab drills them elsewhere.
- **2026-12-19, the files per fab:** SP9 at JLCPCB and Aisler with the app's own files, and the pages of PCBWay and Eurocircuits; from it §4.7, and the faults of §6.3.
- **2026-12-20, Q4:** the router takes up what is in its way and branches off its own net's tracks; exact claims per track, via and hole; improvement in rounds; the bench of 17
  boards. Then the workers, the live board, the settings, and what stands in the way of an open connection (§4.6, §6.1 SP7).
