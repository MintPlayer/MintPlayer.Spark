import { PcbStackKind, PcbStackLayer, PcbStackup, type PcbBoard } from '@mintplayer/mercator-cad';
import { genericStackup, Stackup } from '@mintplayer/mercator-pcb';

// The board's stack-up (docs/mercator_pcb_PRD.md §5.9 A1, A4, D9): its own when STACKUP set one, else the generic FR-4 stack-up
// for its copper count and thickness (stackup.pg). Its heights give a via's span its length (DRC's skew and length groups), and its
// dielectrics the impedance of a width.

const KINDS: Record<PcbStackKind, string> = {
  [PcbStackKind.Copper]: 'copper',
  [PcbStackKind.Prepreg]: 'prepreg',
  [PcbStackKind.Core]: 'core',
  [PcbStackKind.SolderMask]: 'soldermask',
  // The kernel's stack-up has no silkscreen: its thickness counts for nothing it computes.
  [PcbStackKind.Silkscreen]: '',
};

const STACK_KINDS: Record<string, PcbStackKind> = {
  copper: PcbStackKind.Copper,
  prepreg: PcbStackKind.Prepreg,
  core: PcbStackKind.Core,
  soldermask: PcbStackKind.SolderMask,
};

/** A board's stack-up as the kernel takes it. A stack-up with another number of copper layers than the board is the preset's. */
export function boardStackup(board: Pick<PcbBoard, 'rules' | 'stackup'>, copperCount: number): Stackup {
  const own = board.stackup;
  if (own !== null && own.layers.filter((layer) => layer.kind === PcbStackKind.Copper).length === copperCount) {
    const stackup = new Stackup();
    for (const layer of own.layers) {
      const kind = KINDS[layer.kind];
      if (kind !== '') stackup.addLayer(kind, layer.name, layer.material, layer.thickness, layer.permittivity, layer.lossTangent);
    }
    return stackup;
  }
  return genericStackup(Math.max(1, copperCount), board.rules.boardThickness);
}

/** A kernel stack-up as a board stores it (STACKUP's starting point when the board has none). */
export function storedStackup(stackup: Stackup): PcbStackup {
  return Object.assign(new PcbStackup(), {
    layers: stackup.layers.map((layer) =>
      Object.assign(new PcbStackLayer(), {
        kind: STACK_KINDS[layer.kind] ?? PcbStackKind.Core,
        name: layer.name,
        material: layer.material,
        thickness: layer.thickness,
        permittivity: layer.epsilonR,
        lossTangent: layer.lossTangent,
        copper: layer.copperIndex,
      }),
    ),
  });
}

/** How long a via's span is through the board: between the middles of its two copper layers. */
export const viaHeight = (stackup: Stackup, from: number, to: number): number => (from === to ? 0 : stackup.heightBetween(Math.min(from, to), Math.max(from, to)));
