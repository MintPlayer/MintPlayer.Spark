import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  checkMap,
  compareNumbers,
  footprintPreview,
  mapByNumber,
  padNumbers,
  PackPinType,
  symbolPreview,
  type GatePins,
  type PackFootprint,
  type PackSymbol,
  type PinPadRow,
} from '@mintplayer/mercator-pcb';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardComponent, BsCardHeaderComponent } from '@mintplayer/ng-bootstrap/card';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import type { SparkDetailContext } from '@mintplayer/ng-spark/panels';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import { gatesOf, packagesOf, padsTyped, pinPadsAttribute, pinPadsOf, PIN_PAD_TYPE, rowTypeResolver, sameMap, withPackage, type PackageRow } from './pcb-component-rows';
import { PartPreviewComponent } from './part-preview.component';
import { failureText, readFootprint, readSymbol } from './pcb-parts';

/** A pin's type by its value, as the texts name it (`app.pcbPinType<Name>`). */
const PIN_TYPE_NAMES = new Map(Object.entries(PackPinType).map(([name, value]) => [value, name]));

/** A row of the table: a gate's pin and the pads it lands on in the package chosen. */
interface PinLine {
  readonly gate: string;
  readonly pin: string;
  readonly name: string;
  readonly type: string;
  readonly pads: readonly string[];
  /** Whether a pad it names is not on the footprint. */
  readonly wrong: boolean;
}

/**
 * The pin-to-pad map of a PCB component (docs/mercator_pcb_PRD.md §5.4 L7, D6, D19): for the package chosen, each gate's symbol beside
 * the footprint, and the table of pins and the pads they land on. Pointing at a row marks its pin and pads in the pictures. "Map by
 * number" fills each pin that has no pad with the pad of its number, and the panel lists what is left: pins with no pad, pads with no
 * pin, and rows naming a pin or pad that is gone. It saves the map alone, with the etag the page loaded, and asks the page to reload.
 */
@Component({
  selector: 'app-pcb-component-pins',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsCardComponent,
    BsCardHeaderComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    FormsModule,
    PartPreviewComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-component-pins.component.html',
  styleUrl: './pcb-component-pins.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbComponentPinsComponent {
  readonly context = input.required<SparkDetailContext>();

  private readonly spark = inject(SparkService);
  private readonly lang = inject(SparkLanguageService);

  protected readonly colors = Color;
  protected readonly gates = computed(() => gatesOf(this.context().item));
  protected readonly packages = computed(() => packagesOf(this.context().item));
  private readonly loadedMap = computed(() => pinPadsOf(this.context().item));
  /** The map as edited; a reload of the page starts it again from what was saved. */
  protected readonly map = linkedSignal<PackageRow[]>(() => this.loadedMap());
  protected readonly dirty = computed(() => !sameMap(this.map(), this.loadedMap()));
  /** The package shown: the one chosen while it is still there, else the first (the default, D19). */
  protected readonly chosen = linkedSignal<readonly { name: string }[], string>({
    source: () => this.packages(),
    computation: (packages, previous) => (previous !== undefined && packages.some((p) => p.name === previous.value) ? previous.value : (packages[0]?.name ?? '')),
  });
  protected readonly canEdit = computed(() => this.context().item.can?.edit !== false && this.context().deleted !== 'only');

  /** The parts read so far, by drawing id; a part that could not be read is absent and named in `failed`. */
  private readonly symbols = signal<ReadonlyMap<string, PackSymbol>>(new Map());
  private readonly footprints = signal<ReadonlyMap<string, PackFootprint>>(new Map());
  protected readonly reading = signal(false);
  protected readonly failed = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly saveFailed = signal<string | null>(null);
  /** The row pointed at, whose pin and pads the pictures mark. */
  protected readonly pointed = signal<{ gate: string; pin: string } | null>(null);

  private readonly gatePins = computed<GatePins[]>(() =>
    this.gates().map((gate) => ({ gate: gate.name, pins: gate.symbol === null ? [] : (this.symbols().get(gate.symbol)?.pins ?? []) })),
  );
  protected readonly package = computed(() => this.packages().find((p) => p.name === this.chosen()) ?? null);
  protected readonly footprint = computed(() => {
    const id = this.package()?.footprint ?? null;
    return id === null ? null : (this.footprints().get(id) ?? null);
  });
  protected readonly pads = computed(() => {
    const footprint = this.footprint();
    return footprint === null ? [] : padNumbers(footprint);
  });
  private readonly packageRows = computed<PinPadRow[]>(() => this.map().filter((row) => row.package === this.chosen()));
  /** Whether every part the package needs was read: only then can the map be checked or filled. */
  protected readonly ready = computed(() => {
    const gates = this.gates();
    return (
      this.footprint() !== null &&
      gates.length > 0 &&
      gates.every((gate) => gate.symbol !== null && this.symbols().has(gate.symbol))
    );
  });
  protected readonly lines = computed<PinLine[]>(() => {
    const pads = new Set(this.pads());
    const rows = this.packageRows();
    // Each gate's pins by number, as a datasheet lists them: the symbol keeps them by side (inputs left, outputs right).
    return this.gatePins().flatMap(({ gate, pins }) =>
      [...pins].sort((a, b) => compareNumbers(a.number, b.number)).map((pin) => {
        const mapped = rows.filter((row) => row.gate === gate && row.pin === pin.number).map((row) => row.pad);
        return {
          gate,
          pin: pin.number,
          name: pin.name,
          type: PIN_TYPE_NAMES.get(pin.pinType) ?? 'Unspecified',
          pads: mapped,
          wrong: this.ready() && mapped.some((pad) => !pads.has(pad)),
        };
      }),
    );
  });
  protected readonly check = computed(() => (this.ready() ? checkMap(this.gatePins(), this.pads(), this.packageRows()) : null));
  protected readonly unmappedText = computed(() => (this.check()?.unmappedPins ?? []).map(({ gate, pin }) => (gate === '' ? pin : `${gate}.${pin}`)).join(', '));
  protected readonly unusedText = computed(() => (this.check()?.unusedPads ?? []).join(', '));
  protected readonly multiGate = computed(() => this.gates().length > 1);

  protected readonly symbolPictures = computed(() =>
    this.gates().map((gate) => {
      const symbol = gate.symbol === null ? undefined : this.symbols().get(gate.symbol);
      return { gate: gate.name, name: gate.symbolName ?? '', preview: symbol === undefined ? null : symbolPreview(symbol) };
    }),
  );
  protected readonly footprintPicture = computed(() => {
    const footprint = this.footprint();
    return footprint === null ? null : footprintPreview(footprint);
  });
  protected markedPins(gate: string): readonly string[] {
    const pointed = this.pointed();
    return pointed !== null && pointed.gate === gate ? [pointed.pin] : [];
  }
  protected readonly markedPads = computed(() => {
    const pointed = this.pointed();
    return pointed === null ? [] : this.packageRows().filter((row) => row.gate === pointed.gate && row.pin === pointed.pin).map((row) => row.pad);
  });

  constructor() {
    // Reads every part the component names that was not read yet. A part is a drawing of the user's; a gone one stays unread.
    effect(() => {
      const symbols = this.gates().flatMap((gate) => (gate.symbol === null ? [] : [{ id: gate.symbol, name: gate.symbolName ?? gate.symbol }]));
      const footprints = this.packages().flatMap((p) => (p.footprint === null ? [] : [{ id: p.footprint, name: p.footprintName ?? p.footprint }]));
      untracked(() => void this.read(symbols, footprints));
    });
  }

  private async read(symbols: readonly { id: string; name: string }[], footprints: readonly { id: string; name: string }[]): Promise<void> {
    const newSymbols = symbols.filter(({ id }) => !this.symbols().has(id));
    const newFootprints = footprints.filter(({ id }) => !this.footprints().has(id));
    if (newSymbols.length === 0 && newFootprints.length === 0) return;
    this.reading.set(true);
    const problems: string[] = [];
    await Promise.all([
      ...newSymbols.map(async ({ id, name }) => {
        try {
          const symbol = await readSymbol(id, name);
          this.symbols.update((all) => new Map(all).set(id, symbol));
        } catch (error) {
          problems.push(`${name}: ${failureText(error, this.lang)}`);
        }
      }),
      ...newFootprints.map(async ({ id, name }) => {
        try {
          const footprint = await readFootprint(id, name);
          this.footprints.update((all) => new Map(all).set(id, footprint));
        } catch (error) {
          problems.push(`${name}: ${failureText(error, this.lang)}`);
        }
      }),
    ]);
    this.reading.set(false);
    this.failed.set(problems.length === 0 ? null : problems.join('; '));
  }

  protected typeText(type: string): string {
    return this.lang.t(`app.pcbPinType${type}`);
  }

  /** The pads typed for one pin, in place of what it had. */
  protected setPads(gate: string, pin: string, typed: string): void {
    const pads = padsTyped(typed);
    const kept = this.packageRows().filter((row) => !(row.gate === gate && row.pin === pin));
    const next = [...kept, ...pads.map((pad) => ({ gate, pin, pad }))];
    this.map.update((map) => withPackage(map, this.chosen(), this.inTableOrder(next)));
  }

  /** Fills each pin without a pad with the pad of its number, and drops the rows that name a pin or pad that is gone. */
  protected mapByNumber(): void {
    if (!this.ready()) return;
    this.map.update((map) => withPackage(map, this.chosen(), mapByNumber(this.gatePins(), this.pads(), this.packageRows())));
  }

  /** Drops the rows that name a gate, pin or pad that is gone. */
  protected removeUnknown(): void {
    const key = (row: PinPadRow): string => [row.gate, row.pin, row.pad].join('\u0000');
    const unknown = new Set((this.check()?.unknownRows ?? []).map(key));
    this.map.update((map) => withPackage(map, this.chosen(), this.packageRows().filter((row) => !unknown.has(key(row)))));
  }

  protected revert(): void {
    this.map.set(this.loadedMap());
    this.saveFailed.set(null);
  }

  protected async save(): Promise<void> {
    const { item, type, id } = this.context();
    this.saving.set(true);
    this.saveFailed.set(null);
    try {
      const types = await this.spark.getEntityTypes();
      const parent = types.find((candidate) => candidate.id === this.context().entityType.id) ?? this.context().entityType;
      const resolve = rowTypeResolver(parent, types);
      const rowType = resolve(PIN_PAD_TYPE);
      if (rowType === undefined) throw new Error(`The model has no ${PIN_PAD_TYPE}.`);
      const attribute = pinPadsAttribute(item, this.map(), rowType, resolve);
      await this.spark.update(type, id, { id: item.id, etag: item.etag, name: item.name, objectTypeId: item.objectTypeId, attributes: [attribute] });
      await this.context().reload();
    } catch (error) {
      this.saveFailed.set(fillText(this.lang.t('app.pcbPinsSaveFailed'), failureText(error, this.lang)));
    } finally {
      this.saving.set(false);
    }
  }

  /** Rows in the table's order (gate, then pin, as the symbols have them), so a saved map reads as the table does. */
  private inTableOrder(rows: readonly PinPadRow[]): PinPadRow[] {
    const order = new Map(this.lines().map((line, i) => [`${line.gate}\u0000${line.pin}`, i]));
    return [...rows].sort((a, b) => (order.get(`${a.gate}\u0000${a.pin}`) ?? Number.MAX_SAFE_INTEGER) - (order.get(`${b.gate}\u0000${b.pin}`) ?? Number.MAX_SAFE_INTEGER));
  }
}
