# MintPlayer.Circuits

Simulates electronic circuits: the operating point, and the course in time. Managed code without dependencies. The same engine is
published for JavaScript as `@mintplayer/circuit-solver`; both are made from one source.

```csharp
using MintPlayer.Circuits;

// 5 V, a resistor of 1 kΩ and a diode to ground. Node 0 is ground.
var engine = new Engine(nodes: 2);
engine.add(new Source(1, 0, 5));
engine.add(new Resistor(1, 2, 1000));
engine.add(new Diode(2, 0, saturation: 1e-14, emission: 1, breakdown: 0));
engine.setup();

if (engine.operatingPoint())
    Console.WriteLine(engine.x[2]); // 0.693

while (engine.t < 1e-3 && engine.step(until: 1e-3)) { /* engine.x holds the voltages at engine.t */ }
```

**A simulation is no proof.** It says nothing about heat, safety, isolation or creepage.
