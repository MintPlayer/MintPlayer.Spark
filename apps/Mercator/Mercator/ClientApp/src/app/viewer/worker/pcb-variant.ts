import { PcbParameter, type Entity, type PcbDesign, type PcbPart, type PcbVariant } from '@mintplayer/mercator-cad';

// Assembly variants (docs/mercator_pcb_PRD.md §5.9 A10): one board, several fittings. The active variant says, per part, whether it is
// fitted and which parameters (a value, an order number) it has instead of the part's own. A part a variant does not name is fitted with
// its own parameters. A part not fitted stays on the board and in the fab's copper; only the BOM, the pick-and-place file and the
// assembly drawing leave it out or cross it.

/** The design's active variant, or null when it has none (or names one it has not). */
export function activeVariant(design: PcbDesign): PcbVariant | null {
  if (design.activeVariant === '') return null;
  const active = design.activeVariant.toUpperCase();
  return design.variants.find((variant) => variant.name.toUpperCase() === active) ?? null;
}

/** "Do not populate": a DNP (or DNF) parameter that is set. */
export const isDnp = (value: string): boolean => /^(1|y|yes|true|x|dnp)$/i.test(value.trim());

/** Whether the active variant leaves the part off: not fitted there, or a DNP parameter set (§5.9 A10). */
export function leftOff(design: PcbDesign, part: PcbPart, variant: PcbVariant | null = activeVariant(design)): boolean {
  const { fitted, parameters } = variantPart(design, part, variant);
  return !fitted || parameters.some((parameter) => ['DNP', 'DNF'].includes(parameter.name.toUpperCase()) && isDnp(parameter.value));
}

/**
 * The copies of the parts the active variant leaves off (§5.9 A10), each with the cross over its extent: the two diagonals, as
 * x0, y0, x1, y1 runs. `bounds` gives a copy's extent, null when it draws nothing.
 */
export function unfittedCrosses(
  design: PcbDesign,
  copies: readonly Entity[],
  bounds: (entity: Entity) => readonly [number, number, number, number] | null,
): { entity: Entity; part: PcbPart; runs: number[] }[] {
  const variant = activeVariant(design);
  const crossed: { entity: Entity; part: PcbPart; runs: number[] }[] = [];
  for (const entity of copies) {
    const part = entity.pcb?.part;
    if (part === null || part === undefined || entity.owner === null || !leftOff(design, part, variant)) continue;
    const box = bounds(entity);
    if (box === null) continue;
    const [minX, minY, maxX, maxY] = box;
    crossed.push({ entity, part, runs: [minX, minY, maxX, maxY, minX, maxY, maxX, minY] });
  }
  return crossed;
}

/** A part as the active variant fits it: whether it is fitted, and its parameters with the variant's put over its own. */
export function variantPart(design: PcbDesign, part: PcbPart, variant: PcbVariant | null = activeVariant(design)): { fitted: boolean; parameters: PcbParameter[] } {
  const entry = variant?.parts.find((candidate) => candidate.part === part.id);
  if (entry === undefined) return { fitted: true, parameters: part.parameters };
  const parameters = part.parameters.map((own) => entry.parameters.find((over) => over.name.toUpperCase() === own.name.toUpperCase()) ?? own);
  for (const over of entry.parameters) {
    if (!parameters.some((parameter) => parameter.name.toUpperCase() === over.name.toUpperCase())) parameters.push(Object.assign(new PcbParameter(), { name: over.name, value: over.value }));
  }
  return { fitted: entry.fitted, parameters };
}
