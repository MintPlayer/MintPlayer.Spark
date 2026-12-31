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

## Logic parts

`@mintplayer/circuit-models/digital` describes the parts that run on the solver's `logic` module: their kind, thresholds, output resistance, delay and
pin numbers. `logicPart(name)` gives one, `logicName('SN74HC00N')` the model of a part's name.

| Models | Parts |
|---|---|
| `74HC`, `74HCT`, `74LS` with `00`, `02`, `04`, `08`, `14`, `32`, `74`, `86`, `132`, `164` | NAND, NOR, inverter, AND, Schmitt inverter, OR, D flip-flop, XOR, Schmitt NAND, shift register |
| `CD4001`, `CD4011`, `CD4013`, `CD4017`, `CD4069`, `CD4070`, `CD4071`, `CD4081`, `CD4093`, `CD40106` | NOR, NAND, D flip-flop, decade counter, inverter, XOR, OR, AND, Schmitt NAND, Schmitt inverter |
| `generic …` | buffer, inverter, Schmitt inverter, AND, NAND, OR, NOR, XOR, XNOR, D flip-flop, JK flip-flop, SR latch, counter, shift register |

The numbers are the usual ones of a family at 5 V. An output reaches both rails, and an input draws no current: a TTL output's lower high level and its
input current are not modelled.

**A simulation is no proof.** It says nothing about heat, safety, isolation or creepage.
