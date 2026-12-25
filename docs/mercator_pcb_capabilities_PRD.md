# Mercator PCB: what a maker can do — plated component holes, and vias under a part (#947) — PRD and plan

Follows `docs/mercator_pcb_quality_PRD.md` (QP below), which made the makers (§4.3 there). Decisions here are C-D1 and on.

## 0. Resume here

- **State (2026-12-25):** investigated and written; nothing is built. The decisions of §4 are proposals until the owner has answered §5.
- **NEXT:** the owner's answers to Q1–Q4, then the spikes of §6 (M0).
- **Branch:** `feat/947-mercator-pcb-capabilities`. This file goes in with the code, in one pull request.
- The raw reports, with a line or a page per claim, are in the git-ignored `tmp/pcb-capabilities/` (`1-plated-holes.md`, `2-via-under-part.md`,
  `3-makers-and-prior-art.md`). What counts from them is in this file.

## 1. Goal

Issue #947, the owner, 2026-12-24, "Ask whether the user has the ability to create plated-through pads":

> If the user can create plated-through pads on his PCBs, a pad can have both a top-trace and bottom-trace.
> However, if that's not the case, the app should consider a trace that's opposite the solder-side of a pad (pad, not via) as not-connected or an error.
> In that case the user must introduce a via to which the traces are routed

The owner, 2026-12-25:

> Some capabilities already depend on the selected manufacturer. We can expand this to whether the manufacturer or user has the ability to create
> plated-through pads, or has to use vias instead. Sometimes, the user may or may not also be able to place a via under a component.

**Done when:**
1. Nobody can start a board without the app having asked, or shown, whether component holes can be plated and whether a via may sit under a part.
2. With a maker that plates, a through-hole pad made in the app joins both sides, in the check and in the files for the fab.
3. With one that does not, a track on the wrong side is an error, and one click or key puts in the via that solves it.
4. With a maker that cannot have vias under parts, VIA, ROUTE and the autorouter make none there, and the check finds those that got there otherwise.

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

Not known: whether somebody who is not signed in can edit a board at all (F5 matters only then), and why the owner filed the issue after #913. F1, F3 and F5 are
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
- **The way out of a pad gets longer.** Every pad lies in its own part's courtyard, so its via has to be outside. With vias of 3 mm that may leave connections open (SP1).
- `RouteBoard`, what the tools work with, has no courtyards yet.
- No repair moves copper today.

### 2.4 What makers can do, and what others do

Pages read 2026-12-25; the addresses are in report 3.

- **Fabs:** no page that could be read forbids a via under a part. JLCPCB warns of shorts between vias without solder mask and metal parts. For a fab the answer is yes.
- **By hand:** a rivet has a collar on both sides, a wire a drop of solder on both sides. **Reasoned, not from a source:** neither fits under a chip, a SOIC or a
  QFN; under a DIP or a raised resistor it can. Galvanic plating and conductive paste are flat. No source gives a height (SP4).
- **A component's lead may go through a rivet,** says Bungard's own manual, once both collars are soldered. The owner's rule that a hole is either a via or a
  component's (Q-D12) is a way of working, not a limit of rivets. So the two facts are independent, and each needs its own switch.
- **Other programs:** KiCad, Altium and EAGLE say it with an area and a yes or no, never with a height. KiCad's rules can forbid vias in a courtyard. None was found
  that knows "plates component holes" as a maker's ability apart from vias.

## 3. The shape of it

1. A maker gets a **second yes or no**, beside `PlatesHoles`: `ViasUnderParts`.
2. A footprint says what it **wants** (a plated hole), the maker what is **possible**. So what the app makes wants plating, and a hand-made board does not get it.
3. Where something is not possible, the app **offers the way round**: the via.
4. The question shows both abilities, and each can be changed there.

## 4. Decisions (proposed; Claude's, 2026-12-25)

### 4.1 Plated holes

- **C-D1. The wizard's thermal vias are plated** (F2). They still depend on the maker: with one that does not plate, the check says once per part that they join
  nothing (`thermalHoles`, a warning).
- **C-D2. A through-hole pad made in the app starts as plated** (F1): the wizard, the connectors and the pad dialog. **Changes Q1 of QP, so it is the owner's
  (Q1).** On a hand-made board nothing changes, as the maker decides there.
- **C-D3. Footprints that are already in designs and libraries** keep what they say. On a board whose maker plates, the Board window says how many holes are not plated, as
  FAB does now, with one button that plates them all, in one undo step. A mounting hole has no copper, and is left alone.
- **C-D4. "Join it with a via"** is a repair of `padBodySide` (F3), and the first one when the maker does not plate. The track is cut back to a free place, gets a
  via of its net's size there, and goes on to the pad on the soldering side. It is offered only when it leaves no new error, as "Other side" is.
- **C-D5. ROUTE does the same by itself:** a click on such a pad, on the wrong side, shows the track with a via before the pad, and a second click takes it. When
  there is no place for a via, it refuses as today. How it looks is SP3.
- **C-D6. The refusal says what helps** (F4): "R3 is soldered on the bottom, and its hole is not plated. V puts a via here." Plating is named only when the maker can.

### 4.2 A via under a part

- **C-D7. `PcbMaker.ViasUnderParts`, on by default;** off for the two hand-made makers. The board keeps a copy, `PcbRules.viasUnderParts`, also on by default. So a
  board or a maker from before, and a board without a maker, keeps its vias; no data migration. The seeder brings the shared makers up to date.
- **C-D8. "Under a part" is its courtyard, on the side of its body.** Without a courtyard it is the box round its pads. The via's whole copper counts, not its middle.
- **C-D9. The sides follow the via:** one through the whole board is held to the parts on both sides, a blind one to those on the side it reaches, a buried one to none.
- **C-D10. No heights** (§2.3, §2.4). A raised part is the exception that a yes or no cannot say; whether a footprint should be able to say so is Q3.
- **C-D11. One function gives the areas,** `viaBarredAreas(board)`, for `barredAt`, the autorouter and the drawing. They are never in the board's keep-outs.
  - VIA and ROUTE refuse: "Under U1: this board's maker cannot have a via under a part."
  - The autorouter gets them as areas without vias. `viaOk` learns to look at layers.
  - While one of these tools is at work, the areas are hatched lightly, so the refusal is no surprise.
- **C-D12. The check has an error, `viaUnderPart`,** with the via and the part. It catches what the tools cannot: a part moved onto a via or turned over, an import, another
  maker. `viaInPad` stays silent for the same via. Placing and moving a part never refuses.
- **C-D13. Its repair,** "Move the via out", is built when SP3 shows that it can be done well, as it is the same work as C-D4: a via and its tracks to a free place.
  Until then the way is RIPUP and AUTOROUTE for that net, which the error's text says.
- **C-D14. Thermal holes of a footprint are not vias** and fall under C-D1, not here.

### 4.3 Asking

- **C-D15. The card shows both abilities** for the maker that is chosen: "Joins both sides of a component's hole" and "Can have a via under a part", as checkboxes. A change
  there is the board's own, as in RULES, and the card then says that the board differs from its maker, as it does today.
- **C-D16. "Use for my new boards" keeps such a change** (F6): it makes a maker of one's own from the board's numbers, asks for its name, and makes it the account's. That is
  the copy that exists already, without leaving the drawing.
- **C-D17. The question comes when it starts to matter:** beside the card, the first through-hole part on a board without a maker opens the Board window at the card, once
  per board. It is no dialog over the drawing (QP, "Where the question stands").
- **C-D18. Somebody who is not signed in** gets the card too, for this board only, if they can edit at all (to be read in M0).
- **C-D19. A board that takes the account's maker over** says so with what it means: "Made as: Hand-made, rivets. Holes of components are not plated."

## 5. Questions for the owner

| # | Question | Proposal |
|---|---|---|
| Q1 | You answered on 2026-12-19 that a pad is not plated by default. That was before the maker decided too. Today a pin header on a JLCPCB board therefore gets holes without plating. May pads made in the app start as plated, with the maker having the last word? | **Yes** (C-D2). Hand-made boards stay as they are |
| Q2 | A part's courtyard is a little larger than its body. May a via be refused in that margin too? | **Yes** (C-D8): room for the collar and the solder |
| Q3 | Do you want vias under a DIP or a raised resistor on a hand-made board? | **Not at first.** If you do, a footprint gets a checkbox "Stands clear of the board" |
| Q4 | Should the rivet maker be able to plate component holes, as Bungard's manual allows? | **It stays "no"**, as you work. With C-D15 anybody else ticks it |

## 6. Spikes

None changes tracked code. Test suites are not run on the owner's machine; SP1 is one bench script, a few minutes, to be run only with the owner's yes.

| # | Question | Done when | Decides |
|---|---|---|---|
| SP1 | What does the autorouter still finish when no via may be under a part? | The hand-made boards of the bench and the boards of the guide, with and without the areas: open connections, vias, time. The bar: no more open than now on the hand-made ones | C-D8's area: the courtyard, or something smaller such as the body or the pads |
| SP2 | How many footprints have no closed courtyard, or one that is wrong, in the wizard, the shipped parts and imports from KiCad, EAGLE, EasyEDA and LibrePCB? | A count per source, and what the box round the pads misses for the worst five | C-D8's fallback; whether arcs and circles must count as a courtyard |
| SP3 | Can a via be put before a pad, or moved out from under a part, with its tracks, by what `MovePlan` (S `pcb-move.ts`) and the router have? | A probe on ten cases: free, crowded, a header with its pads in its own courtyard, vias of 3 mm, a pad with two tracks. What it finds, and what it refuses | C-D4, C-D5 and C-D13, and whether ROUTE's preview is quick enough |
| SP4 | How far does a rivet stand off the board, unsoldered and soldered? | The owner measures one with a calliper, if there is one at hand. Not needed to start | The text of the makers' notes; Q3 |
| SP5 | What does C-D2 change in designs that exist? | The guide's boards and the shipped starters: errors and drill files before and after, by a probe | C-D3, and whether the guide's pictures change |

## 7. Milestones (one pull request)

| # | What | Proof |
|---|---|---|
| **M0** | SP1, SP2, SP3, SP5; the answers in §6.1; reading what §2.2 leaves open | This file |
| **M1** | Plated holes put right: C-D1, C-D2, C-D3 | §8.1; by hand: a header and a QFN on a board for JLCPCB, to the drill files |
| **M2** | The maker's `ViasUnderParts`: entity, starters, board's copy, RULES, reports, the query | §8.2 |
| **M3** | Vias under parts: C-D8 to C-D12, C-D14 | §8.2; by hand: a rivet board through VIA, ROUTE, AUTOROUTE, and a part moved onto a via |
| **M4** | The way round: C-D4 to C-D6, and C-D13 if SP3 allows | §8.3; by hand: the issue's own case, from the error to a board without one |
| **M5** | Asking: C-D15 to C-D19 | §8.4; by hand: a new account's first board |
| **M6** | The guide (`docs/guide-mercator-pcb.md`), texts in three languages, the browser check, the pull request | Its checks |

**What a new maker field touches** (M2), after `PlatesHoles`:
- **Server:** `PcbMaker.cs`, `PcbMakerStarters.cs`, `PcbMakerService.cs` (`CopyOf`), the export of personal data in `MercatorAccountHooks.cs`; the model JSON and its hashes by
  `--spark-synchronize-model`, never by hand; `translations.json`.
- **The board's copy:** `PcbRules` in `libs/mercator/cad/Mercator.Cad/pg/pcb/pcb.pg` with the golden `records-schema.golden.txt`; `DrcRules` in `drc.pg`; W `pcb-board-view.ts`.
- **The rules and the page:** S `pcb-rules.ts` (the type, applying, "differs"), V `pcb/pcb-makers.service.ts`, `pcb-maker-card`, `pcb-rules-dialog`.
- **Imports:** P `src/design-drawing.ts`; an imported board allows vias under parts.

## 8. Tests

Written with the code, run by CI. **F** = fails on today's code.

### 8.1 Plated holes

| File | What it asserts | |
|---|---|---|
| P `wizard.test.ts` | A QFN's thermal holes, a DIP's and a header's pads are plated | F |
| P `connectors.test.ts` | The same for each shipped connector | F |
| W `pcb-plating.spec.ts` | A wizard header: both sides with a maker that plates, the soldering side with one that does not | F |
| the same | "Plate them all" is one undo step and leaves mounting holes alone | F |
| P `fab.test.ts` | Such a header is in the drill file for plated holes | F |
| P `drc-holes.test.ts` | `thermalHoles` once per part without plating; nothing with it | F |

### 8.2 Vias under parts

| File | What it asserts | |
|---|---|---|
| Mercator.Tests `PcbMakerTests.cs` | Only the hand-made starters forbid it; a maker stored without the field allows it; a copy keeps it | F |
| S `pcb-rules.test.ts` | Choosing a maker copies it; "differs" sees it; a board without the field allows it | F |
| S `pcb-barriers.test.ts` | Refused under a part, for the via's edge too; allowed beside it, and for tracks; no courtyard: the box round the pads | F |
| the same | Through, blind and buried vias against parts on the top and the bottom | F |
| P `autoroute.test.ts` | No via under a part, the board's other rules kept; a one-sided area leaves the other side's blind via | F |
| P `drc.test.ts` | `viaUnderPart` with the via and the part, on either side; no `viaInPad` beside it; nothing when it is allowed | F |
| W `pcb-kicad`, `pcb-pour` specs | The areas are not in the KiCad export, nor in the pours | |

### 8.3 The way round

| File | What it asserts | |
|---|---|---|
| W `pcb-plating.spec.ts` | "Join it with a via": no error left, one undo step, the via outside the courtyard where it must be; not offered without a place | F |
| S `pcb-route.test.ts` | ROUTE to a pad on the wrong side ends with a via and a track on the soldering side; the refusal's text with each kind of maker | F |
| V `pcb/pcb-checks-state.spec.ts` | Which repairs, and in which order, per maker | F |

### 8.4 Asking

| File | What it asserts | |
|---|---|---|
| V `pcb/pcb-maker-page.spec.ts` | Both abilities shown; a change is the board's; "Use for my new boards" makes a maker of one's own; the first part with leads opens the card once | F |
| E2E `MercatorPcbMakerTests.cs` | The issue's case: hand-made, a header on the top, a track on the top gives the error, the repair clears it; the same board at a fab has none | F |

## 9. Out of scope

- Other abilities that differ between makers and that `PcbMaker` does not know: solder mask, silkscreen on one or both sides, covered vias (Aisler has none), filled vias in
  pads, slots, castellated holes, blind and buried vias. Each can follow the way of C-D7 later; an issue on the owner's word.
- Heights, and rivets as parts.

## 10. Risks

- **Hand-made boards get errors** for vias that are under parts now. That is the purpose; the other maker, or the checkbox, takes them away.
- **The autorouter leaves more open** on hand-made boards (SP1). If so, the area gets smaller before the rule goes.
- **C-D2 changes what a fab makes:** holes that were not plated now are. That is what other programs give, and the check and FAB show it.
- **Courtyards of imported parts** may be missing or odd (SP2): a false refusal is worse than a missed one, so in doubt the area is the smaller.

## 11. Log

- **2026-12-25:** three investigations (plated holes, vias under parts, makers and other programs), and this file. Found: most of the issue was built in #913; F2, a
  fault that nobody had reported. Checked again by hand in the code: `padCopper`, `holePad` and the thermal vias, `barredAt`, `viaOk`, the repairs, the starters, the card.
