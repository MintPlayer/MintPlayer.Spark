import { PcbNet, type PcbComponent, type PcbDesign } from '@mintplayer/mercator-cad';

// The board kept in step with the schematic (docs/mercator_pcb_PRD.md D4, §5.6 B2): what the board must change after an edit, as a
// plan the worker applies inside the user's command. A part is one id across the design: its gates on the sheets and its footprint on
// the board carry the same `PcbPart.id`. A net keeps its `PcbNet.id` while its pads stay mostly the same, so a track stays on its net
// while a label is renamed or a pin moves.

/** A part as the schematic has it, once per part (its gates share it). */
export interface SchematicPartFacts {
  readonly id: number;
  readonly component: number;
  readonly designator: string;
  /** The footprint block the part chose (D19); empty for a part without one. */
  readonly footprint: string;
}

/** A footprint on the board: the INSERT's handle, its part, its block and the net of each of its pads. */
export interface BoardPartFacts {
  readonly handle: string;
  readonly id: number;
  readonly footprint: string;
  readonly padNets: readonly (readonly [pad: string, net: number])[];
  /** Placed on the board first (`PcbPart.boardFirst`, D26): kept while the schematic has no gate of its part. */
  readonly waiting?: boolean;
  /**
   * The pad numbers its block has now. Given, the footprint's pads are exactly these: a pad a library update took away loses its
   * entry, a new one gets its net (followups PRD D3). Without it, the pads its nets list.
   */
  readonly pads?: readonly string[];
}

/** A pin of the netlist as the sync reads it: its part, its gate and its number. */
export interface NetPin {
  readonly part: number;
  readonly gate: string;
  readonly number: string;
}

/** A net of the netlist: its name and its pins. */
export interface NetFacts {
  readonly name: string;
  readonly pins: readonly NetPin[];
}

/** What the board must change. */
export interface BoardSyncPlan {
  /** The footprints of parts the schematic no longer has (or that lost their footprint). */
  readonly remove: readonly string[];
  /** The footprints whose part chose another footprint: the new block, the place kept. */
  readonly swap: readonly { readonly handle: string; readonly footprint: string }[];
  /** The footprints whose pads' nets changed, with all their pads' nets as they are now. */
  readonly padNets: readonly { readonly handle: string; readonly padNets: readonly (readonly [string, number])[] }[];
  /** The design's nets as they are now, by id. */
  readonly nets: readonly PcbNet[];
  /** Whether `nets` differs from the design's. */
  readonly netsChanged: boolean;
  /** The parts with a footprint and none on the board: the unplaced tray, in designator order. */
  readonly unplaced: readonly number[];
  /** Each pad's net by `padKey`, for a footprint placed or swapped: its block's pads take their nets from here (0: none). */
  readonly netOfPad: ReadonlyMap<string, number>;
  /**
   * The copper's new net, by the old net it is on, for each old net that is no net any more (followups PRD D1): the net that took
   * most of its pads, or 0 (copper without a net) when none did. Tracks, vias and pours follow it, so a merge or a renumbering never
   * leaves copper on a net that does not exist.
   */
  readonly renumbered: ReadonlyMap<number, number>;
}

/** A footprint's pads with their nets, from its block's pad numbers: what a placed or swapped footprint stores. */
export const footprintPadNets = (plan: BoardSyncPlan, part: number, pads: readonly string[]): (readonly [string, number])[] =>
  [...new Set(pads)].sort((a, b) => naturalOrder.compare(a, b)).map((pad): readonly [string, number] => [pad, plan.netOfPad.get(padKey(part, pad)) ?? 0]);

/** A pad of the board, as one key: its part and its number. */
export const padKey = (part: number, pad: string): string => `${part}:${pad}`;

/** How many changes a plan makes: what a frozen design's banner counts. */
export const planChanges = (plan: BoardSyncPlan): number => plan.remove.length + plan.swap.length + plan.padNets.length + (plan.netsChanged ? 1 : 0);

/** The pads a pin stands for on its part's footprint: the footprint's pin-to-pad map (L7), else the pad numbered as the pin. */
export function pinPads(component: PcbComponent | undefined, footprint: string, gate: string, pin: string): string[] {
  const choice = component?.footprints.find((candidate) => candidate.block === footprint);
  const mapped = choice?.pinPads.find((entry) => entry.gate === gate && entry.pin === pin) ?? choice?.pinPads.find((entry) => entry.pin === pin && entry.gate === '');
  return mapped === undefined ? [pin] : [...mapped.pads];
}

const naturalOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** The pads of the board a net's pins stand for, as `padKey`s. */
export function padsOfNet(design: PcbDesign, parts: ReadonlyMap<number, SchematicPartFacts>, net: NetFacts): string[] {
  const pads = new Set<string>();
  for (const pin of net.pins) {
    const part = parts.get(pin.part);
    if (part === undefined || part.footprint === '') continue;
    const component = design.components.find((candidate) => candidate.id === part.component);
    for (const pad of pinPads(component, part.footprint, pin.gate, pin.number)) pads.add(padKey(part.id, pad));
  }
  return [...pads];
}

/**
 * The plan that brings the board in step: footprints to take away or swap, the pads' nets, the design's nets and the tray. The
 * design is only read. A new net takes the id of the old net it shares the most pads with (each old id once, the largest shares
 * first, an old net of the same name first among equal shares: followups PRD D1), else a new id past every id the design has used.
 */
export function boardSync(design: PcbDesign, parts: readonly SchematicPartFacts[], board: readonly BoardPartFacts[], nets: readonly NetFacts[]): BoardSyncPlan {
  const partsById = new Map(parts.map((part) => [part.id, part]));

  // The netlist as pads of the board: each net's pads, and each pad's net index.
  const netPads = nets.map((net) => ({ name: net.name, pads: padsOfNet(design, partsById, net) }));

  // Each new net's id: the old net that shares the most of its pads, largest shares first.
  const oldNetOfPad = new Map<string, number>();
  for (const footprint of board) for (const [pad, net] of footprint.padNets) if (net !== 0) oldNetOfPad.set(padKey(footprint.id, pad), net);
  const shares: { index: number; old: number; count: number }[] = [];
  netPads.forEach(({ pads }, index) => {
    const counts = new Map<number, number>();
    for (const pad of pads) {
      const old = oldNetOfPad.get(pad);
      if (old !== undefined) counts.set(old, (counts.get(old) ?? 0) + 1);
    }
    for (const [old, count] of counts) shares.push({ index, old, count });
  });
  // Old nets the design names but no pad holds (a board with no footprints yet) match by name.
  const byName = new Map(design.nets.map((net) => [net.name, net.id]));
  const nameOfOld = new Map(design.nets.map((net) => [net.id, net.name]));
  const sameName = (share: { index: number; old: number }): number => (nameOfOld.get(share.old) === netPads[share.index].name ? 1 : 0);
  shares.sort((a, b) => b.count - a.count || sameName(b) - sameName(a) || a.index - b.index || a.old - b.old);
  const idOf = new Map<number, number>();
  const taken = new Set<number>();
  for (const { index, old } of shares) {
    if (idOf.has(index) || taken.has(old)) continue;
    idOf.set(index, old);
    taken.add(old);
  }
  netPads.forEach(({ name, pads }, index) => {
    if (idOf.has(index) || pads.length === 0) return;
    const named = byName.get(name);
    if (named !== undefined && !taken.has(named)) {
      idOf.set(index, named);
      taken.add(named);
    }
  });
  let next = Math.max(0, ...design.nets.map((net) => net.id), ...oldNetOfPad.values()) + 1;
  const oldNets = new Map(design.nets.map((net) => [net.id, net]));
  const newNets: PcbNet[] = [];
  const netOfPad = new Map<string, number>();
  netPads.forEach(({ name, pads }, index) => {
    if (pads.length === 0) return;
    let id = idOf.get(index);
    if (id === undefined) {
      id = next;
      next += 1;
    }
    newNets.push(Object.assign(new PcbNet(), { id, name, netClass: oldNets.get(id)?.netClass ?? 0 }));
    for (const pad of pads) netOfPad.set(pad, id);
  });
  newNets.sort((a, b) => a.id - b.id);
  // The copper of each old net that is no net now: the net that took most of its pads (the shares are sorted), else none.
  const kept = new Set(newNets.map((net) => net.id));
  const renumbered = new Map<number, number>();
  for (const old of new Set([...design.nets.map((net) => net.id), ...oldNetOfPad.values()])) {
    if (kept.has(old)) continue;
    const heir = shares.find((share) => share.old === old && idOf.has(share.index));
    renumbered.set(old, heir === undefined ? 0 : idOf.get(heir.index)!);
  }
  const netsChanged =
    newNets.length !== design.nets.length ||
    newNets.some((net, i) => {
      const old = design.nets[i];
      return old === undefined || old.id !== net.id || old.name !== net.name || old.netClass !== net.netClass;
    });

  // The footprints: gone, swapped, or with other nets on their pads.
  const remove: string[] = [];
  const swap: { handle: string; footprint: string }[] = [];
  const padNets: { handle: string; padNets: (readonly [string, number])[] }[] = [];
  const onBoard = new Set<number>();
  for (const footprint of board) {
    const part = partsById.get(footprint.id);
    // A part placed on the board first waits for its gates (D26): the schematic does not have it yet, and its pads have no net.
    if (part === undefined && footprint.waiting === true) continue;
    if (part === undefined || part.footprint === '') {
      remove.push(footprint.handle);
      continue;
    }
    onBoard.add(part.id);
    if (part.footprint !== footprint.footprint) swap.push({ handle: footprint.handle, footprint: part.footprint });
    const pads = new Set<string>(footprint.pads ?? footprint.padNets.map(([pad]) => pad));
    if (footprint.pads === undefined) for (const key of netOfPad.keys()) if (key.startsWith(`${part.id}:`)) pads.add(key.slice(`${part.id}:`.length));
    const now = [...pads].sort((a, b) => naturalOrder.compare(a, b)).map((pad): readonly [string, number] => [pad, netOfPad.get(padKey(part.id, pad)) ?? 0]);
    const was = new Map(footprint.padNets);
    const changed = now.length !== footprint.padNets.length || now.some(([pad, net]) => was.get(pad) !== net);
    if (changed) padNets.push({ handle: footprint.handle, padNets: now });
  }
  const unplaced = parts
    .filter((part) => part.footprint !== '' && !onBoard.has(part.id))
    .sort((a, b) => naturalOrder.compare(a.designator, b.designator) || a.id - b.id)
    .map((part) => part.id);
  return { remove, swap, padNets, nets: newNets, netsChanged, unplaced, netOfPad, renumbered };
}
