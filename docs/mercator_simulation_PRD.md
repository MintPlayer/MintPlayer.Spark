# Mercator: simulating a circuit with instruments on the schematic — PRD and plan

**Status (2026-12-31):** P1 and P2 are merged; P3, the whole simulation, is written and tried by hand (§8.3). The decisions marked "owner" are the owner's; the others are
Claude's proposals, open to the owner's override.

This file is both the PRD and the plan. It builds on `docs/mercator_pcb_PRD.md` ("PCB") and `docs/mercator_multi_board_PRD.md` ("MB"). Both put simulation out of
scope (PCB §1 and §6, on the owner's word of 2026-12-16; MB §9). The owner's request below reopens it. Those lines are corrected in P3 (§7).

## 0. Resume here

- **Every question is answered** (grill, 2026-12-30, §5).
- **P1, the engine, is merged** (#966, 2026-12-31). §8.1 says what it is; **P2, the analogue parts, is merged too** (#967, 2026-12-31, §8.2).
- **P3, the simulation, is merged and live** (#964, 2026-12-31, §8.3): it runs on mercator.mintplayer.com.
- **Nothing in this plan is open** (2027-01-01). The comparison with Multisim, which the owner wants later, is issue #971.
- The spikes of before P1 are run (§6.1): S2, S4, S5, S6 and S9 passed, S1 and S3 passed for what they covered, **S10 missed its target**. S8 was done on the owner's phone, after P3.
- **The order was:** P1 the engine, P2 the analogue parts, then P3, the whole simulation in Mercator in **one** pull request (#964).
- **The one result to know:** we can write the engine ourselves. A test solver of 160 lines gave ngspice's answers within 0.1 % on three circuits, took a changed part while
  running, and was faster on small circuits (§2.3, E14 to E16).
- **What the spikes changed:** the engine must also check that currents have settled (D28), models from datasheets need held-back numbers as their test (D35), and an oscilloscope is drawn as bars, not
  as a line (D33).
- **The one trap to know:** a multimeter that measures current stands in series and cuts a net in two. Without care, the board gets an open circuit where the
  meter stood (D4).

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

**Can we write it ourselves?** (the owner's question, 2026-12-30.) A test solver in JavaScript: modified nodal analysis, Newton with SPICE's junction limiting, the
trapezoidal rule, a fixed step of 10 µs, and a plain matrix. The parts: R, C, voltage source, diode, NPN transistor. Beside ngspice, 100 ms of circuit time:

| # | Finding | How sure |
|---|---|---|
| E14 | **The answers agree.** A diode's operating point: 0.69289 V in both. A rectifier feeding 1, 5 and 20 transistor stages: the ripple's ends differ by at most 0.6 mV on 2.4 to 5.8 V. | Measured |
| E15 | **Changing a part while it runs is simply setting a number.** The source falls from 5 V to 0, later the resistor goes from 1 kΩ to 100 Ω, and the charge is kept. Just after the fall it is 0.6 % off (1.5997 V, theory 1.5905): a jump needs a small first step, which the test did not have. | Measured |
| E16 | **Fast when small, slow when large, with a plain matrix:** 9 unknowns 74 ms (ngspice 154), 21 unknowns 241 ms (312), 66 unknowns 3,450 ms (561). A sparse matrix is needed, as every SPICE has. Newton took 2.4 rounds a step at every size. | Measured, once each |

**What this does not show:** automatic time steps, circuits that hardly converge, coils and transformers, MOSFETs, charge inside transistors, and vendors' models. That is where
the work is, and S2 and S5 measure it.

**The other engines:** **Xyce** is GPL 3 and **CircuitJS1** (Falstad) is GPL 2 or later. Mercator's D1 excludes GPL, so no code comes from either.

### 2.4 Licences

- **Our own engine has no licence of others in it.** It is written from the published theory (Nagel's SPICE2 report, and the textbook equations of the Shockley diode, Gummel-Poon and
  Shichman-Hodges models). No code is taken over from ngspice, Xyce or CircuitJS1, also not translated.
- **ngspice is a measuring stick only.** Its answers on the reference circuits are recorded as test data. It is not shipped and not a dependency. (It is modified BSD, with an LGPL
  part, `frontend/numparam`, and a GPL part, `xspice/icm/table`; that would have asked for a build without the latter and a separate package.)
- **Vendors' models may mostly not be passed on.** The header of at least one TI model forbids it. Analog Devices allows its own models to be included, but not the
  third parties' in the same library (an old copy of the terms; Search). For onsemi and Infineon no terms were found.
- **The large collections are no way round it.** `KiCad-Spice-Library` holds about 50,000 models under a GPL label, but they come from the manufacturers.
- **So:** Mercator ships models we wrote. A user adds a vendor's model to their own design or library.
- Encrypted models (some of TI's) run only in the vendor's simulator.

## 3. The shape of it

```
 sheets ──► designSchematic ──► netlist ──┬──► board, checks, parts list, files   (instruments not in it)
                                          │
              instruments ────────────────┴──► circuit builder ──► engine worker ──► samples
              models, values, ground          (Polyglot, pure)     (our own)           │
                      ▲                                                                ▼
                      └────────── switches, knobs, generators ◄──── front panels, scope, marks on the sheet
```

Three pieces with a narrow edge between them:

1. **The circuit builder** turns the design into a `SimulationPlan`: the engine's elements, plus which node is which net and which element is which part. It is a pure
   function, in Polyglot like the rest of the PCB core (PCB D16).
2. **The engine** knows elements, nodes and samples, and nothing of Mercator. Its interface is small: `load(circuit)`, `advance(seconds)`, `change(element, value)`,
   `analyse(kind)`. Matrices, time steps and convergence stay inside.
3. **The instruments** read samples and draw. An oscilloscope does not know which engine made them.

## 4. Decisions

### 4.1 Instruments

- **D1: the simulator is part of the schematic, not a program unit of its own.** The user simulates the design they will build. There is no second document and no copy.
- **D2: an instrument is its own kind of object, `PcbInstrument`, not a part without a footprint.**
  - A part with a flag must be skipped in every place that reads parts (F4, F5), and in every place written later. One that is forgotten puts an oscilloscope in
    somebody's parts list.
  - An object of its own is in none of those places, because `isPlacedGate` does not see it. The mistake cannot be made.
  - The cost: moving, copying, properties, drawing and export each need the new object, as `PcbLabel` did (named in 14 source files). S3 counts them.
- **D3: one invariant, held by a test.** For every sample design: add instruments (a multimeter that measures current in the place of a piece of wire), and the netlist for the board, the ERC, the DRC, the parts list and the files for the
  maker are byte for byte the same.
- **D4 (owner, 2026-12-30: "As in multisim, a single component, user chooses voltage/current/resistance/... at design-time. When the simulation is running, it cannot change"): one
  multimeter, whose function is chosen while drawing.**
  - The functions: voltage and current, each DC or AC (RMS), and resistance. The function is a setting of the instrument, with undo, and shown on its symbol (V, A, Ω).
  - **It is locked while the simulation runs.** The panel shows it greyed out, with the reason. What only changes the picture, such as an oscilloscope's time base, stays free.
  - **For the board, a multimeter that measures current is a wire** between its two terminals, as a board connection symbol is (F6). In the other functions it is nothing at all.
    Without this, a meter in series would leave an open circuit on the made board.
  - So choosing "current" joins two nets on the board, and choosing "voltage" parts them again. The panel says which nets it joins at the moment of choosing.
  - A current meter across a supply is a short circuit, on the board too. The ERC already reports a net with two names (`multipleNames`), and the check before the run (D23) names
    the meter.
  - Resistance is measured with the circuit's supplies off, as with a real meter; the app says so when one is on.
  - Mostly nobody needs a meter in series: clicking a pin gives its current (D11), without cutting anything.
- **D5 (owner, 2026-12-30, grill Q1: "C"): the power comes from an instrument, or in through a connector.**
  - **A supply or a generator** is an instrument, and is not on the board.
  - **A connector** can be told what comes in on its pins ("pin 1: 12 V, pin 2: ground"). That is a setting of the placed part, used by the simulation only. The sheet shows the
    voltage beside the connector.
  - Two supplies of different voltages on one net: the run does not start, and both are named.
  - **The board connection symbol (MB D44) is not used for this.** The owner named the possibility and would not go for it. It is a wire between two boards of the design, and it
    simulates as one. A supply comes from outside the design.
  - The board still needs a way in for its power. When a net is fed only by an instrument and has no connector, the simulation window says so, with "Add a connector". The ERC
    keeps its error for a power input that nothing drives (F7): an instrument does not silence it.
- **D6: the wires to an instrument are ordinary wires.** The ERC gets the terminals as points where a wire may end. A pin that has only an instrument on its net is still
  reported as unconnected, because on the board it is.
- **D7: the instruments, in order:**

  | | Instruments |
  |---|---|
  | First | DC supply, multimeter, voltage probe |
  | Then | Oscilloscope (2 and 4 channels), function generator, AC and pulse source |
  | Then | Bode plotter, wattmeter |
  | Last | Logic analyser, digital clock and word generator |

  All of them are in the one pull request (§7).

- **D8: an instrument's settings are in the design; its readings are not.** Settings (time base, volts per division, frequency) are edits with undo, saved with the
  sheet. Samples stay in the tab that ran.

- **D36 (owner, 2026-12-30, grill Q6: "C - but the oscilloscope and other components that render something can render it in a bs-dock panel"): everything works on every device, and an
  instrument opens as a panel of the dock.**
  - **Double-clicking or double-tapping an instrument opens its panel,** as Multisim opens a front panel. A second time brings the open panel to the front. The panel's title is the
    instrument's designator.
  - Each instrument has a panel of its own, so two oscilloscopes can stand beside each other. The user moves, stacks, floats and sizes them as every other panel of Mercator, and on a phone the dock's
    own phone layout applies.
  - Which panels are open and where is remembered as the dock's layout is. Deleting an instrument closes its panel.
  - **Its context menu has the same** (owner: "or a context menu item"): "Open panel", with a long press on a touch screen. So does a button in its properties.
  - **With a finger the page finds both itself** (S8, the owner on their phone, 2026-12-31: "I cannot double-tap, or hold down the oscilloscope symbol to view the signals"). A phone's
    browser can't be counted on for a `dblclick`, and the menu of a hold opens only with Select armed, in the tab that edits. So two taps on an instrument within 450 ms open its window, and
    so does a hold while the circuit runs or wherever the menu can't open. The instrument is found by its place, and a press on it is never its wires', however near a finger is to them.
  - **On a phone an instrument takes half of the room when it opens** (2026-12-31). It is a tab below the drawing, across the screen, and there the windows were as high as a row of tools,
    which cut the lower part of the oscilloscope's screen off. A height that the user made larger stays.
  - The keymap decides what a double click does, as for a sheet symbol, whose double click opens its sheet (PCB §5.9 A9).
  - A closed panel stops drawing, but its instrument goes on measuring.
  - Nothing is left out on a phone: placing, wiring, operating and reading all work there. S8 measures speed and legibility.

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
  - **A potentiometer shows a slider on the sheet (owner, 2026-12-31):** it fades in under the symbol when the mouse is over it, or after a tap, and goes when the mouse has left or the user taps elsewhere. The same
    slider stands in the Simulation window.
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
  - KiCad's `Sim.*` fields in a user's own import. For the pack itself they bring next to nothing (F12). **Moved from P2 to P3** (2026-12-31): Mercator reads KiCad's symbols, not its schematics, so
    there are few of them, and until then such a part gets the proposal of D37 or the user adds its text.
- **D18: a part without a model is never silently skipped.** Before the run, a list shows those parts with three choices each: pick a generic model, add a vendor's model,
  or leave it out. The choice is kept.
- **D19: Mercator ships its own generic models,** written by us: diode, Zener, LED, NPN, PNP, N- and P-MOSFET, op-amp (ideal, and with limits), comparator, voltage
  regulator, 555, relay, transformer, potentiometer. Well-known types (1N4148, BC547) get parameters worked out from their datasheets, with the source named, as the
  footprints did (PCB D7).
- **D20: a user adds a vendor's model by file or by pasting.**
  - It reads `.model` and `.subckt`. The app proposes the pin map and the user confirms it on the drawn symbol, because a wrong order gives a wrong answer without
    an error.
  - It stays private to the user, and the app says that sharing it is subject to the vendor's terms. When sharing comes (#849), model texts need their own decision.
  - Our own reader takes SPICE's basic form first, then what S5 finds most often in the PSpice and LTspice dialects.
  - A model of a kind the engine does not have (BSIM, used for chips rather than separate parts) is refused by name.
  - An encrypted model is recognised and refused, with the reason.
- **D21: values are parsed once, in one place, in Mercator's own meaning.** "4k7", "100n", "10µF 50V", "2R2". **"1M" is a million** (E12). The engine gets plain
  numbers, never the user's text. Inside a vendor's model text SPICE's own meaning holds, where M is a thousandth. A value that cannot be read is listed with its part (D18).

- **D35 (owner, 2026-12-30, grill Q5: "Yes, I follow your suggestion. Clearly indicate that the component is parameterized and not driven by the spice model (yet)"): where a model
  comes from, and that the user sees it.**
  - **A maker's own model** is included only when the maker's terms allow it. Each has its terms read and noted, with the date, before it goes in. No terms found means no.
    - **The terms, read on 2026-12-31** on the makers' own pages, and where to ask for permission.

      | Maker | May we include its models? | Where to ask |
      |---|---|---|
      | Analog Devices (with Linear Technology) | Probably yes: "You may include copies of Analog Devices' SPICE models with any software you sell or distribute". Unchanged but for comments and names; not those of third parties, which its library has too. That a web application counts is our reading | Not needed (analog.com/en/license/spice-models.html) |
      | Texas Instruments | Only with written permission; no licence of the models themselves was found | copyrightcounsel@list.ti.com |
      | onsemi | Only with written permission | No address published; the form "Website feedback" needs no account |
      | Infineon | Unmodified and non-commercial by the website's terms, but a model's own header asks for a written agreement (seen on another site) | support@infineon.com, general |
      | STMicroelectronics | Only with written permission | support.policies@st.com |
      | Nexperia | Only with written consent | info@nexperia.com, general |
      | Vishay | Only with written permission. Its site also forbids downloading by a script | privacy@vishay.com, for questions about its terms |
      | Microchip | Only with written permission (copyright page, seen in a search result) | legal.department@microchip.com, with its form |
      | Diodes Incorporated | Only with written permission; a model's header allows copies for research and design only | legal@diodes.com |

      **The requests** (owner's approval of the text, 2026-12-31): seven emails, from the owner's address, are scheduled in their Outlook for Monday 2027-01-04 at
      9:00: Texas Instruments, STMicroelectronics, Diodes Incorporated, Infineon, Nexperia, Vishay and Microchip. Microchip's goes without its form, which asks for a postal
      address, and offers to send it. onsemi's form was submitted on 2026-12-31. Its server accepted it; the page showed no confirmation.

      So no maker's model is included yet. Those that Analog Devices made itself may be, by its licence.
  - **For the other parts, our own model** with the values of the datasheet, the datasheet named (as for footprints, PCB D7).
  - **Every simulated part says which it is,** in its properties, in the parts picker and in the list before a run:

    | Shown | Meaning |
    |---|---|
    | "Parameters from the datasheet, not the maker's SPICE model" | our model, this part's values |
    | "Generic" | our model, typical values of the family |
    | "The maker's SPICE model" | included with permission, with the maker and the terms |
    | "Your model" | uploaded by the user |

    The first two also say what they leave out, such as noise and temperature.
  - **The datasheet is a link beside that text** (owner, 2026-12-30: "Will we also be pointing to a link to the datasheet? I suggest yes"). The component already has it
    (`PcbComponent.datasheet`, PCB D19). A model of ours made from another document than that one, such as another maker's sheet for the same type, links to the document its numbers come from.
  - **A model from a datasheet ships only when it passes numbers it was not made from** (S10). A figure it misses is named in its properties. For a power MOSFET that is its switching times.
  - A part links to its maker's page, and takes the user's upload (D20).
  - **Later:** asking the makers for permission (owner: Claude writes the requests, sent from the owner's computer). A maker's answer is kept with its models. When a maker's model comes in,
    designs keep the model they have until "Update from library" (PCB D5), so no old simulation changes by itself.
- **D34 (owner, 2026-12-30, grill Q2: "C"): a chip without a model, such as a microcontroller, has pins that are set, and a flowchart.**
  - **Each pin gets a behaviour:** input, high, low, open, or a pulse with a frequency and duty cycle. High and low can be flipped while it runs, as a switch.
  - **A flowchart** adds sequences and reactions (owner's idea, grill Q3): start, set a pin, wait, wait for a pin, decision, counter, loop, PWM. A loop with a counter gives it the memory that
    a list of rules lacks. While it runs, the active block is highlighted.
  - **The editor is a component of `mintplayer-ng-bootstrap`** (owner, grill Q4: "C", a complete flowchart library at once): its issue #187. It knows nothing of circuits.
  - **The meaning is ours:** the kinds of block, the check for mistakes and the interpreter are Polyglot, in `libs/circuits/`. The chart is data and never code, so opening somebody else's design
    (#849) runs nothing of theirs.
  - This is the last step of P3, so nothing else waits for the library's release.
  - A pin drives with a voltage and a resistance of its own, taken from the net on the chip's supply pin. Without a supply the chip drives nothing.
  - The panel says that the pins are set by the user, and that the firmware does not run.

### 4.4 Correct and safe

- **D22: ground is explicit.** `SheetLabel` keeps the power port's style, and node 0 is the net with a Ground port. With several grounds (GND, AGND) the user picks the
  reference once, and the others stay separate nets. Without a ground the run does not start, and "Add ground" is offered.
- **D23: our own check before the run, in plain words.** The engine is not asked to explain it afterwards:
  - no ground; a part of the circuit without a DC path to ground (E11); voltage sources in a loop;
  - hidden power pins that are not connected; a part without a model; an unreadable value.

  Each points at its place, as the ERC's markers do.
- **D24: errors are for people.** The engine says where and why it got stuck, not only that it did: "The simulation got stuck at 3.2 ms, near net OUT", with a button "Try more tolerant
  settings". Because the engine is ours, it can name the part that kept it from converging.
- **D25: oscillators get a push.** The option "Start from zero" is on in Run, as if the power is switched on at that moment, and a small unbalance is added (E13).
- **D26: a vendor's model text is data.** The reader knows `.model`, `.subckt`, `.ends`, `.param`, `.func` and elements, and refuses every other command by name. There is nothing in
  the engine that can open a file or run a command. It runs in a worker that is ended when it stops answering, so a bad model never hangs the page.
- **D27: the app says what a simulation is not.** Once per design with a source above 50 V: a simulation says nothing about safety, isolation, heat or creepage.

### 4.5 The engine and its delivery

- **D28 (owner, 2026-12-30: "Can we write all of the code ourself?"): the engine is our own, written in Polyglot,** as the router and the checks are. E14 to E16 say it can be done.
  - **Solving:** modified nodal analysis, a sparse matrix that keeps its order between steps, Newton with limiting, and gmin and source stepping when the start is hard to find.
  - **Time:** the trapezoidal rule and Gear's, a step that follows the error, and a small step after every jump (E15).
  - **Parts:** R, C, L and coupled coils; sources, also controlled and by formula; switches; diode, bipolar transistor (Gummel-Poon), MOSFET (levels 1 and 3, and power MOSFETs), JFET.
  - **Digital:** its own small event-driven part beside the analogue one, joined at the pins. A step ends where a pin crosses its threshold (S9).
  - **Settled means the currents too** (S10): each part's current must be what the last round's slopes foretold. Voltages alone gave 58 V where 0.6 V was right.
  - **Limiting for steep controlled switches, and a ceiling on formulas** (S5). A start that Newton does not find is looked for by switching the supplies on in time, until the circuit rests.
- **D29 (owner, 2026-12-30: "publish as seperate packages, from this repository"): the engine is published from here, as separate packages.** The names are the owner's choice (grill Q7: "A"); all six were free on 2026-12-30:

  | npm | NuGet (the same source) | What |
  |---|---|---|
  | `@mintplayer/circuit-solver` | `MintPlayer.Circuits` | The engine: elements, solving, analyses |
  | `@mintplayer/circuit-spice` | `MintPlayer.Circuits.Spice` | Reads SPICE model texts and values |
  | `@mintplayer/circuit-models` | `MintPlayer.Circuits.Models` | Our generic models (D19) |

  - The models package states the lowest engine version it needs.
  - None depends on Angular or on Mercator. The npm packages have their own version from `1.0.0`; the NuGet packages follow .NET's major, as the repository's rule says.
  - The versioning engine gives them their versions. The TypeScript twins are generated and not committed.
- **D30: the app loads the engine at the first Run,** in a worker. One thread is enough, so no COOP/COEP (F9). The target is under 150 kB with gzip; S2 measures it.
- **D31 (owner, 2026-12-30: "if possible, write the bunch of the code in polyglot"): Polyglot for everything that computes; TypeScript only for what touches the browser.**

  | What | Where | In |
  |---|---|---|
  | The three packages: engine, SPICE reader, models | `libs/circuits/` (new) | Polyglot |
  | Circuit builder, checks before the run | `libs/mercator/pcb/Mercator.Pcb/pg/` | Polyglot |
  | `PcbInstrument`, `PcbSimulation` | `libs/mercator/cad/Mercator.Cad/pg/pcb/` | Polyglot |
  | What the instruments work out: RMS, the oscilloscope's trigger, minimum and maximum per pixel, the Bode plotter's gain and phase, the logic analyser's decoding | `libs/circuits/` | Polyglot |
  | The worker, the canvas, windows, front panels, commands | `libs/mercator/simulate` (new) and `V simulate/` | TypeScript |

  - The solver's numbers need a plain array of numbers (`Float64Array` in TypeScript, `double[]` in C#). Polyglot can wrap a native type like that: its conformance test
    `extern_indexer.pg` does so with `Uint8Array`. S2 measures what it gives.
  - What Polyglot lacks becomes an issue on `MintPlayer/MintPlayer.Polyglot`, one per feature, filed when it is found (owner, 2026-12-30).

- **D32: samples go into ring buffers** in the worker, reduced to a minimum and maximum per pixel for the window, so a run of an hour does not fill the memory.
- **D33: the oscilloscope draws on a canvas of our own** (F10): two or four channels, trigger, cursors, XY mode, and saving as PNG and CSV. **It draws one filled bar per column of pixels** from a pyramid of minima and maxima, not a stroked line (S6). The readings are also there as text,
  for screen readers.
  - **What the mouse takes hold of (owner, 2026-12-31):** two upright and two level cursors that read time and voltage of a chosen channel, and a ground symbol per channel in the left margin that is dragged up and
    down. Ours beside it: the trigger's level at the right, and the wheel over a scale as its knob. Over the traces the wheel goes on scrolling the window. A finger and the keyboard can do the same.
  - A ground is the setting `offset`, and the design gets it when it is let go: one undo step. Cursors are not saved.
  - A current is measured by clicking a pin (D11), so the curves in the Simulation window have the same cursors, in volt and in ampere.
  - What a scope holds ("Once", or waiting for a trigger) is a copy of its own: the engine's memory of samples is written over after about a second.

## 5. Questions for the owner

**Answered (owner, 2026-12-30):**

| Question | Answer | Recorded |
|---|---|---|
| Live or single answers first? How is it delivered? | **"Everything in one pull-request."** Live, analyses and digital come together. | §7 |
| A separate ammeter, or one multimeter? | **"As in multisim, a single component, user chooses voltage/current/resistance/... at design-time. When the simulation is running, it cannot change."** | D4 |
| Analogue before digital? | **"Yes, that can be a first seperate pull-request(s) before the simulation."** | §7, P1 and P2 |
| Our own build of ngspice, public on npm? | **"Can we write all of the code ourself? And yes, publish as seperate packages, from this repository."** Yes, we can (E14 to E16). | D28, D29 |
| Where does the power come from? (grill Q1) | **"C"**: a supply instrument, and a connector that is told what comes in. Not the board connection symbol. | D5 |
| What does a microcontroller do? (grill Q2) | **"C"**: each pin is set, and a small script adds sequences and reactions. | D34 |
| What does the script look like? (grill Q3) | **A flowchart**, with our own library in `mintplayer-ng-bootstrap`. | D34 |
| How large is the library's first version? (grill Q4) | **"C"**: complete at once, on that repository's issue #187. | D34 |
| Where do the makers' models come from? (grill Q5) | Included where the maker's terms allow it; **our own from the datasheets for the rest, clearly marked as such.** Asking the makers comes later. | D35 |
| What can a phone do? (grill Q6) | **"C"**: everything, with each instrument in a panel of the dock, opened by a double tap. | D36 |
| What are the packages called? (grill Q7) | **"A"**: three packages, named as in D29. | D29 |

## 6. Spikes

Each answers one question with numbers, before the decision it serves is built on.

| # | Question | Done when | Otherwise | Serves |
|---|---|---|---|---|
| **S1** | **From sheet to answer.** A throw-away circuit builder on `netlist()`, with the engine of P1: does a real design from the editor (hierarchy, several sheets, an IC with several gates, swapped pins, a variant with parts left out) give the right netlist? | Three designs give the right voltages at every net, and each voltage is traced back to its wire on the sheet. | Name what `designSchematic` lacks, and add it there. | D1, D16, D22 |
| **S2** | **Our own engine.** Half answered (E14 to E16). What is left: the same solver in Polyglot, with a sparse matrix, its own time steps, coils and a MOSFET. How fast is the generated TypeScript beside hand-written? How large? Does it converge on ten circuits known to be hard (a Schmitt trigger, a buck converter, a crystal oscillator)? Does a change show within 100 ms? | 66 unknowns as fast as ngspice (about 560 ms for E16's circuit), 200 unknowns usable; 9 of the 10 hard circuits run; under 150 kB gzip. | The inner loops by hand in TypeScript behind the same interface. If the hard circuits fail: ngspice in WebAssembly behind it, which §2.3 shows works. | D9, D14, D28–D32 |
| **S3** | **The instrument as an object.** Add `PcbInstrument` with two terminals: draw, move, rotate, copy, undo, save, read back, DXF and DWG export. Count the files. Does D3 hold on the sample designs, with a multimeter measuring current too, and when its function changes? | Every item works, and the D3 test passes. | A part with a `simulationOnly` flag, filtered in `designSchematic`, `pcbBom`, the annotation and the KiCad export. | D2–D6 |
| **S4** | **Which built-in parts simulate on day one?** Of the KiCad and LibrePCB packs: how many are R, C or L with a readable value, and how many fit a generic model through the symbol they derive from and their pin names? (`Sim.*` is answered: 75, F12.) | A table per family; the 100 most used parts each have a model or a reason why not. | Generic models by hand for the top 100. | D16–D19 |
| **S5** | **Vendors' models.** 20 real ones (op-amps, MOSFETs, regulators, PSpice and LTspice dialect) downloaded by hand from the vendors' sites, kept out of the repository: which statements and kinds of part do they use, and how many load and converge in our engine? Is the proposed pin map right? | At least 15 of 20 run; each failure has a message a user understands. | Say which dialects work, and refuse the rest by name. | D20, D24, D26 |
| **S6** | **The oscilloscope's drawing.** 4 channels of 1 million samples: zoom, trigger, and 60 frames a second while it runs; the editor beside it stays as fast as before. | 60 frames a second on desktop, 30 on a phone. | WebGL2, as for the drawing itself. | D32, D33 |
| **S7** | **Is it right?** 15 circuits with an answer from theory: divider, RC, RLC resonance, rectifier, Zener, common emitter, op-amp gain and bandwidth, 555, astable, buck converter, and so on. | Within 1 % for passive circuits and 5 % for the others, and within 1 % of ngspice's recorded answers, or a written reason. They stay as tests. | Correct our models; correct the time step chosen. | D9, D19, D25 |
| **S8** | **On a phone.** Run, turn a potentiometer and read the oscilloscope at 390 px, on the owner's phone. Speed and battery over 10 minutes, with the schematic and an oscilloscope's panel in the dock's phone layout. | The owner finds it usable. | A calmer pace and fewer points on phones; nothing is taken away (D36). | D36 |
| **S9** | **Digital.** Our event-driven part beside the analogue one: a 74HC00, a flip-flop and a counter with an analogue RC on the clock. The size and speed it costs. | A 4-bit counter runs at 1 kHz, faster than half of real time. | Logic as analogue switches, for small circuits. | P3, step 5 |
| **S10** | **Models from datasheets** (owner, 2026-12-30: "can't we just download the datasheet here, and read the numbers?"). Read 20 datasheets over the families, also a DC-DC module, a switching regulator, an isolator and a FET driver. Is every number the model needs in the document? Does the model then give the datasheet's own typical figures, in the circuit the datasheet names? | 18 of 20 have what is needed; the model is within 10 % of the typical figures, and a wrong reading is caught by that check. | The part keeps its family's generic values, marked "Generic". | D19, D35 |

**When** (owner, 2026-12-30): **the spikes come first,** before P1: S2, S4, S5, S10, S9, S3, S1 and S6, all run on 2026-12-30. S1 uses the engine of S2. S8 needs a page on the owner's phone and follows S6.
S7 grows with P1, because it becomes its tests.

### 6.1 Results

**S2, our own engine (2026-12-30): yes.** Written in Polyglot, run as its generated TypeScript in Node, beside ngspice at the same largest step. The code is in
`apps/Mercator/spikes/simulation-s2`. All times were measured once.

| Hard circuit | Own | ngspice | Own / ngspice, ms |
|---|---|---|---|
| Schmitt trigger, two transistors | 1.003 to 5.000 V | 0.958 to 5.106 V, with spikes at the edges | 30 / 68 |
| Astable multivibrator | 1,467 Hz | 1,466 Hz | 28 / 226 |
| Buck converter, MOSFET and diode | mean 4.592 V | mean 4.595 V | 322 / 716 |
| Crystal oscillator, 1 MHz, Q 10,000 | 999.6 kHz | 999.6 kHz | 44 / 248 |
| CMOS ring oscillator, 11 stages | 80.7 MHz | 80.4 MHz | 42 / 76 |
| Mains supply: transformer, bridge, Zener | mean 15.55 V | mean 15.55 V | 13 / 38 |
| Voltage multiplier, 6 stages | mean 90.23 V | mean 90.23 V | 129 / 376 |
| Audio amplifier, push-pull with feedback | ±4.999 V | ±5.000 V | 6 / 49 |
| Op-amp square wave generator | 459 Hz, **reaches −5.40 V of ±5** | 456 Hz, −5.01 V | 3 / 18 |
| Flyback converter: switch, coupled coils, clamp | mean 6.766 V | mean 6.782 V | 255 / 520 |

- **All ten run.** The asked number was nine.
- **Larger circuits:** 65 unknowns 331 ms (ngspice 658), 200 unknowns 796 ms (1,455), 395 unknowns 2.5 s (3.2 s), for 100 ms of circuit time in steps of 10 µs. The sparse matrix cured E16.
- **Choosing the elimination order is slow for large circuits:** 0.9 s of those 2.5 s at 395 unknowns. It works on a full matrix; P1 needs a sparse way.
- **A change while running** is now right to 0.01 mV (E15's error is gone): a small step follows every jump.
- **Size:** 6.9 kB with gzip, not minified, without the SPICE reader, the models and AC analysis. The limit of 150 kB is far away.
- **Polyglot** wrote it without a missing feature. `Float64Array` through an `extern class` works.
- **To change in P1:**
  - The trapezoidal rule rings after an edge much faster than the step: the generator's 0.4 V too much. Gear's second-order method beside it, chosen where ringing shows.
  - About one step in five is refused in the switching supplies. A better guess of the next step saves time. (Dropped by the owner, 2027-01-01: it is about speed alone. A circuit that is too slow in practice is looked at then.)
- **Not shown yet:** charge inside transistors and diodes (the capacitors stood outside them), MOSFET level 3 and power MOSFETs, vendors' models (S5), and AC analysis. In .NET it was not run.

**S4, which parts get a model by themselves (2026-12-30): the common ones, from few drawings.** Of the 22,937 symbols of KiCad 10.0.9, by library, prefix and pin names:

| Family | Symbols | Drawn symbols they come from |
|---|---|---|
| Set pins (microcontrollers, modules; D34) | 5,923 | 2,962 |
| Linear regulators and references | 1,985 | 372 |
| Not simulated (connectors and so on) | 1,808 | 1,574 |
| Logic | 787 | 530 |
| Diodes | 667 | 170 |
| MOSFETs | 589 | 141 |
| Switches, potentiometers, relays, transformers, crystals | 555 | 301 |
| Op-amps | 436 | 135 |
| Bipolar transistors | 323 | 127 |
| Comparators; R, C, L | 102 | 82 |
| **No family** | **9,762 (43 %)** | |

- The largest groups without a family are DC-DC converters (1,174 isolated ones), switching regulators (1,074), and isolators (432).
- **A family gives the kind of model, not the part's values.** Those come from the datasheet, part by part (D35). Diodes, transistors, op-amps, comparators and regulators are about 4,000 symbols, so
  the values start with the most used ones and grow.
- The count is a first sorting by name. Nobody has checked the pin maps, and LibrePCB's library was not counted.

**The datasheets behind the parts (2026-12-30).** The symbols name their datasheet, so the documents need not be searched for:

| Group | Symbols | Different documents |
|---|---|---|
| Diodes | 982 | 378 |
| Transistors, MOSFETs | 1,079 | 765 |
| Op-amps, comparators | 497 | 232 |
| Linear regulators, references | 1,985 | 276 |
| Switching regulators | 1,074 | 313 |
| DC-DC and AC-DC modules | 1,597 | 177 |
| Isolators; FET drivers | 667 | 273 |
| **Together** | **7,881** | **2,414** |

- So the 43 % without a family is mostly a lack of **kinds of model**, not of numbers. Four more kinds cover its largest groups: a converter module, a switching regulator averaged over its cycles, an isolator
  and a FET driver.
- One document of each of the 16 largest sites was asked for: 8 gave a PDF. Nexperia and Toshiba refused a script, three did not answer in time, two links were dead, and one only led elsewhere.
- **We take numbers from a datasheet, and never the document, its text or its graphs.** The part links to the maker's page. A site that refuses scripts is not worked around: the owner downloads those by hand.
- **Every model is checked by simulating the datasheet's own test circuit,** so a number read wrongly shows.

**S5, makers' models (2026-12-30): 18 of 20 run in our engine.** Twenty models of TI, onsemi and Vishay, up to 139 unknowns each, in a circuit whose answer is known. The code is in
`apps/Mercator/spikes/simulation-s2`; the models are not in the repository.

| | Models |
|---|---|
| **Right answer (17)** | 1N4148 (two makers), 2N3904, BSS138, 2N7002, IRF540, Si2302, TL072, OPA2134, LM393, LM317 (5.006 V), TL431 (two versions: 2.495 and 2.497 V), LM2596 (4.98 to 5.00 V), UCC27517, SN74HC00, 4N35 |
| **Right after a wrong start (1)** | LM358: its resting point is not found, and its first microseconds are wrong |
| **No (2)** | FQD30N06: MOSFET level 7 (BSIM3), refused by name. TPS54331: gets stuck during its soft start |

- **Beside ngspice** (the npm build, without its PSpice setting): six give its answer to four digits, except an op-amp's edge (4.9981 against 4.9977 V). It crashed, hung or refused most of the others, so
  those are checked against the datasheet only.
- **What the reader needed:** sub-circuits with parameters, formulas with `IF`, `LIMIT` and `TABLE`, `POLY`, voltage-controlled switches, a delay line, and charge inside diodes, transistors and MOSFETs (levels 1 and
  3). That charge was one of S2's gaps. No LAPLACE, and no nested definitions, in these twenty.
- **Speed:** a small part answers in 10 to 70 ms. A whole switching regulator is slow: 3 ms of the LM2596 took 28 s. So live simulation wants our averaged kind, not the maker's model.
- **Encrypted** versions exist for four of these parts. They were set aside by hand; the reader recognises them since P1 (D20).
- **Terms, from the files' own headers only:** none gives permission to pass it on, and one of onsemi's forbids commercial use or resale without another company's licence. So nothing is included for now
  (D35). The makers' legal pages were read on 2026-12-31 (D35).
- **Not covered:** Infineon, Nexperia, Diodes, Microchip, ST and Analog Devices refused a script or did not answer. The LTspice dialect was not met. The reader is JavaScript; in P1 it is written in Polyglot.

**S10, models from datasheets (2026-12-30): useful, but the target is missed.** 17 parts instead of 20 had a readable sheet (no DC-DC module, no P-channel MOSFET, no digital isolator). One rule per kind of
part makes the model from the tables. Some numbers were held back, and the finished model was asked for them.

| | Right |
|---|---|
| Numbers the model was made from | 31 of 31 |
| **Numbers it had never seen** | **35 of 44** (30 before the rules were corrected once, after seeing the first round) |
| Parts with everything right | 12 of 17 |

"Right" is within 10 % of a typical figure, or inside the limits where the sheet gives only those.

- **Wholly right:** 1N4148, 1N4007, 1N5819, 1N4733A, 2N3904, LM358, TL072, LM393B, MC7805, LM317, 4N35, and **the LM2596 averaged from nothing but its table:** efficiency 80.6, 79.9 and 91.3 % where
  the sheet says 80, 73 and 90 % (the coil's resistance and the diode were our choice).
- **Not:**
  - IRF540: rise 18 ns for 44, turn-off delay 98 for 53, fall 19 for 43, gate charge 96 nC for at most 72. The gate's charge needs more than three capacitances.
  - TC4427: edges of 15 to 16 ns for 19, at a load the text does not give (1 nF assumed).
  - 2N7002 at 5 V: 2.05 ohm for 1.7. BC547B: saturation 71 mV for 90. TIP120: saturation 2.05 V for at most 2.0.
- **What a table often lacks:** typical values, the recovery time, the Early voltage, and all that is only a graph. The family's usual value fills in, and the part says so (D35).
- **Reading:** text from a PDF loses µ and Ω and mixes up columns. No page was looked at as a picture. A number read wrongly shows only when the check covers it, so a person confirms each part's numbers.
- **It found a fault in our engine** that S2 had not: see D28, "Settled means the currents too".

**S9, digital (2026-12-30): yes.** An event-driven part in Polyglot beside the analogue one.

- **An RC clock through a Schmitt inverter** runs at 1,699.9 Hz with steps of 10 µs, and 1,701.7 Hz with 100 µs. Theory with the pin's own 50 ohm: about 1,700.8 Hz.
- **Counters of 4 and 16 bits** on that clock skip no value.
- **Faster than real time:** 500 ms of circuit took 363 ms with 4 bits and 446 ms with 16 (159 ms at 100 µs steps).
- **Logic alone:** 1,000 inverters made 2.0 million events in 1.2 s. Each event still forced an analogue step. In P1, an event that touches no pin does not.
- A 74HC00 and a flip-flop by the datasheet's own times were not tried.

**S3, the instrument as an object (2026-12-30): yes, for the model and the files.** On a copy of the sources, with Mercator's own code for the netlist, checks, parts list, board and KiCad export.

- **D3 holds.** Three designs with a voltmeter, a supply and an oscilloscope wired in: nets, checks, parts list, tray, the board's pads and the KiCad board are the same.
- **D4 holds.** A current meter in series: the same. Set to voltage, the board has one net more; set back, the same again. Moved 20 mm its wires follow, and undo restores it.
- **The trap is real:** without counting the meter as a wire, the net is cut, and the pads and the checks change.
- **DXF and DWG** bring the instruments back whole. A Mercator of before reads such a file with the instruments as plain lines, circles and text.
- **A tab that still runs the old version refuses the live design** with a clear error ("a migration is missing"). It does not damage it.
- **Nine source files, 26 places.** The golden file and the translations come on top.
- **Not covered:** the drawing tool, the properties panel, copying, and the files for the maker.

**S1, from sheet to answer (2026-12-30): yes, on one design.** Two sheets, a global label between them, both halves of an LM358 on different sheets, power symbols, a supply and a voltmeter as instruments.

- Every net gives what was worked out by hand (4.4999 for 4.5 V, 3.3749 for 3.375 V), and each voltage is traced back to its wires on the sheets. The voltmeter reads the output's 3.3749 V.
- `designSchematic` needed two things: the instruments' terminals as pins, and which labels are a ground (D22).
- The value parser read 21 of 21 samples, among them "4k7", "10µF 50V", "1M", and "BC547" as no value.
- **Not covered:** a sheet inside a sheet, swapped pins, a variant with parts left out. P3's first step covers them (§8.3): the netlist solves the first two, and a part that the variant does not have is left out.

**S6, the oscilloscope (2026-12-30): yes, with bars.** Four channels of a million samples at unequal times, new ones coming in, the window going from 1 ms to everything. On the owner's laptop (Iris Xe):

| Canvas | Stroked line | One bar per column |
|---|---|---|
| 1,200 × 600 | 33 ms a frame | **8.3 ms** (2 of 402 frames over 25 ms) |
| 2,400 × 1,200 | 50 ms | 16.8 ms (18 of 192 over 25 ms) |

- The minima and maxima from the pyramid equal those of every sample, 300 of 300 times.
- On a sharp screen the bars can be one CSS pixel wide, which halves the work.
- **Not covered:** the trigger, and whether the editor beside it stays as fast.

## 7. Pull requests

| | What | Spikes | Size | Pull request |
|---|---|---|---|---|
| **P1** | **The engine,** as the three packages of D29: solving, analogue parts, operating point, transient, AC and DC sweep, changing while running, the SPICE reader and the value parser. Proved on the reference circuits. Nothing changes in Mercator | S2, S5, S7 | L | its own, first |
| **P2** | **The analogue parts in Mercator:** `PcbSimulation` on components and placed parts with its pin map, the generic models on the packs' families, a vendor's model added by the user, the ground's identity (D22). A part's properties show its model | S4 | L | its own, second |
| **P3** | **The simulation, all of it** | S1, S3, S6, S8, S9 | XL | **#964, one pull request** |

**P3's steps,** each finished and tried before the next, all in #964:

1. `PcbInstrument`, the multimeter and the DC supply, the circuit builder, the checks before the run, and the operating point on the sheet.
2. Live: run, stop and pace; oscilloscope and generators; switches, buttons and potentiometers; click to measure.
3. Analyses: Bode plotter, wattmeter, AC and DC sweeps.
4. Current and voltage shown on the wires.
5. Digital: logic parts, logic analyser, clock and word generator.
6. The flowchart of a chip's pins (D34), when the library is released.
7. The guide's chapter, and "no simulation" corrected in the PCB PRDs.

#964 is rebased onto master when P1 and P2 are in it. It is long-lived, so it is rebased often.

**Every pull request ends with:** translations (en, nl, fr), the model and security synchronize where the model changed, the E2E for its scenarios, a check by hand on a desktop
and at 390 px, and a chapter in `docs/guide-mercator-pcb.md`. No tests run on the owner's machine; the pull request's checks are the test run.

**Later, if wanted:** sweeping a value over a range, tolerances (Monte Carlo), noise, Fourier, and exporting the SPICE netlist.

## 8. Plan

- [x] Research by three agents, and the experiments of §2.3 (2026-12-30).
- [x] This file.
- [x] The owner's answers of 2026-12-30, in §4 and §5. The test solver (E14 to E16).
- [x] The spikes, before P1:
  - [x] S2, our own engine. [x] S4, the families of parts.
  - [x] S5, vendors' models. [x] S10, datasheets (target missed). [x] S9, digital. [x] S6, the oscilloscope.
  - [x] S3, the instrument: model and files. [x] S1, from sheet to answer: one design of three. What they did not cover is P3's first step.
  - [x] S8, the phone. The owner tried it on 2026-12-31: an oscilloscope's window could not be opened with a finger. That is fixed (D36) and live since the same day (#969), and the owner tried it again in their Android browser: "It works perfectly fine now". With that the owner called the test finished (2027-01-01). Speed and battery over 10 minutes were not measured: what turns out slow or hard to read is an ordinary bug.
- [x] P1, the engine (#966, merged 2026-12-31):
  - [x] What S2 left: Gear's method, a sparse way to choose the order, charge inside the parts, and a run in .NET.
  - [x] What S5 and S10 found (D28): the check on currents, limiting for switches, a start that finds the LM358's resting point, the TPS54331. [x] What S9 found: digital events without an analogue step.
  - [x] A better rule for a power MOSFET's gate charge.
  - [x] What a new npm and NuGet package needs for its first publication from this repository (README, "Publishing a new package").
  - [x] The parts of D28, compared with theory and ngspice (§8.1). [x] Those comparisons as tests, with ngspice's answers recorded as data.
  - [x] AC and DC sweep.
  - [x] The value parser (D21) and the SPICE reader; S5.
  - [x] The generic models (D19).
- [x] P2, the analogue parts (steps in §8.2):
  - [x] `SheetLabel` keeps the power port's style (D22).
  - [x] `PcbSimulation` on the component and on the library's `PcbComponent`. The packs and a migration are not needed (D37).
  - [x] The model in the part's properties, the pin map, and adding a vendor's model: tried by hand on a desktop and at 390 px (§8.2, steps 5 to 7).
  - [x] Its pull request: #967, merged 2026-12-31.
- [x] Read and note the terms (D35, 2026-12-31) of Analog Devices, Texas Instruments, onsemi, Infineon, STMicroelectronics, Nexperia, Vishay, Microchip and Diodes Incorporated (D35).
- [x] With the owner: the requests to the makers whose terms do not allow it. Seven are scheduled for 2027-01-04, and onsemi's form is submitted (D35). The asking is this plan's part
  (owner, 2027-01-01): a maker's yes makes adding its models a task of its own, and until then its models stay out.
- [x] **The instruments' readings beside theory and ngspice** (2026-12-31, [mercator_simulation_comparison.md](mercator_simulation_comparison.md)): twelve circuits, with the
  multimeter, wattmeter, Bode plotter, oscilloscope and logic analyser. The largest difference is under 0.25 %.
- [x] **A comparison with Multisim** (owner, 2026-12-31: "I still want to do the multisim comparison, but later"), with a trial of 7 days: not done here, but moved to issue #971
  (owner, 2027-01-01).
  - Its terms, read on 2026-12-31: a trial is "for internal evaluation purposes only", and its results or "other performance data" may not be disclosed without NI's
    written approval. So Multisim's numbers can't stand in this public repository.
  - So its numbers stay with the owner, unless NI allows it in writing. The twelve circuits above are ready to be drawn there.
- [x] P3, the simulation: the seven steps of §7 (§8.3). Its pull request is #964.
  - [x] Moved here from P2: KiCad's `Sim.*` fields in a user's own import (D17).

### 8.1 P1, as far as it is

Branch `feat/circuit-engine`, from master, in the working copy `C:\Repos\a\MintPlayer.Spark`. It is pushed, and its pull request opened, only when P1 is finished.

- **The solver** (`libs/circuits/solver`, `@mintplayer/circuit-solver` and `MintPlayer.Circuits`) is a Polyglot library since 0.13.3 (Polyglot #129 to #131, #132): another `.pg` package imports its
  classes by name and gets no copy. It has every analogue part and analysis of D28. Modules: `arrays`, `matrix`, `engine`, `passive`, `waves`, `sources`, `formulas`, `links` (switch, delay line),
  `semiconductors`, `fets`, `sweeps`, `logic`. The JavaScript of all three packages is 47 kB with gzip (D30: at most 150).
- **Logic** (`logic`): gates and flip-flops change at events beside the analogue engine. An input pin reads its node through two thresholds; an output drives it from the chip's own supply, and drives
  nothing without one. An event that reaches no pin costs no analogue step. An RC clock gives 1700.7 Hz (theory 1700.8); a thousand inverters make two million events in 0.35 s.
- **The reader** (`libs/circuits/spice`, `@mintplayer/circuit-spice` and `MintPlayer.Circuits.Spice`) is written (D20, D26), with the value parser of D21 (`values`). Modules: `problems`, `values`,
  `expressions`, `library` (the text taken apart), `frames` (sub-circuits in one another), `elements`, `circuit`. `circuit.problems` names what it could not make, as a kind and a subject without a
  sentence: Mercator says it in its own languages. A line that is named there is not in the circuit.
- **The models** (`libs/circuits/models`, `@mintplayer/circuit-models` and `MintPlayer.Circuits.Models`) are written (D19, D35): 17 parts with their datasheet's numbers and link, and 18 generic ones,
  among them the 555, relay, transformer and potentiometer. A rule for each kind of part (`sheets`) turns numbers into a SPICE sub-circuit, so a user can read what is simulated; `catalog` lists the
  parts. A part names the figures of its sheet that it does not give (`misses`).
- **A circuit starts in one of three ways,** and `Engine.start` says which: at rest; at rest after its supplies were switched on (the LM358); or from nothing with the power going on, when it never rests
  (a switching regulator with its clock). The app must show the last one, because its first microseconds are a start and not a steady state.
- **Choices made on the way:**
  - The AC sweep asks nothing of a part. Every charge adds its capacitance times the slope of the rule in use, so the equations at two slopes tell the conductances from the capacitances. Only a
    source and a delay line add something of their own.
  - A formula is a tree of data. Its value goes up and its slopes come down exactly, in one pass each.
  - A MOSFET of level 3 follows the published model, which ngspice calls `badmos3`; its default is a corrected version that differs up to 15 % just past saturation. PSpice's models mean the published one.
  - The diode's IKF and ISR are PSpice's formulas, not ngspice's, for the same reason.
- **Measured (2026-12-31, TypeScript):**

  | What | Beside | Worst |
  |---|---|---|
  | RC, resonance with Q 100, transformer, delay line, switch, formulas' slopes, DC sweep | theory | 0.01 % |
  | Currents of JFET, MOSFET levels 1 and 3, Zener, transistor with VAR and IKF | ngspice | 0.001 % |
  | Switching of diode, transistor, JFET, MOSFET, a line that reflects | ngspice | 0.13 % of the span; 0.1 ns |
  | The ten hard circuits of S2 | before the rewrite | the same answers |

  In .NET it compiles, the README's examples give the right answer, and the OPA2134's model gives the same as in TypeScript. The shared tests are to prove the rest.
- **S5's twenty makers' models on the new packages: 19 right** (S5: 17). The last one is the FQD30N06, which is BSIM and refused by name. The LM358 rests properly in 0.2 s. The LM2596 takes 14 to 17 s for
  its 3 ms, about half of what it took. The TPS54331 gives 3.316 V after 48 s of work. It got stuck because the engine wanted a current more exactly than rounding allows beside a large
  capacitor's in a step of 10⁻¹⁴ s.
- **S10's numbers on the new models: 38 of 41 held-back figures right** (S10: 35 of 44; three of those now go into the models). The IRF540's gate charge is 57 nC (it was 96; at most 72) and its turn-off
  delay 53 ns (53), because the gate layer now stops at the oxide's capacitance as in LTspice's VDMOS. Its rise and fall stay wrong (18 and 19 ns for 44 and 43), and the TC4427's rise is 16.9 ns for 19. Where a
  sheet gives only the most gate charge, 0.7 of it counts as usual. That is an assumption, not a figure of the sheet.
- **C# and JavaScript make the same models:** all 581 numbers of the 35 parts agree to 14 digits.
- **`.ic` is refused by name,** as D26 has it, and two of the regulators use it to set a latch. Both are right without it.
- **Texts that mean harm** (a hundred thousand brackets, functions or sub-circuits that double forty times) end within 0.3 s at a limit.
- **Next, in this order:**
  1. ~~The SPICE reader, and the value parser of D21.~~ Done 2026-12-31.
  2. ~~The models, and a better rule for a power MOSFET's gate charge.~~ Done 2026-12-31.
  3. ~~S10's 58 V case on the new engine (right: 0.6 V), and what stopped the TPS54331.~~ Done 2026-12-31.
  4. ~~The tests in both languages on shared data, the registration in the workspace and the publishing.~~ Written 2026-12-31. The tests compile, but have not run on the owner's machine: the pull
     request's checks run them. Then push and open the pull request.
- **The shared data** is in `libs/circuits/fixtures`: `circuits.json` (26 circuits; `record.mjs` works out the theory and records ngspice), `parts.json` (67 figures of the 35 parts) and `texts.json` (values,
  formulas, refusals). A script of its own compared the TypeScript with all of it: 246 numbers, all within their range.
- **The LM393B's 300 ns** is what its falling output gives, and that went into the model. Its rising output takes 268 ns. Our notes on the sheet name one figure and no edge.
- **P1's pull request is #966.** Its first run had the circuit tests of both languages green: 74 in C#, 197 in TypeScript.
- **The registries were set up on 2026-12-31.** The three npm packages were published by hand as `0.0.1`, and each has a trusted publisher; nuget.org's policy has `MintPlayer.Circuits*`. npm wants the
  first publish from CI before 2027-01-02 12:45 UTC, or the three publishers have to be set up again. The steps are in the README of #966, under "Publishing a new package".
- **Released on 2026-12-31** by the two release lines, from CI: the three npm packages as 1.0.0, the three NuGet packages as 11.0.0. All six were seen on their registries, so the date above is met.
- **Beside it:** the other six Polyglot projects of the repository moved from 0.12.0 to 0.13.3 in a pull request of their own. Their TypeScript came out the same, byte for byte.
- **The flowchart editor of D34 is released:** `@mintplayer/ng-bootstrap/flowchart` in 22.45.0 (its #187). By its types it has what D34 needs: kinds of our own, marks for the active block and for
  mistakes, view-only, undo, loops, rules for connections, and a document that is plain JSON. P3 uses it in Mercator (§8.3).

### 8.2 P2, the design and its steps

Everything is built through nx (`npx nx build <project> --output-style=static`), as the owner asked on 2026-12-31.

Branch `feat/mercator-simulation-parts`, from master, in the working copy `C:\Repos\a\MintPlayer.Spark`. It is pushed, and its pull request opened, only when P2 is finished.

- **D37: a family's model is proposed by a rule, and written into the design.** The rule gets a component's prefix, name and pins (gate, number, name, kind) and answers a model with its pin map, or
  nothing. It knows nothing of Mercator, so it is a module of `@mintplayer/circuit-models` (Polyglot).
  - The packs are not rebuilt and no document is migrated: a part placed before P2 gets its proposal when its model is first asked for.
  - What was proposed is then stored with the design's copy of the component (D16). A better rule or a better model later changes no old simulation by itself (D35).
  - A name the catalogue knows (1N4148) gets the datasheet's model; another part of a known family gets the generic one; a part with pins the rule does not understand gets none (D18). It never
    guesses a pin: a wrong order gives a wrong answer without an error (D20).
- **What is stored** (`pcb.pg`): `PcbSimulation` on `PcbComponent`, and on `PcbPart` where a placed part differs: a kind, parameters, the name of a model text, where the model comes from (D35), and a row
  for each pin (gate, pin number, model node). The model texts stand once in the design (D16). The library's `PcbComponent` has the same, for a model the user added.
- **Looked like a mistake, and was none:** a port made where a net is cut between two boards has the ground glyph by default. It never applies to a supply: a net with a power port counts as a supply, and
  no route cuts one. A test holds that a split leaves power ports alone.
- **Where the code goes** (two read-only investigations, 2026-12-31; read, not tried):
  - **Server** (step 4): `PcbComponent.cs`, one Model JSON per row type, `modelHashes.json`, `translations.json` (en, fr and nl by hand), `PcbComponentTests`, the allow-list of `HiddenAttributesStayProtectedTests` for a
    field that is on no form, and "Download my data", which names its fields by hand (`MercatorAccountHooks.cs:332`). Regenerate with `dotnet run --spark-synchronize-model` in `apps/Mercator/Mercator`.
  - No migration: a missing `Simulation` reads as null. A new component's form sends an empty object, so an empty kind counts as none.
  - `PinPads` has no limit on its length, and Spark's `maxLength` does not see nested values: the limits for a model text are checked in `PcbComponentActions.OnBeforeSaveAsync`.
  - **The design** (step 3): the schema file `libs/mercator/cad/conformance/records-schema.golden.txt` is a plain list in the order of the names; `records.test.ts` writes it with
    `SPARK_UPDATE_GOLDEN`, and it can be extended by hand.
  - **A design's header is not saved whole,** as an earlier version of this list feared: each net, component, implementation and board is a record of its own (`pcb-records.ts`). The model texts are a fifth kind,
    `models`, with keys that start with `1F5`. So a text of 200 kB goes over the line only when that text changes. The record schema stays at 6: a tab that still runs an older version refuses the new
    class, and changes nothing.
  - **Properties** (step 5): a row is `PCB_PART_ROWS` in `properties-pcb.ts` with an attribute in `MercatorShape.json`; a button goes in `properties-panel.component.html`, as `pointSymbol` has it.
  - **Dialog** (step 6): CHOOSEFOOTPRINT is the example, from the context menu to `pcb-footprint-dialog.component.ts`. The drawn symbol is `app-part-preview`, whose `marked` lights a pin; `packSymbol` in
    `pcb-kicad.ts` turns a placed part's block into what it takes. The change goes as the op `parameters` does (`pcb-modify.ts:499`), which changes every gate of a part in one undo step.
  - Mercator has no translations golden; `text-keys.spec.ts` fails on a key without a language.

Steps:

1. [x] D22: the netlist says which nets are ground, from the port's glyph and never from the name.
2. [x] The rule of D37: `propose` in `proposal.pg` of `@mintplayer/circuit-models`, with 65 parts as test data for both languages (`libs/circuits/fixtures/proposals.json`). `sheetFor` gives the model
   by its name and settings.
   - Tried on 6,088 symbols of KiCad's (0.6 s). A model for all plain diodes, Schottky, Zener, LED, bridges, NPN, PNP, MOSFETs, op-amps, regulators, optocouplers and 555s; none for what it can't tell.
   - **It refuses on purpose:** a fixed LM2596 (its feedback has another reference than the adjustable one's), a comparator that drives its output both ways, an adjustable regulator with a ground pin (the
     reference differs per part), negative regulators, latching relays, AC optocouplers, JFETs, Darlingtons other than the TIP120, digital transistors, and a transistor whose text does not say NPN or PNP
     (KiCad's BD137 to BD140).
   - Not simulated pins, such as a regulator's enable, are listed in `idle`, for the window to say.
   - LibrePCB's own pin names are not tried yet: only the usual ones are in.
3. [x] `PcbSimulation` in the design:
   - [x] The classes (`PcbSimulation`, `PcbModelPin`, `PcbModelText`), the records, and DXF and DWG, with their tests.
   - [x] Proposing when a part is placed, copying at PLACE, at ADDUNIT and at "Update from library". An update keeps a model the user chose, unless the library's component has one.
   - [x] A board cut and a split keep them: a test is written (`pcb-simulation.spec.ts`).
4. [x] The library's component on the server. **It is one text, not rows:** `PcbComponent.Simulation` holds the model as JSON, on no form and in no list. `PcbSimulationText` refuses anything that is not
   exactly what the window writes, and a model text over 200,000 signs. Rows would have been four nested types that nobody edits as rows.
5. [x] The Properties window: the model, where it comes from, the datasheet's link, what it misses and which pins do nothing (`app-pcb-model-facts`).
6. [x] The window SIMULATIONMODEL (also in a part's menu and the toolbar).
   - It picks what Mercator proposes, nothing, a simple part, one of our 39 models, or a SPICE text that is pasted or opened.
   - A text is read in the worker. `Library.offers` lists its models, and `problemsOf` (`offers.pg`) tries the one that was picked: what the engine can't run is refused by name.
   - `fitNodes` (`proposal.pg`) proposes the pins: by the rule, by the names of the nodes read as pins, by equal names, or by the usual order ("1 2 3 4 5" of an op-amp). Ten cases for both languages in
     `fits.json`. The order counts only for a maker's text, never for our own models.
   - The rows are per node, as a pin can be on two nodes (the common pin of two diodes) and a node can have two pins (a MOSFET's drain). The pin of the row in use is marked on the symbol.
   - The choice is for all parts of the component, or for the selected ones only. "Save to library" takes the first along.
   - **Found by hand, and fixed** (2026-12-31, an imported EAGLE design with an LM358, two MOSFETs, a Zener and an ATtiny85):
     - EAGLE's pins have no number of their own but their name, so the "+" of an LM358's two gates counted as one pin and the second op-amp was lost. A pin is now known by its gate as well
       where its number is its name (`ComponentPin.id`).
     - A stray `.include` in a library file refused every model in it. It is now a warning, and only what the picked model itself misses refuses it.
     - EAGLE's `!RST!` and `GND@2` are read as "rst" and "gnd".
   - Seen to work: the proposal per part with its datasheet, the refusals, the pins marked on the symbol, the choice after a reload, undo, and the window at 390 px.
7. [x] Finish:
   - [x] Translations (en, nl, fr), the E2E (its "Save to library" step is `PCBSAVELIB`), the guide's chapter, the check by hand.
   - [x] The pull request. CI's first run found four mistakes in the tests and none in the app.

### 8.3 P3, the first step in detail

Written 2026-12-31 from the code, not tried. The step is done when the S1 circuit (a divider, a follower with half an LM358, a supply and a voltmeter) is drawn in Mercator, "Operating point" puts the right
voltages on the sheet, and the board is the same as without the instruments.

**Settle first, because more is built on it:**

- [x] **Model names of two texts can clash.** A `Netlist` of the SPICE package takes one `Library`, and two makers' texts may each have a `.model d1`. Joining the texts would give a part the other maker's model
  without an error. So `placeOffer` (`offers.pg` of `@mintplayer/circuit-spice`) places a part with the library of its own text, and looks up every name in that one alone. Tried with two texts that
  share a sub-circuit's and a parameter's name: 3 V, where a mix gives 2 V. What a part misses is named with the part's own name in front.
- [x] **Where the builder lives:** a Polyglot project of its own, `libs/mercator/simulation`, on top of the three circuit packages. It gets plain lists (parts with model and pins, nets, instruments) and knows no
  drawing, so it is tested without one. `pcb-simulation.ts` in `@mintplayer/mercator-snap` fills those lists from the design.

**Then, in this order:**

1. [x] The builder: parts, nets and the ground (`SchematicNet.ground`) become a circuit, with the way back: which node is which net, which element is which part's pin.
   - [x] **From plain lists to a circuit** (`builder.pg`: `build(plan)` gives a `Built`). Tried with S1's divider and follower: 4.50 V, and the currents into the pins add up to what the supply delivers.
     - Every pin's current can be asked for: each pin gets a wire of a micro-ohm whose current is a variable. That costs two variables a pin, so `plan.currents` can turn it off.
     - What cannot be placed is in `flaws`, with its part: no model, an unreadable value, a missing setting, a node without a pin, or something in the SPICE text.
     - A capacitor of "100" or a coil of "10" without a unit is unreadable: nobody means a hundred farad.
     - A switch stands open, or on the first of its two contacts, unless its setting `closed` is 1.
     - A resistance is not measured yet: that needs the supplies off (D4), and comes with the multimeter in step 3.
     - **A mistake of P2 found here:** the window for a model named the nodes of a change-over switch otherwise than the proposal did, so a proposed one showed the wrong pins. Fixed; the builder reads both.
   - [x] **From the design to those lists** (`simulationPlan` in `pcb-simulation-plan.ts`). Its numbers are the schematic's own: a net's place in the netlist, `SheetPin.id`, `PcbPart.id`.
     - **A unit of which nothing is connected is left out, and named in `unwired`.** An unused half of an LM358 is on many sheets, and with its inputs in the air the whole circuit had no answer.
       The page must show `unwired` with the list of D18 (step 6).
     - One input in the air has the same effect. The check of step 2 names it before the run.
     - With several grounds and none chosen, `plan.ground` is -1 and `grounds` lists them, for the question of D22. The choice is kept in the design (step 4).
     - Properties and the run read a value by one rule (`amountOf`).
   - A part with several units (LM358) is placed once per unit. A part with its own model (`PcbPart`) has that one, others their component's.
   - Two loose ends of S1: a sheet inside a sheet and swapped pins are both solved by the netlist, whose pins have the number of the pad they reach. A part that is not in the variant is left out.
2. [x] The check before the run (D23, D18), as part of the builder's answer (`Built`). `ready()` says whether it may run. The words for people come with step 6.

   | What | Field | Stops the run |
   |---|---|---|
   | No ground | `grounded` | yes |
   | A part without a model, an unreadable value, a missing setting, something wrong in a SPICE text | `flaws` | yes |
   | A node of a model without a pin | `flaws` (`MissingPin`) | no |
   | A pin or a piece of the circuit that a current is forced into and that has no way to ground, as an op-amp's input in the air | `islands`, `stuck` | yes |
   | Another piece without a way to ground: the far side of a transformer, a gate with nothing on it | `islands` | no |
   | Supplies that contradict each other, or that are shorted by a wire, a coil, "0R" or a current meter | `clashes` | yes |
   | Nothing that gives a voltage or a current | `powered` | no |

   - An island that isn't stuck is held near 0 volt by a gigaohm on one node. Its voltages are right among themselves, and the page must say that they are not against ground.
   - The engine's parts now say between which nodes a direct current passes (`Device.conduct`, `Engine.paths`), so it holds for a maker's model as well. This is new in the published `circuit-solver`.
   - Tried with every part of the catalogue: with all pins connected none is an island, and with each pin in the air by turns, the op-amps' inputs and a regulator's reference are stuck, a MOSFET's gate is not.
   - Not in it: a closed switch across a supply, which gives a large current but an answer.
3. [x] `PcbInstrument` in the drawing library, as S3 did it: records, DXF and DWG, undo, the golden file of the schema.
   - It has a kind, a designator (XMM1), a place, and a list of named settings. All eleven kinds of D7 are in it from the start, each with its terminals and its drawing (`pcb-instruments.ts` of
     `@mintplayer/mercator-cad`), so the stored class changes once and not per instrument.
   - For the board, `addSheet` gives its terminals as `SheetTerminal`: a place where a wire may end, which joins nothing. S3 used junctions, but a junction joins two wires that cross under it.
     Where a current goes through it (a multimeter set to current, and the current side of a wattmeter) it is a wire marked `through`, on which no board connection symbol can be put.
   - For the simulation, `designSchematic(…, simulate)` gives the terminals as junctions, so every net keeps the name it has on the board.
   - Tried: back from DXF and DWG with its settings, turn and mirror; the golden file is what the code writes. The tests of D3 are in `pcb-instruments.spec.ts`: four designs, with Gerber, drill, IPC-2581 and
     the other files for the maker.
   - A new record class means that a tab with an older version refuses a design with instruments. S3 saw that it damages nothing.
   - [x] **The instruments in the builder.** `Plan.instruments` takes each with its terminals' nets and all its settings (`simulationPlan` fills it from the sheets); `instruments.pg` says which sources each has
     and what it measures. All eleven kinds are in it. A setting that can't be read is a flaw that names the instrument, and two supplies that differ are a clash.
   - [x] **The bench** (`bench.pg`): the circuit that runs. It advances in slices, starts from zero or at rest, keeps samples (`traces.pg` of `circuit-solver`: ring buffer, least and most per pixel column, trigger,
     mean, RMS, frequency), and takes a switch, a slider, a part's value or an instrument's setting while it runs. It also has the resistance with the supplies off (D4), the Bode plot and the sweep of a supply.
     Checked against calculated answers: RC in time and in frequency, RMS, square wave, resistance beside a diode, wattmeter, words, and a multivibrator that begins by itself.
   - [x] **The flowchart's meaning** (D34), ahead of its step: `flowchart.pg` of `circuit-solver` has the kinds of block, the check and the interpreter. A chart without a wait can't hang: a thread does at
     most 100 blocks in one moment, and then the clock moves 10 µs. The editor and its place at a chip's pins came with step 6 of §7.
   - [x] **KiCad's `Sim.*` fields** (D17), in "Import parts": a symbol whose fields give a model also becomes a component with that model. R, C, L, DC sources, diodes, transistors and sub-circuits are read; a
     sub-circuit needs its `.lib`, `.sub` or `.cir` file picked in the same import. Not read: current sources, switches, sine and pulse sources, BSIM, and KiCad's old `Spice_*` fields.
4. [x] Placing, moving, copying and deleting an instrument, its wires, its properties, and the lock of D4.
   - Settings are edited in the instrument's panel. The ground that was picked is in the design (`PcbDesign.simulationGround`, D22), and a connector's supply is a setting `supply.<pin>` of the part (D5).
5. [x] A worker of its own for the engine, ended when it does not answer (D26). The page asks for the operating point and gets a voltage per net and a current per pin.
6. [x] The answer on the sheet: a voltage beside each net, the meter's reading in its panel (D36), and the list of D18 with its three choices.
   - The live run and the windows of §7's steps 2 to 6 are written with it. **Tried by hand** on one circuit (switch, RC filter, LED), on a desktop and at 390 px: the check before the run, two supplies on one net,
     run, stop, the switch, marks for voltage and current, wire colours, moving dots, the AC source (sine and square), the oscilloscope with two channels and cursors, and the Bode plot.
   - **Tried after that,** each against a calculated answer where it gives a number: the multimeter's five functions and its lock (4.500 mA, 833.3 Ω), wattmeter (2.500 mW), logic analyser with the word generator, clock,
     probe, DC sweep, "run for", XY, PNG and CSV, a connector's supply, a chip's pins and its flowchart, a switch's key, a potentiometer by its slider and on the sheet, the three trigger modes, another value while it
     runs, "Run again", dark mode, the button in Properties, and a double tap.
   - **What that found, all fixed:** a chip with a flowchart could not run (its class was lost on the way to the worker); a potentiometer's slider moved nothing (a wrong name of its resistors); a picture held by "Once"
     went blank after a second; an instrument's window opened over the Simulation window; a potentiometer whose wiper is called W got no model; and rounding showed as "−2.22 nV".
   - The engine's worker is 51 kB with gzip (D30: at most 150).
   - A net whose voltage changes shows its lowest and highest of the last moment, which the engine follows at every step.
   - A pin's current is counted into the part.
   - Digital, known limits: outputs of TTL parts reach the rail and inputs draw no current; the Bode plot and the DC sweep don't work out the gates first; an active-low input left in the air reads low.
7. [x] Texts, an E2E that draws, checks, runs and measures a divider (`MercatorPcbSimulationTests`), a section in the guide, and the check by hand on a desktop and at 390 px.

KiCad's `Sim.*` fields (D17) are apart from this and can go before or after any step.

## 9. Out of scope

- Running a microcontroller's firmware (Q5).
- The board's own effects: track resistance, crosstalk, impedance, heat, EMC.
- RF simulation (S-parameters).
- Controlling real instruments.
- Shipping a vendor's model without permission (D35), or running encrypted ones.
- Simulating on the server.
- Sharing a run between users (#849).

## 10. Risks

- **A wrong answer that looks right** is the worst outcome, because somebody builds a board on it. Its causes are a swapped pin map, "1M", a floating node, and a generic model
  used outside its range. D18, D20, D21 and D23 are aimed at it, and S7 keeps it measured.
- **An instrument that reaches the board.** D2 makes it impossible by construction, D3 tests it, and D4 covers the one case where leaving it out is itself the fault.
- **Our own engine is our own responsibility.** ngspice has decades of hard circuits behind it, ours has none. The reference circuits, ngspice's recorded answers and the hard circuits of S2
  are what stands against it. The interface of §3 keeps ngspice possible as a fallback.
- **Convergence.** Switching supplies and vendors' models get stuck in every SPICE, and ours will be worse at first. The message and the "more tolerant" settings matter as much as the engine.
- **Most parts have no model.** A user who draws with chips from the packs meets the list of D18 at once. KiCad's own data does not help (F12). S4 says how often it happens. If it is most designs, the generic models come before
  the oscilloscope.
- **Vendors' models are written for other simulators.** Our reader will meet statements it does not know. S5 says how many; the message names the line.
- **One large pull request.** #964 lives for long, beside other work in the same files. Its steps are finished one at a time, and P1 and P2 take the largest parts out of it beforehand.
- **A meter can change the board** (D4). Choosing "current" joins two nets. The panel says so, the ERC sees two names on one net, and undo brings it back.
- **Mercator is production.** A new object type in stored designs must open in a tab that still runs the old version. S3 checks this.

## 11. Log

- **2026-12-30:** the owner's request. Three investigators looked at the code, the engines, and the instruments and models of other tools. Claude checked the code's main claims
  itself and measured F12, E3, E5, E6, E8 and E11 to E13. The scripts are not kept in the repository; S1 and S2 start from what §2.3 records.
- **2026-12-30, later:** the owner's answers (§5): one pull request for the simulation with the analogue parts before it, one multimeter whose function is fixed while running, and our own code,
  published as packages. On the question whether we can write it all ourselves, Claude wrote a test solver and ran it beside ngspice (E14 to E16). The answer is yes, so ngspice is no longer
  part of the product. Its proposals of the same day (our own WebAssembly build, a separate ammeter, a pull request per milestone) are replaced.
- **2026-12-30, the spikes:** S5, S10, S9, S3, S1 and S6 run and recorded (§6.1). Models from datasheets missed their target, and power MOSFETs are why. Their test found that the engine of S2 could call a
  wrong resting point settled; its ten hard circuits agreed with ngspice, so they had not shown it. The owner asked for the datasheet's link beside a model's origin (D35).
- **2026-12-31:** P1 under way (§8.1). Polyglot can now build libraries on each other, so the three packages of D29 need no copies.
  The reader of SPICE models and values is written, and gives 19 of S5's 20 models right. The models package is written too.
- **2026-12-31, later:** P1 merged and released. P2 has its code (§8.2, steps 1 to 6); what is left is the proof: tests on CI, the E2E, the guide and a check by hand.
- **2026-12-31, evening:** P2 opened as #967. The check by hand found two mistakes, both fixed (§8.2). P3's first step is planned (§8.3). Polyglot refuses a `for` variable that has the name of a function in a
  module it loaded indirectly: MintPlayer/MintPlayer.Polyglot#138; the workaround is another name.
- **2026-12-31, night:** steps 1 and 2 of §8.3 are written: the builder, the design's sheets as its input, and the check before the run. Polyglot writes a type in the TypeScript without importing it when a
  member of an imported class is compared with `null`: https://github.com/MintPlayer/MintPlayer.Polyglot/issues/139; the workaround is to import the type.
- **2026-12-31, last:** P3 is written: the bench, the instruments in their windows, the live run, the analyses, digital parts and the flowchart. The check by hand found six mistakes, all fixed (§8.3).
  The owner asked for cursors for time and voltage and for ground symbols that the mouse can move (D33). The makers' terms are noted (D35): no model of theirs goes in.
- **2027-01-02:** the owner replaced the resistor of an RC circuit with KiCad's potentiometer, and the scope's channel B stayed flat. The rule that knows a part by its pins' numbers
  (potentiometers, relays, optocouplers) proposed them without their gate, so the plan did not find them on the sheet and left the part out without a word. The proposal now keeps the gate,
  and the plan reads the proposals without one that designs already keep (D35). A part on a sheet of whose model no pin is found there is now named in a warning (D18).
