# MintPlayer.Circuits.Spice

Reads SPICE models and sub-circuits, in PSpice's dialect, into a circuit for `MintPlayer.Circuits`. Published for JavaScript as
`@mintplayer/circuit-spice`; both are made from one source.

```csharp
using MintPlayer.Circuits.Spice;

var library = Library.read("""
    .subckt divider in out params: top=1k bottom=1k
    r1 in out {top}
    r2 out 0 {bottom}
    .ends
    """);

var circuit = new Circuit(library);
circuit.elements("""
    v1 a 0 10
    x1 a b divider params: bottom=3k
    """);
var engine = circuit.finish();

foreach (var problem in circuit.problems)
    Console.WriteLine($"{problem.kind} {problem.subject}, line {problem.line}");

engine.start();
Console.WriteLine(circuit.voltage("b")); // 7.5
```

- **A model text is data.** `.model`, `.subckt`, `.ends`, `.param`, `.func` and `.end` are known. Every other command, such as `.include`, is
  named in `problems` and not carried out; nothing here opens a file. Encrypted texts are recognised and refused.
- **Elements:** R, C, L, K, V, I, E, F, G, H, B, D, Q, J, M (levels 1 to 3), S, W, T and X. Another kind or level is named in `problems`.
- **What is named in `problems` is not in the circuit.** Look there before you trust an answer.
- `ValuesModule.partValue` reads a value as it stands on a schematic, where "1M" is a million. In a SPICE text it is a thousandth
  (`ValuesModule.spiceNumber`).

**A simulation is no proof.** It says nothing about heat, safety, isolation or creepage.
