import { computed, inject, Injectable, signal } from '@angular/core';
import { PCB_RULE_NAMES, sizesOf, type PcbMakerFacts, type PcbRuleName, type PcbSizes } from '@mintplayer/mercator-snap';
import type { PersistentObject } from '@mintplayer/ng-spark/models';
import { SparkService } from '@mintplayer/ng-spark/services';
import { rowValue } from '../../library/library-nodes';
import { UserSettingsService } from '../../preferences/user-settings.service';

// Who makes boards, and what they can make (docs/mercator_pcb_quality_PRD.md Q-D21d to Q-D21h). The makers are documents on the server, which the list
// "PCB makers" shows; the account keeps which one the user's boards are for, and the sizes that were drawn with last for each.

/** The query of the makers a user may choose: the shared ones and their own. */
const MAKERS_QUERY = 'pcb-makers';
const MAKER_TYPE = 'pcbmaker';
const TAKE = 100;

/** A maker in the list. */
export interface MakerRow {
  readonly id: string;
  readonly name: string;
}

const BOTTOM_PARTS: Readonly<Record<string, PcbMakerFacts['bottomParts']>> = { SeenFromAbove: 'above', SeenFromBelow: 'below' };

/** A maker's document as the board and the forms take it. */
export function makerFacts({ id, attributes }: Pick<PersistentObject, 'id' | 'attributes'>): PcbMakerFacts {
  const values = new Map(attributes.map(({ name, value }) => [name, value as unknown]));
  const number = (name: string): number => (typeof values.get(name) === 'number' ? (values.get(name) as number) : 0);
  const text = (name: string): string => (typeof values.get(name) === 'string' ? (values.get(name) as string) : '');
  return {
    id: id ?? '',
    name: text('Name'),
    checked: text('CheckedOn').slice(0, 10),
    // `minClearance` is the attribute `MinClearance`.
    minimums: Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, number(name.charAt(0).toUpperCase() + name.slice(1))])) as Record<PcbRuleName, number>,
    platesHoles: values.get('PlatesHoles') === true,
    viaDrills: text('ViaDrills').split(/\s+/).map(Number).filter((drill) => drill > 0),
    maxThickness: number('MaxBoardThickness'),
    maxCopper: number('MaxCopperLayers'),
    fileNames: text('FileNames').toLowerCase(),
    bottomParts: BOTTOM_PARTS[text('BottomParts')] ?? '',
    start: { clearance: number('StartClearance'), trackWidth: number('StartTrackWidth'), viaDiameter: number('StartViaDiameter'), viaDrill: number('StartViaDrill') },
  };
}

@Injectable({ providedIn: 'root' })
export class PcbMakersService {
  private readonly spark = inject(SparkService);
  private readonly settings = inject(UserSettingsService);

  /** The makers to choose from; null until they are read. */
  readonly list = signal<readonly MakerRow[] | null>(null);
  readonly signedIn = this.settings.signedIn;

  private readonly stored = computed(() => this.settings.stored() as { readonly pcbMaker?: unknown; readonly pcbSizes?: unknown } | null);

  /**
   * Who makes the user's boards: a maker's id, empty when they said that they don't know yet, null when nobody asked. Undefined while the settings
   * are not there, and for a visitor.
   */
  readonly account = computed<string | null | undefined>(() => {
    const stored = this.stored();
    if (stored === null || this.settings.status() !== 'loaded' || !this.signedIn()) return undefined;
    return typeof stored.pcbMaker === 'string' ? stored.pcbMaker : null;
  });

  /** Reads the list. One that cannot be read stays as it was. */
  async load(): Promise<void> {
    if (!this.signedIn()) return;
    const rows: MakerRow[] = [];
    try {
      for (let skip = 0; ; skip += TAKE) {
        const { items = [] } = await this.spark.executeQuery(MAKERS_QUERY, { skip, take: TAKE });
        rows.push(...items.map((item) => ({ id: item.id, name: String(rowValue(item, 'Name') ?? '') })));
        if (items.length < TAKE) break;
      }
      this.list.set(rows);
    } catch {
      this.list.update((before) => before ?? []);
    }
  }

  /** A maker as their document is now; null when it is gone, or was never the user's to see. */
  async facts(id: string): Promise<PcbMakerFacts | null> {
    if (id === '' || !this.signedIn()) return null;
    try {
      return makerFacts(await this.spark.get(MAKER_TYPE, id));
    } catch {
      return null;
    }
  }

  /** The sizes the user drew with last on a board of this maker (Q-D21e). */
  lastSizes(maker: string): PcbSizes | null {
    const stored = this.stored()?.pcbSizes;
    const found: unknown = Array.isArray(stored) ? stored.find((sizes: { maker?: unknown } | null) => sizes?.maker === maker) : undefined;
    if (found === undefined) return null;
    const sizes = sizesOf(found as PcbSizes);
    return Object.values(sizes).every((size) => typeof size === 'number' && size > 0) ? sizes : null;
  }

  /** Keeps who makes the user's boards; empty for "I don't know yet". Rejects when it can't be saved. */
  setAccount(maker: string): Promise<void> {
    return this.settings.save({ pcbMaker: maker });
  }

  /** Keeps the sizes that were drawn with last for a maker. One that can't be saved is only not remembered. */
  async remember(maker: string, sizes: PcbSizes): Promise<void> {
    if (this.account() === undefined || JSON.stringify(this.lastSizes(maker)) === JSON.stringify(sizesOf(sizes))) return;
    await this.settings.save({ pcbSizes: [{ maker, ...sizesOf(sizes) }] }).catch(() => undefined);
  }
}
