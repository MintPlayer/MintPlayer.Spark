# Mercator showcase: a multi-board lamp with its enclosures, recorded from start to end — PRD and plan

## 0. Resume here

- **What stands:** Dusk is on production with three routed boards (0 errors in the design check, 78 warnings about silkscreen near pads) and two enclosures.
  - Its design is `drawings/b7752b58-bb09-4a3d-bd8c-2a0162d247db`, its enclosures `drawings/2068b262-d340-47e9-aad1-f637e72d1ae8` (base) and `drawings/00f9633b-f401-452d-8c34-2df49298b60d` (head).
  - Main 60 × 45 mm, Panel 60 × 34 mm, Head 42 × 26 mm (planned 40 × 25). Base 76.6 × 50 × 29.8 mm outside, head 58.6 × 31 × 22 mm.
  - Each enclosure still has a "To look at": the cable's plug stays 3.8 and 2.2 mm behind its opening. That is meant: wires come out, not the plug.
- **The videos** are on YouTube, unlisted (D6): one per chapter, and one of the whole with chapter times. The guide links them.
- **The guide** is `docs/guide-mercator-pcb.md`, with its pictures in `docs/images/mercator-pcb/`.
- **The article** is a draft on Medium, for the owner to read and publish (D5).
- **Defects met on the way:** §2.3. The two serious ones are #944.
- The first subject, a night light on one board, was recorded up to its 3D view and then dropped for this one (owner, 2026-12-24). §2 has what it taught.
- Working files (clips, helper scripts, the cut script) are in the git-ignored `.playwright-mcp/guide/`. They exist on one computer only.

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
- the repository has the chosen pictures and `docs/guide-mercator-pcb.md`, linked from the README's Developer Guides, with links to the videos (D9). The second request doesn't mention these; they are kept
  from the first until the owner drops them.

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

### 2.3 Seen in Mercator

The two marked "serious" are reported in #944 and solved in #945, with a data migration for the designs that already had them. The others are not reported yet.

- A sheet made with NEWSHEET has no number in its title block; Sheet 1 has one.
- "New PCB design" drops `?lang` from the address.
- **The USB-C socket has no 3D model** (the owner noticed it too), so it is a plain block. The shipped models come from KiCad's package, and version 10.0.9 has no file for this type: `packs/report.json` lists it as
  missing. It needs another source, or another socket as the default. Until then no picture goes close to it.
- **A board stays in a stack after its last plug left it.** Head was still listed in the stack when it had moved to a cable. Only a stack that no connection uses is taken away. Way round it: make the plug a ribbon cable
  and then a plug again.
- **Open: the design check reports "A short between GND and LAMP" on Main.** It comes with the ground area on the bottom, and not without it. A clearance of 0.25 mm, taking the teardrops away and moving the connector by
  1.27 mm all leave it. On the drawing there is a gap all around that pin and nothing at the marked place, so it may be a false alarm; that is not proven.
  - The mark stands on the area's edge, 0.2 mm from the pin. `drc.pg` puts a mark there when it finds no two shapes of different nets that touch, so the two may be joined through copper without a net.
  - Not the cause: cutting the area into strips without holes (`holeFreePieces`). 400 random layouts gave no wrong piece.
  - Main now has its ground area on the top only, with every ground connection routed as a track, and 0 errors.
- **A guide drawing in a KiCad footprint becomes copper (serious: it would be manufactured).** Found on the trimmer (`Potentiometer_Bourns_TC33X_Vertical`): its circle and its note "Wiper may be anywhere within circle shown" were on `F.Cu`, and the ring joined all three pads.
  - The shipped pack is right: both shapes have the role User (15), from KiCad's `Dwgs.User` and `Cmts.User`.
  - Cause: `footprintToDrawing` (`libs/mercator/pcb/src/pack-drawing.ts`) gives `Sheet` the top copper as its fallback layer, and `FOOTPRINT_LAYERS` has no layer of the role User. Every such shape therefore lands on the top copper.
  - Reach: 830 of the 15,226 shipped KiCad footprints have a shape of the role User or None (counted in the local packs). Copies that people already placed keep the copper, so a fix needs a data migration too.
  - Dusk: the ring and the note were deleted from the owner's copy of the footprint, and the part updated with PCBUPDATE.
- **An enclosure's drawing has no layer "Case lid" or "Case floor", and no way to add one.** The 3D window tells the user to draw on them. Dusk got the layer from a small DXF (`lid.mjs`) through "Import into this drawing"; after that, drawing on it works.
- **A case's height comes from the parts' plain bodies, not from their 3D models.** The beeper's model is 9.5 mm tall and went through the lid, without a warning. Dusk gives it a 12.8 mm hole, so it sits level with the lid.
- **The picture lets the cable go up through the lid**, also when its connector has an opening in a wall.
- **Erasing a board's copy from an enclosure keeps its link**, so the project page still draws the board there until the link is detached in the Links window.
- **A value typed on a sheet never reaches the parts list (serious: wrong parts get ordered).** Dusk's sheets show 5k1, 10k and 100, but BOM has one line of 14 resistors with the value "R".
  - Cause: ATTEDIT and the Properties row "Value" (#942, #943; `partValue` in `libs/mercator/snap/src/properties-pcb.ts`) change only the text of the VALUE attribute. BOM and the fab files read the part's own parameter `Value` (`partValue` in `pcb-placeholders.ts`).
  - The other way round works: the `parameters` op of BOM also changes the text (`pcb-modify.ts`). But BOM sets a whole line at once, so it can't give 14 equal resistors different values.
  - A fix also has to deal with designs whose text and parameter already differ.
- **The parts list hides its values.** The BOM window is 500 px wide and its table 1246 px, so on a normal screen the column Value is out of sight, and the bar to scroll to it is below the last line. It could be a wide
  window, or have Value beside the designators.
- **RIPUP leaves the teardrops behind**, without the tracks they belonged to. TEARDROPS, Remove takes them away.
- **AUTOROUTE after a ground area can leave ground islands:** it takes the area as connected, then its own tracks cut it. Route first, pour after.
- **The connectors that Mercator makes have copper on the bottom only** (J3, J6), also for a maker that plates holes, while the library's headers have it on both sides. The rule is written down
  (`docs/mercator_pcb_quality_PRD.md` §3, 2). "Plate the holes" is only offered beside one kind of warning, so here there was no quick way to choose it.

### 2.4 What it taught about recording

- One call to the browser takes at most about 30 s, so a chapter is a list of steps that goes on where it stopped.
- Read the scale of the view again after every zoom, and after a command that zooms by itself (AUTOROUTE does). Floating windows (Checks, 3D, Properties) cover the drawing: close them first.
- On a board the status bar writes "X 85.791 mm", on a sheet without the unit. The helper reads both.
- A failed mouse move leaves the middle button down.
- A new sheet is A3 and Sheet 1 is A4, so their title blocks are in different places.
- **Record at the size of the screen.** The first clips were made at 1600 × 900 on a screen of 1536 × 864: a grey strip came below the page and its right side was cut off. The cut crops those clips; the later ones are
  1536 × 864 with the browser full screen.
- Look at the frames before writing a caption. Several captions named a step that the picture didn't show yet.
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
| **Panel** | 60 × 34 mm | trimmer, button, beeper with its transistor and diode, power LED | base, plugged onto Main, under the lid |
| **Head** | 40 × 25 mm | 4 white LEDs with resistors, their transistor, light sensor | head |

The Panel is less deep than Main, so the plug of the cable and the programming header, which are both tall, stay free beside it.

**The "knob" is a trimmer.** The potentiometer that Mercator ships is a small one that is set with a screwdriver. So the lid gets a hole to reach it, and the text calls it a trimmer.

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
- **D6 (owner, 2026-12-24) — The videos go to YouTube before the article is written.** "we need to upload the videos to youtube first". The article then embeds them by their links.
  - Claude's: a video per chapter and one of the whole, each with a title, a description and chapter times prepared beside it.
  - **The owner's, the same day:** "You can upload videos to my youtube account (best private if possible)". Corrected later that day: "I don't actually mean 'private' but more like unlisted". So Claude uploads them as **unlisted**.
  - Whoever has the link can watch an unlisted video, so the article can show them as they are.
- **D8 (owner, 2026-12-24) — The USB-C socket gets a 3D model.** "You can create or find a usb-socket model somewhere". Claude makes one, so that its licence is ours.
  - Made with a script from the outside sizes (8.94 × 7.3 × 3.2 mm; `usb-model.mjs`, 55 KB as `.glb`), set on the owner's own copy of the footprint with BODY3D, and taken into Dusk with PCBUPDATE. It stands right on Main.
  - Everybody else still gets the plain block. To ship it, the pack builder needs a place for models of our own (`PackModels.cs` takes them from KiCad and LibrePCB only).
- **D9 — The mp4 files are not in the repository.** Together the chapters are more than 75 MB, and git keeps every version for good. The guide links to YouTube instead; the files are with the working files (§0).
- **D10 — "Suggest a split" is not shown.** D2 planned a short chapter for it. The circuit was already divided by its sheets, so the chapter would have shown something that Dusk didn't use.
- **D11 — Nine chapters instead of ten.** The electrical check is in the chapter about the schematic's division, and each board has a chapter of its own (§5).
- **D7 — What goes wrong is said.** A limit or a defect met while recording goes into §2.3 and is reported to the owner, not hidden by the cut.

## 5. Chapters

| # | Chapter | Shows |
|---|---|---|
| 1 | A new project | name, boards and enclosure in one form, the project page |
| 2 | The schematic | three sheets, library parts, wires, supplies, net names, values |
| 3 | One schematic, three boards | "Send to board", the board connection symbol, the connection window, a cable with plugs, the electrical check |
| 4 | The Main board | outline, mounting holes, placing by hand and automatically, automatic routing |
| 5 | The Panel board | the shared header that stands on both boards, the controls, a ground area, the design check |
| 6 | The Head board | the LEDs around the sensor, a net followed across boards, 0 errors on all three |
| 7 | The enclosures | the case made around the boards, openings at the connectors, holes in the lid, a section |
| 8 | The whole lamp in 3D | the project's own 3D view with both cases and the cable, taken apart |
| 9 | Getting it made | parts list, files per board, panel, the cable's drawing, STL and 3MF of the cases |

## 6. Milestones

- **M0** — This PRD.
- **M1** — The design: chapters 1 to 7, recorded.
- **M2** — The enclosures and the files: chapters 8 to 10, recorded.
- **M3** — The edit: clips cut and joined to mp4, with their titles and descriptions; then on YouTube (D6).
- **M3b** — The article, as a draft on Medium, with the YouTube links in it.
- **M4** — The guide in the repository, with its pictures, the links to the videos and the README link; one pull request with this PRD.

## 7. Log

- **2026-12-24** — Dusk is on production: three sheets, 31 parts, 0 errors in the electrical check before the boards were divided. "Send to board" found by itself that the Panel comes loose by cutting BEEP, BUTTON and KNOB, and
  the Head by cutting LAMP and LIGHT, as planned in §3.2. Mercator first stacked all three boards on one connector; the Head got a JST XH cable of 4 wires and 400 mm instead. Main: 33 of 33 connections routed, 9 vias, 397 mm.
- **2026-12-24** — The night light was recorded up to 3D, then dropped for this project. This PRD was written from its notes.
