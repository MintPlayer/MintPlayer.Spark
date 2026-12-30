# Mercator: simulating a circuit with instruments on the schematic — PRD and plan

**Status (2026-12-30):** investigated; nothing is built. The questions of §5 are open. Every decision in §4 is Claude's proposal until the owner answers.

This file is both the PRD and the plan. It builds on `docs/mercator_pcb_PRD.md` ("PCB") and `docs/mercator_multi_board_PRD.md` ("MB"). Both put simulation out of
scope (PCB §1 and §6, on the owner's word of 2026-12-16; MB §9). The owner's request below reopens it. Those lines are corrected in M1, once this plan is accepted.

## 0. Resume here

- **NEXT:** the owner answers §5. Then M0, the spikes (§6).
- **The one result to know:** ngspice, compiled to WebAssembly, can pause a run, take a changed part, and go on with the circuit's state intact (§2.3, E5). So
  Multisim's way of working, turning a knob while it runs, is possible in the browser. The existing npm package does not offer it; our own build has to.
- **The one trap to know:** an ammeter in series cuts a net in two. Without care, the board gets an open circuit where the meter stood (D4).

## 1. Goal

The owner, 2026-12-30:

> Mercator already lets us draw electronic circuits, and migrate them to a PCB layout. I'm considering adding a simulation feature using the spice models.
> Similar to how Multisim does it, place multimeters, oscilloscopes, ... on the circuit, these aren't moved to the PCB layout.

### 1.1 What a user does

1. Opens the schematic they already have for their board. Resistors, capacitors and coils simulate from their values, with nothing to set up.
2. Places a supply, a function generator, a multimeter and an oscilloscope on the sheet, and wires them like any part.
3. Presses **Run**. The multimeter shows its reading and the oscilloscope draws its trace, on the sheet and in a window.
4. Flips a switch or turns a potentiometer while it runs, and sees the circuit react.
5. Is told in plain words what is wrong when it cannot run: "This circuit has no ground", with the place marked.
6. Goes to the board. Nothing of the instruments is there: no footprint, no parts-list line, no net that differs.

### 1.2 Done when

1. The reference circuits of S7 give the known answers within the tolerance written there.
2. A design with instruments gives the same board, checks, parts list and files for the maker as the same design without them. A test holds this (D3).
3. A circuit that cannot run always says why, and names the part or the net. It never hangs the page.
4. A user without any SPICE knowledge simulates an RC filter, a transistor amplifier and an op-amp circuit from the built-in parts.
5. The editor loads nothing of the simulator until the user first runs it.

## 2. Findings

How sure: **Read** = seen in the code or on the page named. **Measured** = tried here on 2026-12-30. **Search** = from a search engine's summary, the page itself not
read. **Memory** = general knowledge, not checked.

Paths: W = `apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/`, V = `apps/Mercator/Mercator/ClientApp/src/app/viewer/`, S = `libs/mercator/snap/src/`,
P = `libs/mercator/pcb/Mercator.Pcb/pg/`, C = `libs/mercator/cad/Mercator.Cad/pg/pcb/`.

### 2.1 What the code gives us

| # | Finding | How sure |
|---|---|---|
| F1 | **The netlist is ready to use.** `designSchematic` (W `pcb-board.ts:107`) reads every sheet, and `netlist` (P `schematic.pg:476`) gives the nets with their pins. Power ports, global labels and hierarchy are resolved. It is per design, before it is divided over boards, so several boards simulate as one circuit. | Read |
| F2 | **Nothing says which net is ground.** A power port has a Ground glyph (`PcbPowerStyle`, C `pcbentities.pg`), but the netlist drops it: `SheetLabel` has a name and a kind only. Elsewhere ground is guessed from the name: `isGround` (S `pcb-connections.ts:86`) and `isGroundName` (P `boxsymbol.pg:98`). | Read |
| F3 | **A component has nowhere to keep a model.** `PcbComponent` (C `pcb.pg:393`) has gates, footprints and named parameters. A part's value is free text. No parser for "4k7" or "100n" was found. | Read |
| F4 | **A placed part is any INSERT with a `PcbPart`** (`isPlacedGate`, W `pcb-sheet.ts`). `designSchematic` has 13 callers outside the tests, among them the sync, the checks, the split and the send dialog. The parts list and the annotation read placed parts in their own way. | Read |
| F5 | **A part without a footprint is not enough of an exclusion.** The board's sync and tray skip it (S `pcb-board-sync.ts:110,245`), but the ERC reports `noFootprint`, `pcbBom` lists it (W `pcb-fab.ts:190`), and the KiCad export writes `on_board yes` for it. | Read |
| F6 | **There is a precedent for a symbol that is electrically a wire.** The board connection symbol adds a wire between its two ends, "so the circuit is the same with the symbol and without it" (W `pcb-sheet.ts`, `addSheet`; MB D49). | Read |
| F7 | **The checks would complain about instruments.** The ERC reports a wire's end that touches nothing, a pin alone on its net, and a power input that nothing drives. | Read |
| F8 | **Heavy work in workers and WASM is normal here.** The autorouter has its own worker with progress and stop (V `pcb/autoroute-workers.ts`). `occt-import-js` loads on demand as WASM. | Read |
| F9 | **The app sends no COOP/COEP headers** (`Program.cs:141-149`), and no use of `SharedArrayBuffer` was found. So WASM threads are not available today. | Read; the reverse proxy was not checked |
| F10 | **No chart fits an oscilloscope.** Mercator has none; ng-spark has a small trend chart only. | Read |
| F11 | **Importers drop SPICE data.** KiCad: hidden properties are skipped, and `Sim.*` fields are usually hidden (P `kicad.pg:1238`). EasyEDA: `spice*` is left out on purpose (P `easyeda.pg:1555`). | Read |
| F12 | **KiCad's library brings almost no models.** Of the 22,937 symbols in the version our pack is built from (10.0.9), 75 name one, and 41 of those are in KiCad's own `Simulation_SPICE` library. But 12,340 symbols derive from another symbol, so one generic model on a base symbol can serve many parts. | Measured |

### 2.2 What other tools do

| Tool | What it does | How sure |
|---|---|---|
| **Multisim** | Instruments come from a toolbar. Double-clicking one opens its front panel. There are a Bode plotter, a wattmeter and a 16-channel logic analyser, among others. | Search (ni.com's own help pages do not open without a browser) |
| | A potentiometer has a key: press it to turn, Shift+key to turn back, with a step per press. | Search |
| | Parts without a footprint do not go to Ultiboard. | Search (NI's forum) |
| | Instruments and ideal sources do not go either; a real board has a connector where the source was. | Memory |
| **KiCad 9** | Two separate switches on a symbol: "Exclude from simulation" and "Exclude from board". The model is in the fields `Sim.Device`, `Sim.Type`, `Sim.Params`, `Sim.Library` and `Sim.Name`. | Read (docs.kicad.org) |
| | `Sim.Pins` maps the symbol's pins to the model's nodes. | Memory |
| | A few generic models are included. There are no vendors' models. | Read; Search for the second |
| **LTspice** | After a run: click a wire for its voltage, drag from one to another for the difference, click a part for its current. | Search |
| **Falstad's CircuitJS** | Moving dots show the current and colours show the voltage. A click on a switch flips it. | Read (falstad.com) |

**Taken from them:** instruments and front panels (Multisim), click to measure (LTspice), current and voltage shown on the sheet (Falstad), and a model with a pin map
per part (KiCad).

### 2.3 The engine

| # | Finding | How sure |
|---|---|---|
| E1 | **`eecircuit-engine` 2.2.0 runs ngspice in Node and the browser.** MIT wrapper, updated 2026-12-29. Its file is 24.0 MB: 6.75 MB with gzip, 4.57 MB with brotli. Part of that is chip-technology model cards that we do not need. | Measured; the last from its notices |
| E2 | **It is quick to start and to run.** Import 275 ms, start 674 ms. An RC filter takes 17 ms (527 points); 100,023 points take 852 ms. | Measured (Node, desktop) |
| E3 | **Operating point, DC sweep, AC sweep and transient all give the right answers.** A divider gives 8.0000 V of 8. An RC low-pass at its corner gives 0.500 − 0.500j. | Measured |
| E4 | **Errors are catchable.** A missing model and two voltage sources in parallel both threw within 4 ms, with ngspice's own text. The next run worked. | Measured |
| E5 | **Pause, change, go on: it works.** A capacitor charges to 4.324 V in 2 ms. Then the source is set to 0 and the run resumes. At 3 ms it measures 1.594 V (theory: 1.59; without the change: 4.75). Changing a resistor works the same way. | Measured, with the commands inside the netlist |
| E6 | **Slices cost little.** 100 ms of a rectifier: 240 ms in one piece (the first of the three runs), 176 ms in 10 slices, 335 ms in 100 slices. The end value is 5.748 V each time. | Measured, once each |
| E7 | **The package cannot do this for us.** It takes a whole netlist and returns a whole result; when a run was paused, it failed to read the result. No sign of `ngSpice_Init` or its callbacks was found in it. | Measured |
| E8 | **Real time is not a given.** A small rectifier with one transistor took 151 ms for 100 ms of circuit time, at 10 µs steps. | Measured |
| E9 | **No digital parts in the package.** `adc_bridge` and `d_inverter` are unknown to it. ngspice has them, in XSPICE. | Measured |
| E10 | **ngspice's shared library is made for this.** It hands each time point to the host as it is computed, and can be stopped, altered and resumed. Its background run needs a thread, but E5 shows that slices do without one. | Read (`sharedspice.h`, ngspice.sourceforge.io/shared.html) |
| E11 | **A floating node does not stop a run.** The node between two capacitors in series has no defined voltage. ngspice warned ("singular matrix: check node a"), then still answered 2.5 V. | Measured |
| E12 | **"1M" is a thousandth.** A 1M resistor at 1 mA gives 1 µV, not 1000 V, without any warning. | Measured |
| E13 | **An oscillator may not start.** A symmetrical oscillator stays at 0 V forever; with a capacitor charged to 0.1 V at the start it swings from −5 to +5 V. | Measured |

**The other engines:**

- **Xyce** is GPL 3 and **CircuitJS1** (Falstad) is GPL 2 or later. Mercator's D1 excludes GPL, so no code comes from either.
- **Our own solver** in Polyglot would be small and easy to change while running. It would not read vendors' models, and every transistor model would have to be written
  and proved. It stays the fallback for the live mode only (S2).

### 2.4 Licences

- **ngspice** is modified BSD, with exceptions (its `COPYING`, read):

  | Part | Licence | For us |
  |---|---|---|
  | `xspice/icm/table` | GPL 2 or later | **Left out of the build** |
  | `frontend/numparam` | LGPL 2 or later | Allowed by D1, behind an interface in a separate package |
  | `maths/KLU` | LGPL 2 | Left out, unless S2 needs its speed |
  | `osdi` | MPL 2.0 | Left out |
  | The rest of `xspice` | public domain | Digital parts (M4) |

- **What LGPL asks:** a separate, replaceable file, the notices, and the exact source and build script published. `occt-import-js` is the precedent (PCB D20). This is
  Claude's reading, not legal advice.
- **Vendors' models may mostly not be passed on.** The header of at least one TI model forbids it. Analog Devices allows its own models to be included, but not the
  third parties' in the same library (an old copy of the terms; Search). For onsemi and Infineon no terms were found.
- **The large collections are no way round it.** `KiCad-Spice-Library` holds about 50,000 models under a GPL label, but they come from the manufacturers.
- **So:** Mercator ships models it wrote itself. A user adds a vendor's model to their own design or library.
- Encrypted models (some of TI's) run only in the vendor's simulator.

## 3. The shape of it

```
 sheets ──► designSchematic ──► netlist ──┬──► board, checks, parts list, files   (instruments not in it)
                                          │
              instruments ────────────────┴──► SPICE netlister ──► engine worker ──► samples
              models, values, ground          (Polyglot, pure)     (ngspice WASM)      │
                      ▲                                                                ▼
                      └────────── switches, knobs, generators ◄──── front panels, scope, marks on the sheet
```

Three pieces with a narrow edge between them:

1. **The netlister** turns the design into a `SimulationPlan`: the SPICE text, plus which node is which net and which element is which part. It is a pure function, in
   Polyglot like the rest of the PCB core (PCB D16).
2. **The engine** knows SPICE text and samples, and nothing of Mercator. Its interface is small, and nothing about ngspice shows in it:
   `load(netlist)`, `advance(seconds)`, `change(element, value)`, `analyse(kind)`, `stop()`.
3. **The instruments** read samples and draw. An oscilloscope does not know which engine made them.

## 4. Decisions (proposals)

### 4.1 Instruments

- **D1: the simulator is part of the schematic, not a program unit of its own.** The user simulates the design they will build. There is no second document and no copy.
- **D2: an instrument is its own kind of object, `PcbInstrument`, not a part without a footprint.**
  - A part with a flag must be skipped in every place that reads parts (F4, F5), and in every place written later. One that is forgotten puts an oscilloscope in
    somebody's parts list.
  - An object of its own is in none of those places, because `isPlacedGate` does not see it. The mistake cannot be made.
  - The cost: moving, copying, properties, drawing and export each need the new object, as `PcbLabel` did (named in 14 source files). S3 counts them.
- **D3: one invariant, held by a test.** For every sample design: add instruments (an ammeter in the place of a piece of wire), and the netlist for the board, the ERC, the DRC, the parts list and the files for the
  maker are byte for byte the same.
- **D4: an ammeter in series counts as a wire for the board.**
  - Measuring current in series cuts the net in two. On the board that would be an open circuit, found only after the board is made.
  - So `addSheet` adds a wire between an ammeter's two terminals, as for a board connection symbol (F6). Only the simulation sees two nets.
  - An instrument is always in series or never: **the ammeter and the multimeter are two instruments**. If a switch from V to A on one meter changed that, turning a
    knob would change the board's nets.
  - Mostly nobody needs the ammeter: clicking a pin gives its current (D11), without cutting anything.
- **D5: supplies and generators are instruments too.** They are not on the board. The board still needs a way in for its power: when a net is fed only by an instrument
  and has no connector, the simulation window says so, with "Add a connector". The ERC keeps its error for a power input that nothing drives (F7): an instrument
  does not silence it.
- **D6: the wires to an instrument are ordinary wires.** The ERC gets the terminals as points where a wire may end. A pin that has only an instrument on its net is still
  reported as unconnected, because on the board it is.
- **D7: the instruments, in order:**

  | Milestone | Instruments |
  |---|---|
  | M1 | DC supply, multimeter (V, Ω), ammeter, voltage probe |
  | M2 | Oscilloscope (2 and 4 channels), function generator, AC and pulse source |
  | M3 | Bode plotter, wattmeter |
  | M4 | Logic analyser, digital clock and word generator |

- **D8: an instrument's settings are in the design; its readings are not.** Settings (time base, volts per division, frequency) are edits with undo, saved with the
  sheet. Samples stay in the tab that ran.

### 4.2 Running

- **D9: two ways to run, live first.**
  - **Run** goes on until it is stopped, in slices (E5, E6). The user can change values meanwhile.
  - **Analyses** compute one answer: operating point, transient over a set time, AC sweep, DC sweep. The Bode plotter runs an AC sweep by itself.
- **D10: circuit time is shown and never faked.** The status shows "circuit time 12.4 ms, 0.6× real time". The user picks the pace: at most real time, or as fast as
  possible. A 1 MHz circuit runs far slower than real time, and the scope is right all the same.
- **D11: click to measure.** While it runs or after it, clicking a wire gives its voltage and clicking a pin its current; dragging between two wires gives the difference.
  Each becomes a trace if the user wants it.
- **D12: the circuit shows its state.** An option colours each wire by its voltage and shows the direction of the current with moving dots. It is written from scratch.
- **D13: switches, buttons and potentiometers are ordinary parts, with a footprint, that can be operated.**
  - Operating one is not an edit: no undo step, no save. Its position when a run starts is a setting of the part.
  - It works by click and drag (touch too, Mercator's D5), and by a key the user gives it, as in Multisim.
- **D14: a changed value goes into the running circuit** (`change`). **Any other edit to the circuit stops the run**, and a banner offers "Run again".
- **D15: a run is private to the tab.** Nothing goes to the server, and nothing is shared with other tabs.

### 4.3 Models

- **D16: a component gets an optional simulation model,** `PcbSimulation`:
  - a kind: resistor, capacitor, inductor, diode, transistor, switch, sub-circuit, "not simulated", and so on;
  - its parameters, or the name of a model text;
  - **a map from each gate's pin to the model's node**, by name.

  It is copied into the design with the component (PCB D5), and a placed part may override it (PCB D19). Model texts are stored once per design.
- **D17: what needs no setup:**
  - R, C and L with two pins, from their prefix and value;
  - connectors, test points and mounting holes: not simulated, without asking;
  - parts of a known family (a transistor, a diode, an op-amp) get the family's generic model through the symbol they derive from (F12), marked "generic";
  - KiCad's `Sim.*` fields in a user's own import. For the pack itself they bring next to nothing (F12).
- **D18: a part without a model is never silently skipped.** Before the run, a list shows those parts with three choices each: pick a generic model, add a vendor's model,
  or leave it out. The choice is kept.
- **D19: Mercator ships its own generic models,** written by us: diode, Zener, LED, NPN, PNP, N- and P-MOSFET, op-amp (ideal, and with limits), comparator, voltage
  regulator, 555, relay, transformer, potentiometer. Well-known types (1N4148, BC547) get parameters worked out from their datasheets, with the source named, as the
  footprints did (PCB D7).
- **D20: a user adds a vendor's model by file or by pasting.**
  - It reads `.model` and `.subckt`. The app proposes the pin map and the user confirms it on the drawn symbol, because a wrong order gives a wrong answer without
    an error.
  - It stays private to the user, and the app says that sharing it is subject to the vendor's terms. When sharing comes (#849), model texts need their own decision.
  - The PSpice and LTspice dialects go through ngspice's compatibility modes; S5 measures how well.
  - An encrypted model is recognised and refused, with the reason.
- **D21: values are parsed once, in one place, in Mercator's own meaning.** "4k7", "100n", "10µF 50V", "2R2". **"1M" is a million** (E12). The netlister writes plain
  numbers, never the user's text. A value that cannot be read is listed with its part (D18).

### 4.4 Correct and safe

- **D22: ground is explicit.** `SheetLabel` keeps the power port's style, and node 0 is the net with a Ground port. With several grounds (GND, AGND) the user picks the
  reference once, and the others stay separate nets. Without a ground the run does not start, and "Add ground" is offered.
- **D23: our own check before the run, in plain words.** ngspice is not asked to explain itself:
  - no ground; a part of the circuit without a DC path to ground (E11); voltage sources in a loop;
  - hidden power pins that are not connected; a part without a model; an unreadable value.

  Each points at its place, as the ERC's markers do.
- **D24: errors are translated.** "Timestep too small" becomes "The simulation got stuck at 3.2 ms, near net OUT", with a button "Try more tolerant settings". ngspice's own
  text is behind "Details".
- **D25: oscillators get a push.** The option "Start from zero" is on in Run, as if the power is switched on at that moment, and a small unbalance is added (E13).
- **D26: the text given to ngspice is never the user's text.**
  - Nets and parts get generated names (`n12`, `r7`), and the plan maps them back. A name with a newline can therefore add nothing.
  - In a model text only the lines a model may have are let through (`.model`, `.subckt`, `.ends`, `.param`, `.func` and elements). `.control`, `.include` and the
    rest are refused by name.
  - The engine runs in a worker that is ended when it stops answering, so a bad model never hangs the page.
- **D27: the app says what a simulation is not.** Once per design with a source above 50 V: a simulation says nothing about safety, isolation, heat or creepage.

### 4.5 The engine and its delivery

- **D28: ngspice, in our own WASM build, in a package of its own.** `@mintplayer/ngspice-wasm`: the shared library with a thin C layer for D9's slices, one thread, so no
  COOP/COEP (F9). Without `icm/table`, KLU, OSDI and the technology cards.
- **D29: it is built by its own workflow, started by hand,** and published to npm with its source, build script and notices. It changes a few times a year, so it adds
  nothing to a pull request's 20 jobs. It has no Angular dependency, so it has its own version (`1.0.0`). No built file is committed.
- **D30: the app loads it at the first Run,** as it loads OCCT. The target is under 2 MB with brotli. S2 measures it.
- **D31: the pieces live in:**

  | What | Where |
  |---|---|
  | Netlister, value parser, checks, plan | `libs/mercator/pcb/Mercator.Pcb/pg/` (Polyglot) |
  | `PcbInstrument`, `PcbSimulation` | `libs/mercator/cad/Mercator.Cad/pg/pcb/` |
  | Engine interface and worker, sample buffers, measuring | `libs/mercator/simulate` (new; TypeScript, no framework) |
  | Windows, front panels, commands | `V simulate/` |

- **D32: samples go into ring buffers** in the worker, reduced to a minimum and maximum per pixel for the window. ngspice's own history is thrown away between slices, or a run
  of an hour fills the memory (S2).
- **D33: the oscilloscope draws on a canvas of our own** (F10): two or four channels, trigger, cursors, XY mode, and saving as PNG and CSV. The readings are also there as text,
  for screen readers.

## 5. Questions for the owner

| # | Question | Claude's recommendation |
|---|---|---|
| Q1 | **Live or batch first?** Multisim's way is live. Batch (press Run, get a graph) can be built on the existing npm package without our own build. | **Live from M2, with M1 on single answers.** The multimeter in M1 needs only the operating point. E5 took away the largest risk of live. |
| Q2 | **The ammeter:** a separate instrument that the board sees as a wire (D4), or one multimeter as in Multisim, with a warning when it stands in series? | **Separate.** The other way, a knob on a meter changes the board. |
| Q3 | **Supplies:** always an instrument, or may a connector on the board also be told "in the simulation, 12 V comes in here"? | **Both.** The second is what the real board has, and it is one setting on the connector. |
| Q4 | **Which parts matter most to you?** Analogue (op-amps, transistors, supplies) or digital (74xx, 4000 series)? | **Analogue first,** digital in M4. |
| Q5 | **Microcontrollers** cannot be simulated with SPICE. Is it enough that each pin can be set to high, low, open or a pulse? | **Yes.** Running firmware is out of scope. |
| Q6 | **Vendors' models:** only what a user uploads (D20), or do you want to ask vendors for permission? | **Upload only.** Ask later, when it is clear which are missed. |
| Q7 | **Our own ngspice package:** in this repository, public on npm? LGPL asks that its source is available. | **Yes.** Useful to others too. |
| Q8 | **Phones:** Mercator's D5 asks full editing on a phone. Is running and reading there enough, with the front panels one at a time? | **Yes,** S8 measures. |
| Q9 | **Delivery:** one pull request per milestone, as for the boards, with the first one a draft that holds this file until M1 is done? | **Yes.** |

## 6. Spikes

Each answers one question with numbers, before the decision it serves is built on. S1 to S5 are M0.

| # | Question | Done when | Otherwise | Serves |
|---|---|---|---|---|
| **S1** | **From sheet to answer.** A throw-away netlister on `netlist()`, with the npm package: does a real design from the editor (hierarchy, several sheets, an IC with several gates, swapped pins, a variant with parts left out) give the right netlist? | Three designs give the right voltages at every net, and each voltage is traced back to its wire on the sheet. | Name what `designSchematic` lacks, and add it there. | D1, D16, D22 |
| **S2** | **The live engine.** Build ngspice's shared library with Emscripten, one thread. Measure the size; the cost of a slice of 1, 5 and 20 ms; `change` on a source, R, C and a switch; memory after 10 minutes; whether `stop()` answers within 50 ms, also on a circuit that hardly converges. | Under 2 MB brotli; slices cost under 25 % extra; memory is flat after the first minute; a change shows within 100 ms. | (a) Threads, with COOP/COEP: check what that does to sign-in and to pictures from other sites. (b) Restart from saved voltages. (c) Our own solver for live, ngspice for analyses. | D9, D14, D28–D32 |
| **S3** | **The instrument as an object.** Add `PcbInstrument` with two terminals: draw, move, rotate, copy, undo, save, read back, DXF and DWG export. Count the files. Does D3 hold on the sample designs, with an ammeter in series too? | Every item works, and the D3 test passes. | A part with a `simulationOnly` flag, filtered in `designSchematic`, `pcbBom`, the annotation and the KiCad export. | D2–D6 |
| **S4** | **Which built-in parts simulate on day one?** Of the KiCad and LibrePCB packs: how many are R, C or L with a readable value, and how many fit a generic model through the symbol they derive from and their pin names? (`Sim.*` is answered: 75, F12.) | A table per family; the 100 most used parts each have a model or a reason why not. | Generic models by hand for the top 100. | D16–D19 |
| **S5** | **Vendors' models.** 20 real ones (op-amps, MOSFETs, regulators, PSpice and LTspice dialect) downloaded by hand from the vendors' sites, kept out of the repository: how many load and converge? Is the proposed pin map right? | At least 15 of 20 run; each failure has a message a user understands. | Say which dialects work, and refuse the rest by name. | D20, D24, D26 |
| **S6** | **The oscilloscope's drawing.** 4 channels of 1 million samples: zoom, trigger, and 60 frames a second while it runs; the editor beside it stays as fast as before. | 60 frames a second on desktop, 30 on a phone. | WebGL2, as for the drawing itself. | D32, D33 |
| **S7** | **Is it right?** 15 circuits with an answer from theory: divider, RC, RLC resonance, rectifier, Zener, common emitter, op-amp gain and bandwidth, 555, astable, buck converter, and so on. | Within 1 % for passive circuits and 5 % for the others, or a written reason. They stay as tests. | Correct our models; correct the time step chosen. | D9, D19, D25 |
| **S8** | **On a phone.** Run, turn a potentiometer and read the oscilloscope at 390 px, on the owner's phone. Speed and battery over 10 minutes. | The owner finds it usable. | Single answers and probes only on phones. | Q8 |
| **S9** | **Digital.** XSPICE's digital parts in our build: a 74HC00, a flip-flop and a counter with an analogue RC on the clock. The size and speed it costs. | A 4-bit counter runs at 1 kHz, faster than half of real time. | Logic as analogue switches, for small circuits. | M4 |

S6 and S7 come at the start of M2 (S7's DC circuits in M1), S8 at its end, S9 at the start of M4.

## 7. Milestones

| | What | Spikes | Size |
|---|---|---|---|
| **M0** | The spikes that decide the foundation. §4 is revised from their answers | S1–S5 | M |
| **M1** | **One answer, end to end.** `PcbInstrument` and `PcbSimulation`; the netlister, value parser and ground; the checks before the run (D23). DC supply, multimeter, ammeter, probe. The operating point, with voltages on the sheet. R, C, L, diode, LED, Zener, NPN, PNP. The PCB PRDs' "no simulation" corrected | S7 (DC) | L |
| **M2** | **Live.** Run, stop and pace; oscilloscope and function generator; switches, buttons and potentiometers; click to measure; MOSFET, op-amp, comparator, regulator, 555 | S6, S7, S8 | L |
| **M3** | **Analyses and vendors' models.** AC and DC sweeps, Bode plotter, wattmeter; adding a vendor's model with its pin map; KiCad's `Sim.*`; current and voltage shown on the wires | | L |
| **M4** | **Digital.** Logic parts, logic analyser, clock and word generator | S9 | M |

**Every milestone ends with:** translations (en, nl, fr), the model and security synchronize where the model changed, the E2E for its scenarios, a check by hand on a desktop
and at 390 px, and a chapter in `docs/guide-mercator-pcb.md`. No tests run on the owner's machine; the pull request's checks are the test run.

**A later milestone, if wanted:** sweeping a value over a range, tolerances (Monte Carlo), noise, Fourier, and exporting the SPICE netlist.

## 8. Plan

- [x] Research by three agents, and the experiments of §2.3 (2026-12-30).
- [x] This file.
- [ ] The owner answers §5; the answers go into §4.
- [ ] M0:
  - [ ] S1, S3 and S4 (independent of each other).
  - [ ] S2, the build of ngspice. It decides Q1 for good.
  - [ ] S5.
  - [ ] §4 revised.
- [ ] M1:
  - [ ] `SheetLabel` keeps the power port's style (D22).
  - [ ] The value parser, with its table of examples (D21).
  - [ ] `PcbInstrument`, its drawing, its place in `addSheet` and the ERC; the test of D3.
  - [ ] `PcbSimulation` on the component, the library's `PcbComponent`, the packs, and the migration.
  - [ ] The netlister and the checks before the run.
  - [ ] The engine's interface and worker; the operating point.
  - [ ] The Simulation window, the toolbar's buttons, the instruments' panels.
- [ ] M2, M3 and M4: planned in detail when the one before is done.

## 9. Out of scope

- Running a microcontroller's firmware (Q5).
- The board's own effects: track resistance, crosstalk, impedance, heat, EMC.
- RF simulation (S-parameters).
- Controlling real instruments.
- Shipping vendors' models, or running encrypted ones.
- Simulating on the server.
- Sharing a run between users (#849).

## 10. Risks

- **A wrong answer that looks right** is the worst outcome, because somebody builds a board on it. Its causes are a swapped pin map, "1M", a floating node, and a generic model
  used outside its range. D18, D20, D21 and D23 are aimed at it, and S7 keeps it measured.
- **An instrument that reaches the board.** D2 makes it impossible by construction, D3 tests it, and D4 covers the one case where leaving it out is itself the fault.
- **S2 is the project's hinge.** E5 was measured through commands in a netlist, not through our own interface. If our build cannot do it, M2 changes.
- **Convergence.** Switching supplies and vendors' models get stuck in every SPICE. The message and the "more tolerant" settings matter as much as the engine.
- **Most parts have no model.** A user who draws with chips from the packs meets the list of D18 at once. KiCad's own data does not help (F12). S4 says how often it happens. If it is most designs, the generic models come before
  the oscilloscope.
- **Keeping a C build alive.** Emscripten and ngspice both move. The build is pinned, runs by hand and changes only when there is a reason.
- **The size of it.** M1 and M2 together are comparable to the board's own first milestones. Each milestone is useful alone, so it can stop after any of them.
- **Mercator is production.** A new object type in stored designs must open in a tab that still runs the old version. S3 checks this.

## 11. Log

- **2026-12-30:** the owner's request. Three investigators looked at the code, the engines, and the instruments and models of other tools. Claude checked the code's main claims
  itself and measured F12, E3, E5, E6, E8 and E11 to E13. The scripts are not kept in the repository; S1 and S2 start from what §2.3 records.
