# @mintplayer/circuit-models

Models of electronic parts for `@mintplayer/circuit-solver`. The same models are published for .NET as `MintPlayer.Circuits.Models`.

```js
import { find } from '@mintplayer/circuit-models/catalog';
import { Circuit } from '@mintplayer/circuit-spice/circuit';
import { Library } from '@mintplayer/circuit-spice/library';

const part = find('IRF540');
const circuit = new Circuit(Library.read(part.sheet.text('irf540')));

// 10 V at the gate, and 1 A through a lamp of 12 ohm.
circuit.elements('v1 supply 0 12\nr1 supply d 12\nv2 g 0 10\nx1 d g 0 irf540');
circuit.finish().start();
console.log(circuit.voltage('d')); // 0.057
console.log(part.maker, part.link);
```

- **These are our own models, not the makers' SPICE models.** `part.link` names the datasheet whose numbers went in. It is empty for a generic part.
- `part.misses` names the figures of the datasheet that a model does not give, such as a power MOSFET's switching times.
- `parts()` lists them, and `part.sheet.pins()` gives the order of the pins.

**A simulation is no proof.** It says nothing about heat, safety, isolation or creepage.
