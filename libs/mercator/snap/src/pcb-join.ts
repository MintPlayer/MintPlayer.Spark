// Two nets a track made one, on the schematic too (docs/mercator_command_ui_PRD.md D42, D48). The board's nets come from the sheets, so a net only
// the board knew would be gone at the next change. The sheets join pins by name: a label on each.

/** A place on a sheet where a label can stand: a pin's end. */
export interface JoinPlace {
  readonly id: number;
  readonly sheet: number;
}

/** A net of the schematic, as much as joining it needs. */
export interface JoinNet {
  readonly name: string;
  /** Whether a label gave it its name. */
  readonly named: boolean;
  /** The rank of that label: 2 a power port, 1 a global one, 0 a local one, -1 none of them. */
  readonly rank: number;
  readonly pins: readonly JoinPlace[];
  /** The sheets a local label of its name stands on. */
  readonly sheets: readonly number[];
}

/** The labels that join two nets: their name, whether they reach every sheet, and the pins they stand at. */
export interface NetJoin {
  readonly name: string;
  readonly global: boolean;
  readonly at: readonly JoinPlace[];
}

/** The name a joined net gets when neither had one: NET1, NET2, the first that nothing has. */
function freshName(taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) if (!taken.has(`NET${n}`)) return `NET${n}`;
}

/** The labels that make `nets` one; null when two of them have a name already, or one has no pin to put a label at. `taken`: the names in use. */
export function joinOf(nets: readonly JoinNet[], taken: ReadonlySet<string>): NetJoin | null {
  const named = nets.filter((net) => net.named);
  if (nets.length < 2 || named.length > 1 || nets.some((net) => net.pins.length === 0)) return null;
  const [base] = named;
  const others = nets.filter((net) => net !== base).map((net) => net.pins[0]);
  if (base !== undefined && base.rank >= 1) return { name: base.name, global: true, at: others };
  if (base !== undefined && base.rank === 0 && others.every(({ sheet }) => base.sheets.includes(sheet))) return { name: base.name, global: false, at: others };
  // The named net's own label does not reach the other pin: one more, at a pin of its own.
  const at = base === undefined ? others : [base.pins[0], ...others];
  return { name: base?.name ?? freshName(taken), global: new Set(at.map(({ sheet }) => sheet)).size > 1, at };
}
