// ANNOTATE (docs/mercator_pcb_PRD.md §5.5 C6, D19): the placed parts numbered per prefix, sheet by sheet, top to bottom and left to
// right. The gates of one part (one `PcbPart.id`) share its number (U1A, U1B); a part lies where its first gate lies. Pure: the worker
// reads the placed gates and writes the designators back.

/** A placed gate as ANNOTATE reads it. */
export interface PlacedGate {
  /** The part it is a gate of: the gates of one part share it. */
  readonly part: number;
  /** The sheet's place among the sheets, from 1. */
  readonly sheet: number;
  readonly x: number;
  readonly y: number;
  /** The component's prefix (R, C, U). */
  readonly prefix: string;
  /** The designator it has now (`R?` until numbered). */
  readonly designator: string;
}

/** Whether a designator is numbered: its prefix and a whole number. */
export const isAnnotated = (designator: string, prefix: string): boolean => designator.startsWith(prefix) && /^\d+$/.test(designator.slice(prefix.length));

/**
 * The designators ANNOTATE gives: by part id, only those that change. With `all`, every part is numbered again from 1; else the parts
 * still `?` (or of another prefix) take the lowest numbers their prefix does not use yet. Nobody gets one of the `taken` designators.
 */
export function annotate(gates: readonly PlacedGate[], all: boolean, taken: readonly string[] = []): Map<number, string> {
  // A part is where its first gate is: the first sheet, then the highest, then the leftmost.
  const parts = new Map<number, PlacedGate>();
  for (const gate of gates) {
    const known = parts.get(gate.part);
    if (known === undefined || before(gate, known)) parts.set(gate.part, gate);
  }
  const byPrefix = new Map<string, PlacedGate[]>();
  for (const part of parts.values()) byPrefix.set(part.prefix, [...(byPrefix.get(part.prefix) ?? []), part]);
  const changed = new Map<number, string>();
  for (const [prefix, members] of byPrefix) {
    const kept = all ? [] : members.filter((member) => isAnnotated(member.designator, prefix));
    const used = new Set([...kept.map(({ designator }) => designator), ...taken.filter((designator) => isAnnotated(designator, prefix))].map((designator) => Number(designator.slice(prefix.length))));
    // Two parts of one number: the later keeps it, ANNOTATE all is what fixes that (ERC says so).
    const open = members.filter((member) => !kept.includes(member)).sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : a.part - b.part));
    let next = 1;
    for (const member of open) {
      while (used.has(next)) next++;
      used.add(next);
      const designator = `${prefix}${next}`;
      if (designator !== member.designator) changed.set(member.part, designator);
    }
  }
  return changed;
}

/** Sheet by sheet, top to bottom, left to right. */
function before(a: PlacedGate, b: PlacedGate): boolean {
  if (a.sheet !== b.sheet) return a.sheet < b.sheet;
  if (a.y !== b.y) return a.y > b.y;
  return a.x < b.x;
}
