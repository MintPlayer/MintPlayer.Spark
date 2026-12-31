# @mintplayer/circuit-spice

Reads SPICE models and sub-circuits, in PSpice's dialect, into a circuit for `@mintplayer/circuit-solver`, and values as they stand on a
schematic. The same reader is published for .NET as `MintPlayer.Circuits.Spice`.

```js
import { Circuit } from '@mintplayer/circuit-spice/circuit';
import { Library } from '@mintplayer/circuit-spice/library';
import { partValue } from '@mintplayer/circuit-spice/values';

const library = Library.read(`
.subckt divider in out params: top=1k bottom=1k
r1 in out {top}
r2 out 0 {bottom}
.ends`);

const circuit = new Circuit(library);
circuit.elements('v1 a 0 10\nx1 a b divider params: bottom=3k');
const engine = circuit.finish();
for (const problem of circuit.problems) console.log(problem.kind, problem.subject, problem.line);

engine.start();
console.log(circuit.voltage('b')); // 7.5
console.log(partValue('4k7').value); // 4700
```

- **A model text is data.** `.model`, `.subckt`, `.ends`, `.param`, `.func` and `.end` are known. Every other command, such as `.include`, is
  named in `problems` and not carried out; nothing here opens a file. Encrypted texts are recognised and refused.
- **What is named in `problems` is not in the circuit.** Look there before you trust an answer.
- On a schematic "1M" is a million (`partValue`); in a SPICE text it is a thousandth (`spiceNumber`).

**A simulation is no proof.** It says nothing about heat, safety, isolation or creepage.
