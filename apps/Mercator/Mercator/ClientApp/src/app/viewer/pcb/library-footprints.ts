import type { PartPreview } from '@mintplayer/mercator-pcb';
import type { LibraryFootprint } from '@mintplayer/mercator-snap';
import type { SparkService } from '@mintplayer/ng-spark/services';
import { builtInRow, componentVariants, splitUpstream, type ComponentVariant, type PartRow } from '../../pcb/parts-library';
import type { PcbPartsLibraryService } from '../../pcb/pcb-parts-library.service';
import { placeChoice } from '../../pcb/place-component';

// The footprints Mercator ships for a component of a design (docs/mercator_multi_board_PRD.md D42): the prototype's resistors stand with their legs in
// holes, the product's are 0805. The component in the design is a copy of the user's own, and that one knows the shipped component it was copied from.

/** A shipped component, and the footprints it can have. */
export interface ShippedFootprints {
  readonly row: PartRow;
  readonly variants: readonly ComponentVariant[];
}

export class LibraryFootprints {
  constructor(
    private readonly library: PcbPartsLibraryService,
    private readonly spark: SparkService,
  ) {}

  /** What fits the component with this id in the user's library; null when it is no copy of a shipped one. */
  async of(libraryId: string): Promise<ShippedFootprints | null> {
    if (libraryId === '') return null;
    const item = await this.spark.get('pcbcomponent', libraryId);
    const upstream = item.attributes.find(({ name }) => name === 'Upstream')?.value as string | null | undefined;
    const origin = splitUpstream(upstream ?? '');
    if (origin === null) return null;
    const { entries } = await this.library.index();
    const entry = entries.find(({ kind, source, library, name }) => kind === 'component' && source === origin.source && library === origin.library && name === origin.name);
    if (entry === undefined) return null;
    const row = builtInRow(entry);
    const { component } = await this.library.builtIn(row);
    if (component === undefined) return null;
    const variants = component.footprints.length > 0 ? componentVariants(component) : await this.library.fittingVariants(row);
    return { row, variants };
  }

  /** The footprint as a picture. */
  async picture({ row }: ShippedFootprints, variant: ComponentVariant): Promise<PartPreview | null> {
    const [{ footprint }, { footprintPreview }] = await Promise.all([this.library.shipped(row, variant.index).then((shipped) => this.library.drawingsOf(shipped)), import('@mintplayer/mercator-pcb')]);
    return footprint === null ? null : footprintPreview(footprint);
  }

  /** The footprint as the design takes it. It becomes the user's own first, as a placed part does, so the design never depends on the packs. */
  async take({ row }: ShippedFootprints, variant: ComponentVariant): Promise<LibraryFootprint | null> {
    const [shipped, { rows }] = await Promise.all([this.library.shipped(row, variant.index), this.library.myParts()]);
    const { id } = await this.library.ownComponent(shipped, rows);
    const { source } = await placeChoice(await this.spark.get('pcbcomponent', id));
    const [footprint] = source.footprints;
    // Its blocks are the gates' symbols first, and the footprints after them.
    const payload = source.blocks[new Set(source.gates.map(({ block }) => block)).size];
    return footprint === undefined || payload === undefined ? null : { ...footprint, payload };
  }
}
