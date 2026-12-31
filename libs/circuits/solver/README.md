# @mintplayer/circuit-solver

Simulates electronic circuits: the operating point, the course in time, and sweeps over a voltage or a frequency. Plain JavaScript without
dependencies. The same engine is published for .NET as `MintPlayer.Circuits`; both are made from one source.

```js
import { Engine } from '@mintplayer/circuit-solver/engine';
import { Resistor } from '@mintplayer/circuit-solver/passive';
import { Diode } from '@mintplayer/circuit-solver/semiconductors';
import { Source } from '@mintplayer/circuit-solver/sources';

// 5 V, a resistor of 1 kΩ and a diode to ground. Node 0 is ground.
const engine = new Engine(2);
engine.add(new Source(1, 0, 5));
engine.add(new Resistor(1, 2, 1000));
engine.add(new Diode(2, 0, 1e-14, 1, 0));
engine.setup();

engine.start();
console.log(engine.x[2]); // 0.693

while (engine.t < 1e-3 && engine.step(1e-3)) { /* engine.x holds the voltages at engine.t */ }
```

| Module | What is in it |
|---|---|
| `engine` | the engine, and `Device` for a part of your own |
| `passive`, `links` | resistor, capacitor, coupled coils; switch, delay line |
| `sources`, `waves`, `formulas` | sources: steady, sine, pulse, points, or a formula of other voltages and currents |
| `semiconductors`, `fets` | diode, bipolar transistor, power MOSFET; JFET, MOSFET of levels 1 to 3 |
| `logic` | gates, flip-flops, a latch, counters and a shift register beside the analogue circuit, joined to it by pins |
| `sweeps` | over a frequency (`SmallSignal`) and over a source (`DcSweep`) |
| `traces` | the samples of a run, and what a meter, an oscilloscope or a logic analyser makes of them (`Recorder`) |
| `flowchart` | a chart of blocks that sets and reads a chip's pins (`Flow`, `checkFlow`, `FlowRun`); it needs no engine |

A part can be changed while it runs: set its value, then call `engine.jump()`.

**A simulation is no proof.** It says nothing about heat, safety, isolation or creepage.
