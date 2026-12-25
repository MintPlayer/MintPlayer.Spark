import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { PCB_RULE_NAMES, sizesOf, type PcbMakerCopy, type PcbMakerFacts, type PcbRuleName, type PcbSizes } from '@mintplayer/mercator-snap';
import type { PersistentObject } from '@mintplayer/ng-spark/models';
import { SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { rowValue } from '../../library/library-nodes';
import { UserSettingsService } from '../../preferences/user-settings.service';

// Who makes boards, and what they can make (docs/mercator_pcb_quality_PRD.md Q-D21d to Q-D21h). The makers are documents on the server, which the list
// "PCB makers" shows; the account keeps which one the user's boards are for, and the sizes that were drawn with last for each.

/** The query of the makers a user may choose: the shared ones and their own. */
const MAKERS_QUERY = 'pcb-makers';
const MAKER_TYPE = 'pcbmaker';
const TAKE = 100;
const MYSELF_URL = '/api/mercator/pcb-makers/myself';

/** A maker in the list. */
export interface MakerRow {
  readonly id: string;
  readonly name: string;
}

/** What the user can do who makes their own boards (docs/mercator_pcb_capabilities_PRD.md C-D7): how two sides are joined, and the rest. */
export interface MakerAbilities {
  /** `none` leaves one layer of copper. */
  readonly vias: 'rivets' | 'wires' | 'none';
  readonly platesHoles: boolean;
  readonly viasUnderParts: boolean;
}

/** The same, read from the maker that they are, as the server does. */
export const abilitiesOf = ({ maxCopper, viaDrills, platesHoles, viasUnderParts }: PcbMakerCopy): MakerAbilities => ({
  vias: maxCopper === 1 ? 'none' : viaDrills.length > 0 ? 'rivets' : 'wires',
  platesHoles,
  viasUnderParts,
});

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
    // Only a maker who says that they can't.
    viasUnderParts: values.get('ViasUnderParts') !== false,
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
  private readonly http = inject(HttpClient);

  /** The makers to choose from; null until they are read. */
  readonly list = signal<readonly MakerRow[] | null>(null);
  readonly signedIn = this.settings.signedIn;
  /** Whose list it is: a visitor has the shared makers alone. Undefined until one is read. */
  private readonly listOf = signal<string | null | undefined>(undefined);
  /** The list is there, and it is this user's. */
  readonly fresh = computed(() => this.settings.account() === undefined || (this.list() !== null && this.listOf() === this.settings.account()));

  private readonly stored = computed(() => this.settings.stored() as { readonly pcbMaker?: unknown; readonly pcbSizes?: unknown; readonly pcbMyself?: unknown } | null);

  /** The id of the maker that the user is themselves, who is there once they said what they can do; null for a visitor. */
  readonly myself = computed<string | null>(() => {
    const id = this.stored()?.pcbMyself;
    return this.signedIn() && typeof id === 'string' ? id : null;
  });

  /**
   * Who makes the user's boards: a maker's id, empty when they said that they don't know yet, null when nobody asked. Undefined while the settings
   * are not there, and for a visitor.
   */
  readonly account = computed<string | null | undefined>(() => {
    const stored = this.stored();
    if (stored === null || this.settings.status() !== 'loaded' || !this.signedIn()) return undefined;
    return typeof stored.pcbMaker === 'string' ? stored.pcbMaker : null;
  });

  /** Reads the list, a visitor's too. One that cannot be read stays as it was. */
  async load(): Promise<void> {
    const account = this.settings.account();
    if (account === undefined) return;
    this.listOf.set(account);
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
    if (id === '') return null;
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

  /** Keeps what the user can do themselves. Gives the maker that they are; rejects when it can't be saved. */
  async setMyself(abilities: MakerAbilities): Promise<string> {
    const { id } = await firstValueFrom(this.http.put<{ readonly id: string }>(MYSELF_URL, abilities));
    void this.load();
    return id;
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
