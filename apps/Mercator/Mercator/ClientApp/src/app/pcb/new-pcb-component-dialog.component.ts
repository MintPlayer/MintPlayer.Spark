import { ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  checkMap,
  defaultPinTable,
  footprintPreview,
  makeBoxSymbol,
  makeFootprint,
  mapByNumber,
  padNumbers,
  parsePinTable,
  prefixFor,
  symbolPreview,
  WizardChipKind,
  WizardDensity,
  type PackFootprint,
  type PackSymbol,
} from '@mintplayer/mercator-pcb';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { dictToNestedPo } from '@mintplayer/ng-spark/models';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { PartPreviewComponent } from './part-preview.component';
import { rowTypeResolver } from './pcb-component-rows';
import { failureText, listParts, partId, readFootprint, readSymbol, type ListedPart } from './pcb-parts';
import { CHIP_SIZES, FAMILIES, familyOf, newComponentUrl, pinsFor, SOD_CODES, wizardInputOf } from './wizard-choices';

/** A decimal as typed (a comma too), or null while it is none. */
const decimal = (text: string): number | null => (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/u.test(text.trim()) ? Number(text.trim().replace(',', '.')) : null);

/** A pin table for a footprint of the user's: a pin per pad, by its number. */
const padsTable = (footprint: PackFootprint): string => padNumbers(footprint).map((pad) => `${pad}\t~\tunspecified`).join('\n');

/**
 * "New component" (docs/mercator_pcb_PRD.md §5.4 L7, D17): the name, the package and the pins, and out come the footprint, a box symbol
 * and the component with its pins mapped to the pads by number.
 * - **The package** comes from the footprint wizard (a family and what it asks), or is one of the user's footprints.
 * - **The pins** are a pin table, pasted or typed (filled in for the package), or one of the user's symbols.
 * - **Create** makes the new drawings first, then the component. If a step fails, the drawings it made are deleted, so nothing is left
 *   halfway. It only ever makes new drawings, so a part the user edited is never written over.
 */
@Component({
  selector: 'app-new-pcb-component-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    PartPreviewComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './new-pcb-component-dialog.component.html',
  styleUrl: './new-pcb-component-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewPcbComponentDialogComponent {
  readonly closed = output<void>();

  private readonly spark = inject(SparkService);
  private readonly uploads = inject(DrawingUploadService);
  private readonly lang = inject(SparkLanguageService);
  private readonly router = inject(Router);

  protected readonly colors = Color;
  protected readonly families = FAMILIES;
  protected readonly chipSizes = CHIP_SIZES;
  protected readonly sodCodes = SOD_CODES;
  protected readonly chipKinds = Object.entries(WizardChipKind).map(([name, value]) => ({ name, value }));
  protected readonly densities = Object.entries(WizardDensity).map(([name, value]) => ({ name, value }));

  protected readonly name = signal('');
  protected readonly library = signal('');
  protected readonly value = signal('');
  protected readonly footprintFrom = signal<'wizard' | 'mine'>('wizard');
  protected readonly symbolFrom = signal<'table' | 'mine'>('table');
  protected readonly family = signal<number>(FAMILIES[0].value);
  protected readonly chipKind = signal<number>(WizardChipKind.Resistor);
  protected readonly chipSize = signal('0603');
  protected readonly sodCode = signal('123');
  protected readonly pinsText = signal(String(FAMILIES[0].defaultPins));
  protected readonly rows = signal(1);
  protected readonly pitchText = signal('');
  protected readonly density = signal<number>(WizardDensity.Nominal);
  protected readonly myFootprint = signal<string | null>(null);
  protected readonly mySymbol = signal<string | null>(null);

  protected readonly footprints = signal<readonly ListedPart[]>([]);
  protected readonly symbols = signal<readonly ListedPart[]>([]);
  private readonly picked = signal<{ footprint: PackFootprint | null; symbol: PackSymbol | null }>({ footprint: null, symbol: null });
  protected readonly busy = signal(false);
  protected readonly failed = signal<string | null>(null);

  protected readonly familyChoice = computed(() => familyOf(this.family()));
  protected readonly input = computed(() =>
    wizardInputOf({
      family: this.family(),
      chipKind: this.chipKind(),
      chipSize: this.chipSize(),
      sodCode: this.sodCode(),
      pins: decimal(this.pinsText()) ?? this.familyChoice().defaultPins,
      rows: this.rows(),
      pitch: decimal(this.pitchText()) ?? 0,
      density: this.density(),
    }),
  );
  /** The pin count the package gets, when it differs from what was typed. */
  protected readonly pinsUsed = computed(() => {
    const typed = decimal(this.pinsText());
    const used = pinsFor(this.familyChoice(), typed ?? this.familyChoice().defaultPins);
    return typed === used ? null : used;
  });
  protected readonly footprint = computed<PackFootprint | null>(() => (this.footprintFrom() === 'wizard' ? makeFootprint(this.input()) : this.picked().footprint));
  /** The prefix: what the package suggests (R, C, D, Q, U, J) until the user types one. */
  protected readonly prefix = linkedSignal(() => (this.footprintFrom() === 'wizard' ? prefixFor(this.input()) : 'U'));
  /** The pin table: filled in for the package, until the user changes it. */
  protected readonly pinTable = linkedSignal(() => {
    if (this.footprintFrom() === 'wizard') return defaultPinTable(this.input());
    const footprint = this.picked().footprint;
    return footprint === null ? '' : padsTable(footprint);
  });
  private readonly table = computed(() => parsePinTable(this.pinTable()));
  /** What the table could not read as given: a report, never a stop, since the rest is read and the preview shows the symbol made. */
  protected readonly tableNotes = computed(() => (this.symbolFrom() === 'table' ? this.table().errors : []));
  protected readonly symbol = computed<PackSymbol | null>(() => {
    if (this.symbolFrom() === 'mine') return this.picked().symbol;
    const rows = this.table().rows;
    return rows.length === 0 ? null : makeBoxSymbol(this.name().trim() || '?', rows);
  });
  protected readonly map = computed(() => {
    const footprint = this.footprint();
    const symbol = this.symbol();
    if (footprint === null || symbol === null) return null;
    const gates = [{ gate: '', pins: symbol.pins }];
    const pads = padNumbers(footprint);
    const rows = mapByNumber(gates, pads, []);
    return { rows, check: checkMap(gates, pads, rows) };
  });
  protected readonly unmappedText = computed(() => (this.map()?.check.unmappedPins ?? []).map(({ pin }) => pin).join(', '));
  protected readonly unusedText = computed(() => (this.map()?.check.unusedPads ?? []).join(', '));
  protected readonly footprintPicture = computed(() => {
    const footprint = this.footprint();
    return footprint === null ? null : footprintPreview(footprint);
  });
  protected readonly symbolPicture = computed(() => {
    const symbol = this.symbol();
    return symbol === null ? null : symbolPreview(symbol);
  });
  protected readonly canCreate = computed(() => this.name().trim() !== '' && this.map() !== null && !this.busy());

  constructor() {
    void this.list();
    // One of the user's parts, read when it is picked.
    effect(() => {
      const footprint = this.footprintFrom() === 'mine' ? this.myFootprint() : null;
      const symbol = this.symbolFrom() === 'mine' ? this.mySymbol() : null;
      untracked(() => void this.readPicked(footprint, symbol));
    });
  }

  private async list(): Promise<void> {
    try {
      const [footprints, symbols] = await Promise.all([listParts('PcbFootprint'), listParts('PcbSymbol')]);
      this.footprints.set(footprints);
      this.symbols.set(symbols);
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    }
  }

  private async readPicked(footprintKey: string | null, symbolKey: string | null): Promise<void> {
    try {
      const nameOf = (parts: readonly ListedPart[], key: string) => parts.find((part) => part.key === key)?.name ?? key;
      const [footprint, symbol] = await Promise.all([
        footprintKey === null ? null : readFootprint(partId(footprintKey), nameOf(this.footprints(), footprintKey)),
        symbolKey === null ? null : readSymbol(partId(symbolKey), nameOf(this.symbols(), symbolKey)),
      ]);
      this.picked.set({ footprint, symbol });
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    }
  }

  protected setFamily(value: number): void {
    this.family.set(value);
    this.pinsText.set(String(familyOf(value).defaultPins));
    this.pitchText.set('');
  }

  protected async create(): Promise<void> {
    const footprint = this.footprint();
    const symbol = this.symbol();
    const map = this.map();
    if (!this.canCreate() || footprint === null || symbol === null || map === null) return;
    this.busy.set(true);
    this.failed.set(null);
    const made: string[] = [];
    try {
      const name = this.name().trim();
      // The footprint and the symbol, each a new drawing of its own, or one of the user's.
      let footprintId: string;
      let packageName: string;
      if (this.footprintFrom() === 'wizard') {
        const part = await this.uploads.makePcbPart(footprint.name, { kind: 'PcbFootprint', footprint });
        made.push(part.key);
        footprintId = partId(part.key);
        packageName = part.name;
      } else {
        const key = this.myFootprint()!;
        footprintId = partId(key);
        packageName = this.footprints().find((part) => part.key === key)?.name ?? footprint.name;
      }
      let symbolId: string;
      if (this.symbolFrom() === 'table') {
        const part = await this.uploads.makePcbPart(name, { kind: 'PcbSymbol', symbol });
        made.push(part.key);
        symbolId = partId(part.key);
      } else {
        symbolId = partId(this.mySymbol()!);
      }
      // Then the component: one gate, one package, its pins on the pads of their numbers, and a Value (D19).
      const types = await this.spark.getEntityTypes();
      const componentType = types.find((type) => type.name === 'PcbComponent');
      if (componentType === undefined) throw new Error('The model has no PcbComponent.');
      const resolve = rowTypeResolver(componentType, types);
      const po = dictToNestedPo(
        {
          Name: name,
          Prefix: this.prefix().trim() || 'U',
          Library: this.library().trim() || null,
          Gates: [{ Name: '', Symbol: symbolId }],
          Footprints: [{ Name: packageName, Footprint: footprintId }],
          PinPads: map.rows.map((row) => ({ Package: packageName, Gate: row.gate, Pin: row.pin, Pad: row.pad })),
          Parameters: [{ Name: 'Value', Value: this.value().trim() }],
        },
        componentType,
        resolve,
      );
      // A create takes no id: the server makes one (the empty one dictToNestedPo gives is not used).
      const created = await this.spark.create(componentType.id, po);
      if (created === null) throw new Error(this.lang.t('app.pcbNewCancelled'));
      const here = this.router.parseUrl(this.router.url);
      this.closed.emit();
      if (created.href !== undefined) void this.router.navigateByUrl(newComponentUrl(this.router.parseUrl(created.href), here));
    } catch (error) {
      for (const key of made) await this.uploads.discard(key);
      this.failed.set(fillText(this.lang.t('app.pcbNewFailed'), failureText(error, this.lang)));
    } finally {
      this.busy.set(false);
    }
  }
}
