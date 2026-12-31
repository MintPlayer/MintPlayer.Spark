# Mercator's simulation: the instruments beside theory and ngspice

Part of [the simulation's PRD](mercator_simulation_PRD.md). The engine itself is tested in `libs/circuits`. This is about what a user reads off: the
multimeter, wattmeter, Bode plotter, oscilloscope and logic analyser in twelve circuits.

- **"Ours"** comes from the code that runs in the app (`Bench`, `bode` and `resistance` of `@mintplayer/mercator-simulation`), asked as the app asks it.
- **The other column** is a formula, or ngspice for the four circuits that have none. Both sides use the same model texts, printed with each circuit.
- **Result (2026-12-31): the largest difference is under 0.25 %.** Digital timing is exact in this table, because the CD4017's own delays cancel out.
- A voltage is measured against net `0`, which is ground. A part's pins are written as `pin: net`.

## Multisim

The owner wants a comparison with a trial of Multisim later (2026-12-31). [NI's licence](https://www.ni.com/content/dam/web/pdfs/legal/software_license_agreement_en.pdf),
read on the same day, limits what can be written here:

- A trial may be used "for internal evaluation purposes only".
- §B(x) forbids to "disclose (without NI's prior express written approval) any of the results of such activities or other performance data of the Software". Whether a
  voltage that it computes falls under that is not clear, so none will be written down here without that approval.

Every circuit below can be drawn by hand in any simulator from its table.

## Running it again

Both are run by hand, from the root of the repository, and the output replaces everything from "The circuits" on.

```
npx nx run @mintplayer/mercator-simulation:generate
npx nx build @mintplayer/circuit-models
node libs/mercator/simulation/comparison/ngspice.mjs <path to eecircuit-engine.mjs>
npx esbuild libs/mercator/simulation/comparison/circuits.ts --bundle --platform=node --format=esm --outfile=<a temporary file>.mjs
node <the temporary file>.mjs
```

ngspice comes from the npm package `eecircuit-engine` 2.2.0 (MIT), which is not a dependency of the repository. Its answers are in
`libs/mercator/simulation/comparison/ngspice.json`.

## The circuits

### 1. A loaded divider

The multimeter on DC voltage and DC current.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 10k | a: in, b: a |
| R2 | 4.7k | a: out, b: 0 |
| V1 | DC supply, 12V | in, 0 |
| XMM1 | multimeter, DC voltage | out, 0 |
| XMM2 | multimeter, DC current | a, out |

| Read off | Ours | Theory |
|---|---|---|
| XMM1 | 3.836 V | 3.837 V |
| XMM2 | 816.4 µA | 816.3 µA |

### 2. Resistance of a network

The multimeter on resistance, with no supply in the circuit.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 1k | a: a, b: b |
| R2 | 2.2k | a: b, b: 0 |
| R3 | 4.7k | a: a, b: 0 |
| XMM1 | multimeter, resistance | a, 0 |

| Read off | Ours | Theory |
|---|---|---|
| XMM1 | 1.904 kΩ | 1.904 kΩ |

### 3. RC low-pass on a sine

AC voltage, the delay between two oscilloscope channels, and the Bode plotter.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 1k | a: in, b: out |
| C1 | 100n | a: out, b: 0 |
| XFG1 | function generator, sine, 1kHz, amplitude 1V (peak), offset 0V | in, 0, open |
| XMM1 | multimeter, AC voltage | out, 0 |
| XBP1 | Bode plotter, 10Hz to 1MHz | in, 0, out, 0 |

| Read off | Ours | Theory |
|---|---|---|
| XMM1 | 597.6 mV | 598.7 mV |
| Oscilloscope: how much later `out` rises through 0 than `in` | 89.37 µs | 89.28 µs |
| XBP1: where the gain is −3.01 dB | 1.591 kHz | 1.592 kHz |
| XBP1: gain at 100 kHz | -35.96 dB | -35.96 dB |

### 4. RC on a square wave

The oscilloscope: the lowest and highest points of a triangle-like wave.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 1k | a: in, b: out |
| C1 | 1u | a: out, b: 0 |
| XFG1 | function generator, square, 1kHz, amplitude 2.5V (peak), offset 2.5V | in, 0, open |

| Read off | Ours | Theory |
|---|---|---|
| Oscilloscope: highest of `out` | 3.112 V | 3.112 V |
| Oscilloscope: lowest of `out` | 1.888 V | 1.888 V |
| Oscilloscope: frequency | 1 kHz | 1 kHz |

### 5. Series resonance

A narrow peak in the Bode plotter, and its phase.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| L1 | 10m | a: in, b: x |
| C1 | 100n | a: x, b: out |
| R1 | 100 | a: out, b: 0 |
| XFG1 | function generator, sine, 5kHz, amplitude 1V (peak), offset 0V | in, 0, open |
| XBP1 | Bode plotter, 100Hz to 1MHz | in, 0, out, 0 |

| Read off | Ours | Theory |
|---|---|---|
| XBP1: frequency of the top | 5.035 kHz | 5.033 kHz |
| XBP1: lower −3.01 dB point | 4.3 kHz | 4.3 kHz |
| XBP1: upper −3.01 dB point | 5.891 kHz | 5.891 kHz |

### 6. Power in an inductive load

The wattmeter: real power and the power factor.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 10 | a: x, b: y |
| L1 | 47m | a: y, b: 0 |
| XFG1 | function generator, sine, 50Hz, amplitude 10V (peak), offset 0V | in, 0, open |
| XWM1 | wattmeter: voltage +, voltage −, current +, current − | in, 0, in, x |

| Read off | Ours | Theory |
|---|---|---|
| XWM1: power | 1.572 W | 1.572 W |
| XWM1: power factor | 0.5608 | 0.5608 |

### 7. Rectifier with a capacitor

A diode, and the ripple that is left. Read off after 0.5 s.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| D1 | DCMP | a: in, k: out |
| C1 | 100u | a: out, b: 0 |
| R1 | 1k | a: out, b: 0 |
| XFG1 | function generator, sine, 50Hz, amplitude 10V (peak), offset 0V | in, 0, open |
| XMM1 | multimeter, DC voltage | out, 0 |
| XMM2 | multimeter, AC voltage | out, 0 |

```spice
.model DCMP D(IS=1e-14 N=1 RS=0.1 CJO=10p TT=5n)
```

| Read off | Ours | ngspice |
|---|---|---|
| XMM1 (DC) | 8.521 V | 8.52 V |
| XMM2 (AC) | 452.6 mV | 452.6 mV |
| Oscilloscope: highest of `out` | 9.274 V | 9.274 V |
| Oscilloscope: lowest of `out` | 7.753 V | 7.753 V |

### 8. Transistor amplifier

A bias point, a small gain and its two corner frequencies.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| C1 | 10u | a: in, b: b |
| R1 | 47k | a: vcc, b: b |
| R2 | 10k | a: b, b: 0 |
| RC | 4.7k | a: vcc, b: c |
| RE | 1k | a: e, b: 0 |
| CE | 100u | a: e, b: 0 |
| Q1 | QCMP | c: c, b: b, e: e |
| V1 | DC supply, 12V | vcc, 0 |
| XFG1 | function generator, sine, 1kHz, amplitude 10mV (peak), offset 0V | in, 0, open |
| XBP1 | Bode plotter, 1Hz to 100MHz | in, 0, c, 0 |

```spice
.model QCMP NPN(IS=1e-14 BF=200 VAF=100 CJE=10p CJC=4p TF=0.4n)
```

| Read off | Ours | ngspice |
|---|---|---|
| DC voltage of `c`, before the wave starts | 5.507 V | 5.509 V |
| DC voltage of `b` | 2.05 V | 2.05 V |
| DC voltage of `e` | 1.388 V | 1.388 V |
| XBP1: gain of the flat part | 47.46 dB | 47.46 dB |
| XBP1: lower −3.01 dB point | 86.09 Hz | 86.09 Hz |
| XBP1: upper −3.01 dB point | 15.9 MHz | 15.9 MHz |

### 9. Amplifier with feedback

An operational amplifier written out as a sub-circuit (gain 100 000, 1 MHz), ten times and inverting.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 1k | a: in, b: n |
| R2 | 10k | a: n, b: out |
| U1 | ACMP | p: 0, n: n, out: out |
| XFG1 | function generator, sine, 1kHz, amplitude 100mV (peak), offset 0V | in, 0, open |
| XMM1 | multimeter, AC voltage | out, 0 |
| XBP1 | Bode plotter, 10Hz to 10MHz | in, 0, out, 0 |

```spice
.subckt ACMP p n out
e1 x 0 p n 100k
r1 x y 1k
c1 y 0 15.91549u
e2 out 0 y 0 1
.ends
```

| Read off | Ours | Theory |
|---|---|---|
| XMM1 | 706.1 mV | 707.1 mV |
| XBP1: gain at 10 Hz | 20.00 dB | 20.00 dB |
| XBP1: −3.01 dB point | 90.92 kHz | 90.91 kHz |

### 10. MOSFET with an inductive load

Switching, with a diode over the load. Read off after 10 ms.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 10 | a: vdd, b: x |
| L1 | 1m | a: x, b: d |
| D1 | DCMP | a: d, k: vdd |
| M1 | MCMP | d: d, g: g, s: 0 |
| V1 | DC supply, 12V | vdd, 0 |
| XFG1 | function generator, square, 10kHz, amplitude 5V (peak), offset 5V | g, 0, open |

```spice
.model DCMP D(IS=1e-14 N=1 RS=0.1 CJO=10p TT=5n)
```

```spice
.model MCMP NMOS(LEVEL=1 VTO=2 KP=0.5 LAMBDA=0.01)
```

| Read off | Ours | ngspice |
|---|---|---|
| Oscilloscope: highest of `d` | 12.9 V | 12.9 V |
| Oscilloscope: lowest of `x` | 4.943 V | 4.946 V |
| Oscilloscope: highest of `x` | 8.06 V | 8.062 V |
| DC voltage of `x` | 6.501 V | 6.503 V |

### 11. Two transistors that oscillate

An astable multivibrator: whether it starts, and its frequency. Read off after 50 ms.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| R1 | 1k | a: vcc, b: c1 |
| R2 | 47k | a: vcc, b: b2 |
| R3 | 47k | a: vcc, b: b1 |
| R4 | 1k | a: vcc, b: c2 |
| C1 | 10n | a: c1, b: b2 |
| C2 | 15n | a: c2, b: b1 |
| Q1 | QCMP | c: c1, b: b1, e: 0 |
| Q2 | QCMP | c: c2, b: b2, e: 0 |
| V1 | DC supply, 5V | vcc, 0 |

```spice
.model QCMP NPN(IS=1e-14 BF=200 VAF=100 CJE=10p CJC=4p TF=0.4n)
```

| Read off | Ours | ngspice |
|---|---|---|
| Oscilloscope: frequency of `c1` | 1.175 kHz | 1.174 kHz |
| Oscilloscope: highest of `c1` | 5.008 V | 5 V |
| Oscilloscope: lowest of `b1` | -4.275 V | -4.266 V |

### 12. A counter and a filter

Digital beside analogue: a CD4017 (pins by their function), and its carry output through an RC.

| Part or instrument | Value or setting | Nets |
|---|---|---|
| U1 | CD4017 | clk: clk, inh: 0, clr: 0, q0: q0, q3: q3, co: co, vcc: vdd, gnd: 0 |
| R1 | 10k | a: co, b: out |
| C1 | 100n | a: out, b: 0 |
| V1 | DC supply, 5V | vdd, 0 |
| XCK1 | clock, 10kHz, 5V, 50 % | clk |
| XMM1 | multimeter, DC voltage | out, 0 |
| XMM2 | multimeter, AC voltage | out, 0 |

| Read off | Ours | Theory |
|---|---|---|
| Logic analyser: frequency of `q0` | 1 kHz | 1 kHz |
| Logic analyser: how long `q0` is high | 100 µs | 100 µs |
| Logic analyser: from `q0` going high to `q3` going high | 300 µs | 300 µs |
| XMM1 (DC) | 2.495 V | 2.5 V |
| XMM2 (AC) | 343 mV |  |
