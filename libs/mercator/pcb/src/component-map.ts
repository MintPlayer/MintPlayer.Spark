import { PackPadKind, type PackFootprint, type PackPin } from './generated/pack';

// The pin-to-pad map of a component's package (docs/mercator_pcb_PRD.md §5.4 L7): the rows of the Spark entity PcbComponentPinPad,
// one row per pin and pad, so a pin on two pads has two rows. A gate is named by its gate name; a component with one unnamed gate
// uses ''.

/** A gate's pins. */
export interface GatePins {
  readonly gate: string;
  readonly pins: readonly PackPin[];
}

/** One row of the map: the pin of a gate lands on a pad. */
export interface PinPadRow {
  readonly gate: string;
  readonly pin: string;
  readonly pad: string;
}

/** What is wrong with a map. */
export interface MapCheck {
  /** Pins with no valid row: no row at all, or only rows that name a pad that does not exist. */
  readonly unmappedPins: readonly { gate: string; pin: string }[];
  /** Pads that no valid row names. */
  readonly unusedPads: readonly string[];
  /** Rows that name a gate, pin or pad that does not exist. */
  readonly unknownRows: readonly PinPadRow[];
}

const CHUNK = /\d+|\D+/g;

/** Natural order of pin and pad numbers: "2" before "10", "A1" before "A10" before "B1", plain text otherwise. */
export function compareNumbers(a: string, b: string): number {
  const left = a.match(CHUNK) ?? [];
  const right = b.match(CHUNK) ?? [];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i];
    const y = right[i];
    if (x === y) continue;
    const bothNumbers = /^\d/.test(x) && /^\d/.test(y);
    if (bothNumbers && Number(x) !== Number(y)) return Number(x) - Number(y);
    return x < y ? -1 : 1;
  }
  if (left.length !== right.length) return left.length - right.length;
  return a === b ? 0 : a < b ? -1 : 1;
}

/** The distinct numbers of the pads that can carry a pin: not a plain hole, not an aperture, not unnumbered. Natural order. */
export function padNumbers(footprint: PackFootprint): string[] {
  const numbers = new Set<string>();
  for (const pad of footprint.pads) {
    if (pad.kind === PackPadKind.Hole || pad.kind === PackPadKind.Aperture || pad.number === '') continue;
    numbers.add(pad.number);
  }
  return [...numbers].sort(compareNumbers);
}

/**
 * Keeps every row whose gate, pin and pad exist, and gives each pin that has none left the pad of its own number, when there is
 * one. A pin number in two gates (a shared power pin) maps in both. Ordered by gate, then by pin as the gate lists them.
 */
export function mapByNumber(gates: readonly GatePins[], pads: readonly string[], rows: readonly PinPadRow[]): PinPadRow[] {
  const known = new Set(pads);
  const result: PinPadRow[] = [];
  for (const gate of gates) {
    for (const pin of gate.pins) {
      const kept: PinPadRow[] = [];
      for (const row of rows) {
        if (row.gate === gate.gate && row.pin === pin.number && known.has(row.pad) && !kept.some((k) => k.pad === row.pad)) kept.push(row);
      }
      if (kept.length === 0 && known.has(pin.number)) kept.push({ gate: gate.gate, pin: pin.number, pad: pin.number });
      result.push(...kept);
    }
  }
  return result;
}

/** Finds the pins without a pad, the pads without a pin and the rows that point at nothing. */
export function checkMap(gates: readonly GatePins[], pads: readonly string[], rows: readonly PinPadRow[]): MapCheck {
  const known = new Set(pads);
  const pinsOf = new Map(gates.map((g) => [g.gate, new Set(g.pins.map((p) => p.number))]));
  const unknownRows: PinPadRow[] = [];
  const valid: PinPadRow[] = [];
  for (const row of rows) {
    if (pinsOf.get(row.gate)?.has(row.pin) === true && known.has(row.pad)) valid.push(row);
    else unknownRows.push(row);
  }
  const unmappedPins: { gate: string; pin: string }[] = [];
  for (const gate of gates) {
    for (const pin of gate.pins) {
      if (!valid.some((r) => r.gate === gate.gate && r.pin === pin.number)) unmappedPins.push({ gate: gate.gate, pin: pin.number });
    }
  }
  const used = new Set(valid.map((r) => r.pad));
  return { unmappedPins, unusedPads: pads.filter((p) => !used.has(p)), unknownRows };
}
