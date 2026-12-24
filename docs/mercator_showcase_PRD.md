# Mercator showcase: a multi-board lamp with its enclosures, recorded from start to end — PRD and plan

## 0. Resume here

- **Now:** M1 (record the project). Nothing of the new project "Dusk" is recorded yet.
- The first subject, a night light on one board, was recorded up to its 3D view and then dropped for this one (owner, 2026-12-24). §2 has what it taught.
- Working files are in the git-ignored `.playwright-mcp/guide/`: helper scripts, clips and pictures. They exist on one computer only.

## 1. Goal

The owner, 2026-12-24, first:

> I want to write a start-to-end guide on how to use mercator to design and build a PCB. [...] build a new schematic + pcb showcasing all Mercator features. Delivery should probably be both an mp4 and a
> series of screenshots, and perhaps also a markdown file, linked from the repo readme

and later that day:

> Actually I want to start over, but with a multi-board project and enclosure instead. Think of a good idea. Start by writing the current notes into a PRD. Then think of a good multi-board project and
> enclosures, add those to the PRD file too. Then start a bunch of new recordings in the browser, and then create a comprehensive medium article about it

**Done when:**
- the project "Dusk" (§3) stands on mercator.mintplayer.com: one schematic, three boards, two enclosures, with no errors in its checks;
- every chapter of §5 has a clip and pictures, without a name or an e-mail address in any of them;
- a Medium article tells the whole story with those clips and pictures, as a draft that the owner publishes;
- the repository has the mp4, the chosen pictures and `docs/guide-mercator-pcb.md`, linked from the README's Developer Guides. The second request doesn't mention these; they are kept from the first until
  the owner drops them.

## 2. Notes from the first recordings (the night light)

### 2.1 What was made

One design, "USB night light", on production: two sheets, 20 parts, one board of 55 × 40 mm. Eight clips, just under 7 minutes: the two sheets, the electrical check, the title block, the outline, placing, copper with
the design check, and 3D. The electrical check gave 0 errors and 0 warnings; the design check 0 errors and 55 warnings.

### 2.2 What it taught about using Mercator

- **Route first, pour ground after.** With the pours first, the router left the ground pads to them, and three spots stayed unconnected. A second run solved one. Routed first, all 52 connections were made
  (6 vias, 379 mm) and the check had no errors.
- **Place by hand what the outside world touches** (sockets, headers, buttons), then let "Place all" arrange the rest.
- **54 of the 55 warnings were silkscreen near pads:** 0.10 to 0.11 mm where the rule asks 0.15 mm. The ones read were at resistors and capacitors from the shipped library. Not solved yet.
- **The last warning was the USB pair:** 11.7 and 20.6 mm long, where the pair allows 0.1 mm of difference. The router doesn't match the lengths; TUNE does that.
- **A wire that ends beside a pin looks joined and isn't.** That was a defect in the shipped 6-pin header (#942), solved in #943.

### 2.3 Seen in Mercator, not reported yet

- A sheet made with NEWSHEET has no number in its title block; Sheet 1 has one.
- "New PCB design" drops `?lang` from the address.
- The USB-C socket is a plain block in 3D.

### 2.4 What it taught about recording

- One call to the browser takes at most about 30 s, so a chapter is a list of steps that goes on where it stopped.
- Read the scale of the view again after every zoom, and after a command that zooms by itself (AUTOROUTE does). Floating windows (Checks, 3D, Properties) cover the drawing: close them first.
- On a board the status bar writes "X 85.791 mm", on a sheet without the unit. The helper reads both.
- A failed mouse move leaves the middle button down.
- A new sheet is A3 and Sheet 1 is A4, so their title blocks are in different places.
- Try a step before recording it. A clip with a mistake is recorded again or cut.

## 3. The project: "Dusk", a desk lamp that dims itself

A small lamp on a USB-C cable. The **base** stands on the desk with a knob, a button and a beeper on top. The **head** is a second, small case on a cable, with four LEDs and a light sensor. The knob sets how bright it
should be, the sensor turns the lamp down in daylight, and the button switches it, or starts a timer that beeps.

**Why this one:**
- **The boards are separate for a reason that anyone sees:** the controls have to be at the lid, the USB socket at the wall, and the light somewhere else.
- **It has both kinds of connection:** two boards plugged into each other in the base, and a cable to the head.
- **It has two enclosures** with a cable between them, so the project's own 3D view has something to show.
- **Every part is one that Mercator ships.** A reader can build it without importing anything.
- It is small enough to follow, and it could really be made.

Considered and dropped: a weather station (Mercator ships no such sensor or display), and a macro keyboard (one flat board, so nothing to divide).

### 3.1 The boards

| Board | Size | Parts | Stands in |
|---|---|---|---|
| **Main** | 60 × 45 mm | USB-C socket, 2 × 5.1 kΩ, ATtiny85, capacitors, reset resistor, programming header | base, on the floor |
| **Panel** | 60 × 45 mm | knob, button, beeper with its transistor and diode, power LED | base, plugged onto Main, under the lid |
| **Head** | 40 × 25 mm | 4 white LEDs with resistors, their transistor, light sensor | head |

The sizes are a start; they may change while placing.

### 3.2 The circuit

Everything runs on the 5 V of USB, so there is no regulator. The ATtiny85 takes 5 V, and the 2N7002 opens properly at 5 V, which it would not be sure to do at 3.3 V. USB is used for power only.

| ATtiny85 pin | Net | Goes to |
|---|---|---|
| PB0 (MOSI) | LAMP | Head: gate of the LEDs' transistor, 100 Ω in series and 100 kΩ to ground, so the lamp is off while the chip starts |
| PB1 (MISO) | BEEP | Panel: gate of the beeper's transistor |
| PB2 (SCK) | KNOB | Panel: the knob's wiper through 10 kΩ, so the knob can't hold the line while the chip is programmed |
| PB3 | LIGHT | Head: light sensor with 10 kΩ to ground |
| PB4 | BUTTON | Panel: button to ground, 10 kΩ to 5 V |
| PB5 | RESET | Programming header, 10 kΩ to 5 V |

- **LEDs:** 100 Ω each, about 20 mA at 3.0 V, so about 80 mA for the four.
- **The beeper** has a diode across it, for the voltage its coil gives when it is switched off.
- **The light sensor is beside the lamp's own LEDs.** The program has to measure in the moments that the LEDs are off. The article says so.
- **Main to Panel:** +5V, GND, BEEP, KNOB, BUTTON. **Main to Head:** +5V, GND, LAMP, LIGHT, so a cable with four wires.

This is worked out on paper. Nobody has built it, and the article says that too.

### 3.3 The enclosures

| Enclosure | Holds | Shows |
|---|---|---|
| **Base** | Main and Panel, plugged into each other | rounded corners, lid with screws, posts under the mounting holes, an opening at the USB-C socket and at the cable, openings in the lid for knob and button |
| **Head** | Head | a small case with an opening at the cable, and one in the lid for the LEDs and the sensor |

Openings at connectors follow the connectors (D22 of `docs/mercator_multi_board_PRD.md`). Those in the lid are shapes drawn in the enclosure's top view.

## 4. Decisions

- **D1 (owner, 2026-12-24) — Start over with a project of several boards and enclosures.** Its choice was left to Claude: §3.
- **D2 — One schematic with a sheet per board.** It reads like the product, and a sheet can choose its board. "Suggest a split" is for a circuit that isn't divided yet; it is shown in a short chapter of its own and not kept.
- **D3 — Recorded on production,** in the owner's account, since that is what a reader gets. The account's name and e-mail stay out of every picture.
- **D4 — The night light's design and clips stay where they are** until the owner says they may go. The same holds for the older "PCB design" and the component "Programming header".
- **D5 — The article is a draft.** The owner publishes it.
- **D6 — Clips in the article.** To be checked in M3: Medium is not known to take video files, only pictures, GIFs and links to a video site. If so, each chapter gets a short GIF, and the whole mp4 needs a
  place such as YouTube, which is the owner's to choose and upload to.
- **D7 — What goes wrong is said.** A limit or a defect met while recording goes into §2.3 and is reported to the owner, not hidden by the cut.

## 5. Chapters

| # | Chapter | Shows |
|---|---|---|
| 1 | A new project | name, boards and enclosure in one form, the project page |
| 2 | The schematic | three sheets, library parts, values, supplies, net classes, title blocks |
| 3 | The electrical check | errors that lead to their place |
| 4 | Three boards | "Send to board", the board connection symbol, the connection window, a cable with plugs |
| 5 | Laying them out | maker's rules, outlines, mounting holes, placing, the shared header that moves on both boards |
| 6 | Copper | automatic routing, ground areas, teardrops, a net followed across boards |
| 7 | The design check | 0 errors on each board, and what the warnings mean |
| 8 | The enclosures | the case made around the boards, openings, lid, screws, posts, the assembly's tree with its collisions |
| 9 | The whole in 3D | taken apart, cut open, the project's own 3D view with both cases and the cable |
| 10 | Getting it made | parts list, panel, files per board, the cable's drawing, STL and 3MF of the cases |

## 6. Milestones

- **M0** — This PRD.
- **M1** — The design: chapters 1 to 7, recorded.
- **M2** — The enclosures and the files: chapters 8 to 10, recorded.
- **M3** — The edit and the article: clips cut, GIFs and mp4 made, the article as a draft on Medium.
- **M4** — The guide in the repository, with its pictures, the mp4 and the README link; one pull request with this PRD.

## 7. Log

- **2026-12-24** — The night light was recorded up to 3D, then dropped for this project. This PRD was written from its notes.
