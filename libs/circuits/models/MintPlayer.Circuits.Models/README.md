# MintPlayer.Circuits.Models

Models of electronic parts for `MintPlayer.Circuits`. Published for JavaScript as `@mintplayer/circuit-models`; both are made from one source.

```csharp
using MintPlayer.Circuits.Models;
using MintPlayer.Circuits.Spice;

var part = CatalogModule.find("IRF540")!;
var circuit = new Circuit(Library.read(part.sheet.text("irf540")));

// 10 V at the gate, and 1 A through a lamp of 12 ohm.
circuit.elements("""
    v1 supply 0 12
    r1 supply d 12
    v2 g 0 10
    x1 d g 0 irf540
    """);
circuit.finish().start();
Console.WriteLine(circuit.voltage("d")); // 0.057

Console.WriteLine($"{part.maker}: {part.link}");
```

- **These are our own models, not the makers' SPICE models.** `part.link` names the datasheet whose numbers went in. It is empty for a generic part,
  which has the usual numbers of its family.
- **Each model with a datasheet was asked for figures of that sheet that it was not made from.** `part.misses` names what it does not give. For a
  power MOSFET that is its switching times.
- `parts()` lists them, `part.sheet.pins()` gives the order of the pins, and `part.sheet.text(name)` the model as a SPICE sub-circuit.
- A part of your own: fill in a `DiodeSheet`, `BipolarSheet`, `MosfetSheet`, `OpAmpSheet` or another one with the numbers of its datasheet.

**A simulation is no proof.** It says nothing about heat, safety, isolation or creepage.
