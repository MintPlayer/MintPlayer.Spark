# Designing a PCB in Mercator, from an idea to the files for the maker

[Mercator](https://mercator.mintplayer.com) is a CAD program in the browser. This guide makes one real project with it from start to end: a schematic, three circuit boards, the cable between them and the two cases they go in.

![The whole lamp in 3D: two cases, three boards and a cable](images/mercator-pcb/43-project-3d.png)

**Watch it instead:** [the whole project in one video](https://youtu.be/vUAM47ovYTM), with a chapter for each part below.

| Chapter | Video |
|---|---|
| 1. A new project | [watch](https://youtu.be/t9Jh7ezvXlg) |
| 2. The schematic | [watch](https://youtu.be/F31TRN5HzEo) |
| 3. One schematic, three boards | [watch](https://youtu.be/YfGWEuggtmk) |
| 4. The Main board | [watch](https://youtu.be/BC9iSSEkEjY) |
| 5. The Panel board | [watch](https://youtu.be/N42NUfEXuqE) |
| 6. The Head board | [watch](https://youtu.be/nFUJQ6LhP1o) |
| 7. The enclosures | [watch](https://youtu.be/R78eysLPs-A) |
| 8. The whole lamp in 3D | [watch](https://youtu.be/qKFlZS6TSOI) |
| 9. Getting it made | [watch](https://youtu.be/KDWsrCNmr8c) |

## What we make

**Dusk** is a small desk lamp on a USB-C cable. A trimmer sets how bright it should be, a light sensor turns it down in daylight, and a button switches it.

It has three boards, because the parts have to be in three places:

| Board | Size | What is on it | Where it goes |
|---|---|---|---|
| **Main** | 60 × 45 mm | USB-C socket, ATtiny85, programming header | in the base, on the floor |
| **Panel** | 60 × 34 mm | trimmer, button, beeper, power light | in the base, plugged onto Main, under the lid |
| **Head** | 42 × 26 mm | four white LEDs, light sensor | in its own case, on a cable |

Every part comes from the library that Mercator ships, so you can follow along without importing anything.

> **This is a worked example.** The circuit was worked out on paper and passes Mercator's checks, but nobody has built it yet. Check it yourself before you order one.

## Before you start

- Make an account on [mercator.mintplayer.com](https://mercator.mintplayer.com). Your drawings are visible to you only.
- Everything has a button, and nearly everything has a command. Type a command anywhere in the drawing and press Enter. The guide names the commands in capitals, such as `BOM`.
- `Ctrl+Shift+K` searches all tools by name.

## 1. A new project

Open **Projects** and choose **New project with boards…**. Give it a name, set the number of boards to 3 and tick the drawing for the enclosure. One form makes the design, its boards and the enclosure, and links them.

![The form for a new project with boards](images/mercator-pcb/01-new-project.png)

The project page shows how the pieces belong together: the schematic, the boards it is divided over, and the enclosures around them. This is what it looks like once the lamp is finished:

![The project page of the finished lamp](images/mercator-pcb/55-project-overview.png)

Open the design and give each board a name and a colour with the pencil beside it. The colours come back in the schematic.

## 2. The schematic

A design can have as many sheets as you like. Dusk has one per board, which makes it easy to read, but that is a choice: the sheets don't decide which part goes on which board.

![The sheet with the USB-C socket and the microcontroller](images/mercator-pcb/06-main.png)

1. **Place the parts.** Choose them in the **Parts** window and click where they go.
2. **Draw the wires** from pin to pin. A wire snaps to a pin when it is close.
3. **Place the supplies.** Everything with the same symbol, such as `+5V` or `GND`, is joined.
4. **Name the nets** that go to another sheet. The same name on two sheets is the same net: `LAMP` leaves the microcontroller here and arrives at the LEDs on the third sheet.
5. **Give the parts their values** with `ATTEDIT` and a click on the part, or in the Properties window: `5k1`, `100n`. The value goes to the parts list and to the board too.

The two resistors of 5.1 kΩ at the USB-C socket are not optional: without them, a USB-C charger gives no power at all.

![The sheet with the four LEDs and the light sensor](images/mercator-pcb/12-head.png)

`ERC`, the electrical check, looks for mistakes such as a pin that is connected to nothing or two outputs on one net. Each line takes you to its place on the sheet.

### What each part is in a simulation

Mercator can simulate a schematic (see the next part). For that, each part has a **simulation model**, which says how it behaves.

- **Most parts need nothing from you.** A resistor, a capacitor or a coil follows the value beside it, and Mercator proposes a model for diodes, transistors, op-amps, regulators and other usual parts when you place them. Select a part and open **Properties** to see its model.
- **You always see where a model comes from.** *Parameters from the datasheet, not the maker's SPICE model* has a link to that datasheet. *Generic* has the usual numbers of that kind of part. Pins that do nothing in a simulation are named.
- **To choose another model,** select the part and run `SIMULATIONMODEL`, or take **Simulation model** from its context menu. A switch, a battery or a Zener diode can get its own numbers there.
- **To use the maker's own model,** download it from their site, choose **The maker's SPICE model** and open the file or paste the text. Then check the pins: the pin you are at is marked on the symbol. Many makers number the connections of their model differently from the pins of the package, and a wrong pin gives a wrong answer.
- **Some models are refused, with the reason:** an encrypted text, or a kind of model that Mercator can't simulate, such as BSIM.

A model that you add stays with your design, and `PCBSAVELIB` puts it with the part in your library. Only you, and those you share the design with, can read it.

### Trying the circuit before you make the board

You can run a circuit on its own sheet and measure it, without anything of that reaching the board. The tools are in the **Simulate** group, or type their commands.

![An oscilloscope beside a circuit that runs: a square wave goes in, and the capacitor's voltage comes out](images/mercator-pcb/58-simulation.png)

1. **Give it power.** Place a `SUPPLY` (a steady voltage) or an `ACSOURCE`, and wire it like any other part. A circuit also needs a ground. When a connector brings the power to the board, set the voltage of its pins in the Simulation window instead.
2. **Place what you want to measure with,** such as `MULTIMETER` or `SCOPE`, and wire that too.
3. **Run it** with `SIMULATE`. Mercator first checks the circuit. The Simulation window lists what is wrong in plain words, with a button that shows the place and often one that solves it.
4. **Look at the sheet.** Every net shows its voltage; one that changes shows its lowest and highest. Wires are coloured by voltage, and moving dots show the currents.
5. **Click to measure.** A click on a wire gives its voltage, a click on a pin its current, and dragging from one wire to another the difference. The current at a pin is counted *into* the part, so it is negative where it comes out.
6. **Use it.** Click a switch or a button. Hold the mouse over a potentiometer, or tap it, and a slider appears under it. In the Simulation window every one of them is listed too, and there you can give a switch a key.

**The instruments' windows.** Double-click an instrument, or take **Open panel** from its context menu. With a finger, tap it twice, or hold it while the circuit runs. It goes on measuring when its window is closed.

| Command | Instrument |
|---|---|
| `MULTIMETER` | Voltage, current or resistance. Choose which before you run; it can't change while the circuit runs |
| `PROBE` | The voltage at one point |
| `SCOPE` | Oscilloscope with 2 or 4 channels, trigger, cursors, XY, and the picture as PNG or the samples as CSV |
| `FUNCGEN`, `ACSOURCE` | Sine, square and triangle waves |
| `BODE` | Gain and phase over the frequency |
| `WATTMETER` | Power |
| `LOGICANALYZER`, `CLOCK`, `WORDGEN` | For digital circuits |

**Reading an oscilloscope with the mouse:**

- **Ground symbols** stand in the left margin, one for each channel in its colour: that is where 0 V is. Drag one up or down to move its channel.
- **Cursors** adds two upright lines for the time and two level ones for the voltage. Drag them; the window gives both values, the difference, and for the time also 1/Δt. Choose which channel the level ones read.
- **The arrow at the right** is the trigger level, in the colour of the channel it listens to. Drag it to where the picture should start.
- **The mouse wheel** over the time scale changes the time per division. Over a ground symbol it changes that channel's volts per division.
- **With a finger** all of it can be dragged too. With the keyboard, the space bar takes the next one and the arrow keys move it.
- **For a current,** click a pin. Its curve stands in the Simulation window, which has the same cursors, in ampere.

**Good to know:**

- **A multimeter that measures current sits in the wire,** so for the board it *is* a wire. Its panel says which two nets it joins.
- **You can change a value while it runs.** Another resistance or voltage goes into the run at once. When you change the circuit itself, the run stops and you can start it again.
- **A supply is not a connector.** The board needs a way in for its power, and the list says so when there is none.
- **A chip without a model** can be given behaviour pin by pin, or with a small flowchart. Mercator does not run the program inside a microcontroller.
- **A simulation is a calculation, not a test.** It knows nothing of heat, of the tracks on your board or of a part that is broken. Never decide from it that something is safe to touch.

## 3. One schematic, three boards

Select a part of the circuit and choose **Send to board**. Mercator proposes three selections, from everything that is connected to only what belongs together, and tells which nets each of them cuts.

![Mercator proposes what goes along to the board](images/mercator-pcb/13-send-to-panel.png)

For the Panel it finds by itself that the circuit comes loose by cutting `BEEP`, `BUTTON` and `KNOB`. The parts that were sent get the colour of their board, and a symbol appears for the connection between the boards.

![The parts of the Panel, in its colour](images/mercator-pcb/14-connection-symbol.png)

The **Connections** window shows the plugs. Mercator first put all three boards on one connector. The Head stands somewhere else, so it gets a connection of its own: **New connection**, from Main to Head, **Cable with plugs**.

![The two connections: a cable to the Head, and a plug between Main and Panel](images/mercator-pcb/19-two-connections.png)

For each connection you choose the kind of connector, the number of pins, the current per pin and, for a cable, its length. Mercator picks matching parts for both ends and writes down which net is on which pin.

## 4. The Main board

Go to the tab of the board. The order below saves work:

1. **Say who makes the board.** Mercator asks it once, at your first design: a board maker, or *Myself* with what you can do. It counts for all your boards; in the Board window you can choose another for one design or one board. The width of tracks and the smallest holes then follow what the maker can do, and also whether a pin's hole joins both sides. Where it does not, `ROUTE` puts a via before the pin.
2. **Draw the outline**, here 60 × 45 mm with round corners, and the mounting holes.
3. **Place what the outside world touches by hand:** the USB socket at the edge, the connector of the cable, the programming header. The case depends on them.
4. **Let Mercator place the rest.** `PLACEALL` puts the small parts near what they are connected to. Look at the proposal, then keep it or ask for another.
5. **Let the autorouter draw the tracks.** `AUTOROUTE` made all 33 connections of this board, with 9 vias.
6. **Pour the ground area last.**

![The connectors are placed, the thin lines are connections still to make](images/mercator-pcb/21-main-connectors.png)

> **Route first, pour after.** With the ground area there first, the router counts on it for the ground connections, and its own tracks can then cut that area into loose islands.

![The finished Main board](images/mercator-pcb/53-main-done.png)

## 5. The Panel board

The Panel stands on top of Main, plugged into its header. Its half of that header is already on the board, right above the other half, and the two stay together: move one, and the other follows.

The trimmer, the button, the beeper and the small light are placed by hand, because the lid gets a hole for each of them.

![The controls stand where the lid needs them](images/mercator-pcb/26-panel-by-hand.png)

The rest is the same as on Main: place, route, pour.

![The finished Panel board](images/mercator-pcb/27-panel-routed.png)

## 6. The Head board, and a check on all three

The Head has its four LEDs in an arc around the light sensor.

![The finished Head board](images/mercator-pcb/31-head-routed.png)

A net doesn't stop at the edge of a board. With **side by side** at the bottom left you see two boards at once, and a click on `LAMP` shows it on both, over the cable:

![The net LAMP, on the Head and on Main](images/mercator-pcb/50-net-boards.png)

`DRC`, the design rules check, looks at all boards together: tracks that are too close, holes that are too small, connections that are missing. Dusk has 0 errors.

![The design rules check: 0 errors and 78 warnings](images/mercator-pcb/54-drc.png)

The 78 warnings are about the white print, which comes closer to some pads than the rule asks: 0.11 mm instead of 0.15 mm. A maker cuts such print off at the pad. Read your own warnings before you decide the same.

## 7. The enclosures

An enclosure is a drawing that is linked to the boards. It starts with their outlines, holes and connectors, and it follows the boards when they change.

Open **Enclosure 3D** and Mercator makes a case around the boards from a few numbers: the thickness of the walls, the room around the boards, the round corners, the screws of the lid. The posts under the mounting holes are made as well.

![The case around Main and Panel, see-through](images/mercator-pcb/33-base-case.png)

- **An opening for a connector** is in the list of openings, one line for each connector. It stays where the connector is.
- **A hole in the lid** is a shape on the layer **Case lid** of the enclosure's drawing. A new enclosure doesn't have that layer yet. Dusk got it by importing a small DXF file with the holes on it.

![The holes of the lid, in orange](images/mercator-pcb/36-lid-openings.png)

Look at the result before you print it. **Section** cuts the case open, and that is the way to see if everything fits:

![The base, cut open](images/mercator-pcb/39-base-section.png)

The case takes its height from the simple bodies of the parts, not from their detailed models. The beeper is taller than its body, so its hole in the lid is 12.8 mm wide, and it sits level with the lid.

The Head gets a second enclosure. Make it from the project page, with **New enclosure**, and take away the two boards that don't belong in it. Detach them in the **Links** window as well, or the project page keeps drawing the line.

![The case of the Head](images/mercator-pcb/41-head-solid.png)

## 8. The whole lamp in 3D

The project page has a **3D view** of its own, with both cases, the three boards and the cable. The slider **Take apart** lifts everything out of its case:

![The lamp, taken apart](images/mercator-pcb/45-take-apart.png)

## 9. Getting it made

**The parts.** `BOM` lists the parts of all boards, equal ones on one line, with their values. The values are at the right: scroll the list sideways to see them.

![The parts list](images/mercator-pcb/46-bom.png)

**The boards.** `FAB` makes the files that a board maker asks for: Gerber files, drill files, and the list of parts with their places. Order the boards one by one, or put them on one panel with `PCBPANEL`: with V-cuts to break them along, or milled apart and held by small tabs.

![The fab files: which board, which maker, and what goes in the zip](images/mercator-pcb/57-fab-files.png)

![The three boards on one panel](images/mercator-pcb/47-panel-tabs.png)

**The cable.** The Connections window makes a drawing of the cable as a PDF, with the plugs, the contacts and which wire goes where. Make the cable with it, or have it made.

![The drawing of the cable](images/mercator-pcb/48-cable-drawing.png)

**The cases.** At the bottom of Enclosure 3D are the files for a 3D printer: the case and the lid as STL, or both in one 3MF.

![The files for a 3D printer](images/mercator-pcb/52-print-files.png)

## What to remember

- Name the nets, and the sheets connect themselves.
- Send parts to boards when the schematic is finished, and look at which nets are cut.
- Place by hand what people touch or plug in. Leave the rest to `PLACEALL`.
- Route first, pour the ground area after.
- Run `ERC` before the layout, and `DRC` before you order.
- Cut the case open in 3D before you print it.
