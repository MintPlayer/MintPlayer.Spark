import { PcbNet, type PcbComponent, type PcbDesign } from '@mintplayer/mercator-cad';

// The boards kept in step with the schematic (docs/mercator_pcb_PRD.md D4, §5.6 B2): what they must change after an edit, as a
// plan the worker applies inside the user's command. A design can be built in several ways, its implementations, each with a footprint
// for every part on one of its boards (docs/mercator_multi_board_PRD.md D42): each has a plan of its own, and the nets are planned
// over all of them at once, as a net is one net everywhere (D6). A part is one id across the design: its gates on the sheets and its footprint on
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

/** One implementation as the sync reads it: its parts with the footprints they have in it, its boards' footprints, and the nets. */
export interface SyncSide {
  readonly parts: readonly SchematicPartFacts[];
  readonly board: readonly BoardPartFacts[];
  /** The design's nets in one order for every side: a side's pins may differ, as its connectors are its own. */
  readonly nets: readonly NetFacts[];
}

/** The design's nets as they are after an edit. */
export interface NetPlan {
  /** By id. */
  readonly nets: readonly PcbNet[];
  /** Whether `nets` differs from the design's. */
  readonly netsChanged: boolean;
  /** Each net's id by its place among a side's nets; 0 for one with no pad on any board. */
  readonly ids: readonly number[];
  /**
   * The copper's new net, by the old net it is on, for each old net the schematic has no more (followups PRD D1): the net that took
   * most of its pads, or 0 (copper without a net) when none did. Tracks, vias and pours follow it, so a merge or a renumbering never
   * leaves copper on a net that does not exist.
   */
  readonly renumbered: ReadonlyMap<number, number>;
}

/** What the boards of one implementation must change. */
export interface BoardSyncPlan {
  /** The footprints of parts the schematic no longer has (or that lost their footprint). */
  readonly remove: readonly string[];
  /** The footprints whose part chose another footprint: the new block, the place kept. */
  readonly swap: readonly { readonly handle: string; readonly footprint: string }[];
  /** The footprints whose pads' nets changed, with all their pads' nets as they are now. */
  readonly padNets: readonly { readonly handle: string; readonly padNets: readonly (readonly [string, number])[] }[];
  /** The parts with a footprint and none on the board: the unplaced tray, in designator order. */
  readonly unplaced: readonly number[];
  /** Each pad's net by `padKey`, for a footprint placed or swapped: its block's pads take their nets from here (0: none). */
  readonly netOfPad: ReadonlyMap<string, number>;
}

/** A footprint's pads with their nets, from its block's pad numbers: what a placed or swapped footprint stores. */
export const footprintPadNets = (plan: Pick<BoardSyncPlan, 'netOfPad'>, part: number, pads: readonly string[]): (readonly [string, number])[] =>
  [...new Set(pads)].sort((a, b) => naturalOrder.compare(a, b)).map((pad): readonly [string, number] => [pad, plan.netOfPad.get(padKey(part, pad)) ?? 0]);

/** A pad of the board, as one key: its part and its number. */
export const padKey = (part: number, pad: string): string => `${part}:${pad}`;

/** How many changes a plan makes to the footprints `on` a board: what a frozen board's banner counts. */
export const planChanges = (plan: BoardSyncPlan, on: (handle: string) => boolean = () => true): number =>
  plan.remove.filter(on).length + [...plan.swap, ...plan.padNets].filter(({ handle }) => on(handle)).length;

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

/** A pin with a wire that has no pad on its part's footprint. */
export interface PinWithoutPad extends NetPin {
  readonly designator: string;
  /** The footprint's block. */
  readonly footprint: string;
}

/**
 * The pins that are joined to another one and of whose pads (`pinPads`) none is on their part's footprint: the board never gets that connection, and
 * nothing on the board shows it. `padsOf` gives the pad numbers of a footprint's block; undefined for a block that is not there. Each pin once, also one
 * that several gates share.
 */
export function pinsWithoutPad(design: PcbDesign, parts: readonly SchematicPartFacts[], nets: readonly NetFacts[], padsOf: (footprint: string) => readonly string[] | undefined): PinWithoutPad[] {
  const partsById = partsByIdOf(parts);
  const components = new Map(design.components.map((component) => [component.id, component]));
  const known = new Map<string, ReadonlySet<string> | null>();
  const numbersOf = (footprint: string): ReadonlySet<string> | null => {
    const read = known.get(footprint);
    if (read !== undefined) return read;
    const pads = padsOf(footprint);
    const made = pads === undefined ? null : new Set(pads);
    known.set(footprint, made);
    return made;
  };
  const found = new Map<string, PinWithoutPad>();
  for (const { pins } of nets) {
    if (pins.length < 2) continue;
    for (const pin of pins) {
      const part = partsById.get(pin.part);
      if (part === undefined || part.footprint === '') continue;
      const numbers = numbersOf(part.footprint);
      if (numbers === null) continue;
      const pads = pinPads(components.get(part.component), part.footprint, pin.gate, pin.number);
      if (pads.some((pad) => numbers.has(pad))) continue;
      const key = [pin.part, pin.number, ...pads].join('|');
      if (!found.has(key)) found.set(key, { ...pin, designator: part.designator, footprint: part.footprint });
    }
  }
  return [...found.values()];
}

const partsByIdOf = (parts: readonly SchematicPartFacts[]): Map<number, SchematicPartFacts> => new Map(parts.map((part) => [part.id, part]));

/**
 * The design's nets after an edit, over every implementation's boards. The design is only read. A new net takes the id of the old net it
 * shares the most pads with (each old id once, the largest shares first, an old net of the same name first among equal shares: followups
 * PRD D1), else a new id past every id the design has used. `held` are the nets that a board which does not follow now still has copper on
 * (a frozen one, or one that another tab holds): they stay, whatever the schematic says.
 *
 * `given`: another tab holds the schematic and has given the nets their ids (multi-board PRD §8.2 item 8). They are taken by name then, and
 * the design's nets stay as they are.
 */
export function planNets(design: PcbDesign, sides: readonly SyncSide[], held: ReadonlySet<number> = new Set(), given = false): NetPlan {
  // The netlist as pads of the boards. A part has a footprint in every implementation, so a pad counts once in each.
  const names = sides[0]?.nets.map(({ name }) => name) ?? [];
  const netPads = names.map((name) => ({ name, pads: [] as string[] }));
  const oldNetOfPad = new Map<string, number>();
  sides.forEach(({ parts, board, nets }, side) => {
    const partsById = partsByIdOf(parts);
    nets.forEach((net, index) => netPads[index].pads.push(...padsOfNet(design, partsById, net).map((pad) => `${side}/${pad}`)));
    for (const footprint of board) for (const [pad, net] of footprint.padNets) if (net !== 0) oldNetOfPad.set(`${side}/${padKey(footprint.id, pad)}`, net);
  });

  // Each new net's id: the old net that shares the most of its pads, largest shares first.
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
  for (const { index, old } of given ? [] : shares) {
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
  const ids = netPads.map(({ name, pads }, index) => {
    if (pads.length === 0) return 0;
    let id = idOf.get(index);
    if (id === undefined && given) return 0;
    if (id === undefined) {
      id = next;
      next += 1;
    }
    newNets.push(Object.assign(new PcbNet(), oldNets.get(id), { id, name }));
    return id;
  });
  const now = new Set(newNets.map((net) => net.id));
  // A net goes by its name in another tab, so one that only stays for a held board leaves its name to the net that has it now.
  const inUse = new Set(newNets.map(({ name }) => name));
  for (const net of design.nets) {
    if (!held.has(net.id) || now.has(net.id)) continue;
    let name = net.name;
    for (let n = 2; inUse.has(name); n++) name = `${net.name} (${n})`;
    inUse.add(name);
    newNets.push(name === net.name ? net : Object.assign(new PcbNet(), net, { name }));
  }
  newNets.sort((a, b) => a.id - b.id);
  // The copper of each old net the schematic has no more: the net that took most of its pads (the shares are sorted), else none. A net only
  // a frozen board holds is among them: the other boards' copper leaves it.
  const renumbered = new Map<number, number>();
  for (const old of new Set([...design.nets.map((net) => net.id), ...oldNetOfPad.values()])) {
    if (now.has(old)) continue;
    const heir = shares.find((share) => share.old === old && idOf.has(share.index));
    renumbered.set(old, heir === undefined ? 0 : idOf.get(heir.index)!);
  }
  const netsChanged = !given && (
    newNets.length !== design.nets.length ||
    newNets.some((net, i) => {
      const old = design.nets[i];
      return old === undefined || old.id !== net.id || old.name !== net.name || old.netClass !== net.netClass;
    }));
  return { nets: given ? design.nets : newNets, netsChanged, ids, renumbered };
}

/**
 * The plan that brings one implementation's boards in step with `nets`, planned over all of them: footprints to take away or swap, the
 * pads' nets, and the tray. The design is only read.
 */
export function boardSync(design: PcbDesign, { parts, board, nets }: SyncSide, { ids }: Pick<NetPlan, 'ids'>): BoardSyncPlan {
  const partsById = partsByIdOf(parts);
  const netOfPad = new Map<string, number>();
  nets.forEach((net, index) => {
    for (const pad of padsOfNet(design, partsById, net)) netOfPad.set(pad, ids[index]);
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
  return { remove, swap, padNets, unplaced, netOfPad };
}
