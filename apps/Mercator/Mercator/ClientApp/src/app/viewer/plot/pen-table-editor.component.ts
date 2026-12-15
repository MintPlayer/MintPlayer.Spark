import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PenTableError, readPenTable, writePenTable, type PenTable } from '@mintplayer/mercator-plot/settings';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsColorPickerComponent } from '@mintplayer/ng-bootstrap/color-picker';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { AccountAssetsService } from '../files/account-assets.service';
import { fetchPenTable, type PenTableEntry } from '../files/account-pen-tables';
import { downloadInBrowser } from './plot-controller';
import {
  changedIndices,
  cloneTable,
  commonOf,
  cssColor,
  FILL_OBJECT,
  FILL_SOLID,
  freeName,
  nameTaken,
  patchStyles,
  PEN_ENDS,
  PEN_JOINS,
  penFileName,
  rangeOf,
  readyMade,
  rgbFromHex,
  rgbToHex,
  swatchOf,
  addNamedStyle,
  removeNamedStyle,
  renameNamedStyle,
  type CommonStyle,
  type PenPatch,
  type ReadyMadeId,
} from './pen-table-model';

/** What the dropdown of tables to open offers: a ready-made one, or one of the account's by its id. */
type SourceId = `ready:${ReadyMadeId}` | `account:${string}`;

/**
 * The pen table editor (annotation PRD D15, M13). A table is opened from the account, from a file or from a ready-made one; per colour
 * (CTB) or per style (STB) it says the plotted colour, grey, screening, weight, line end and join and fill, for several styles at once.
 * It is saved in the account under a name, and can be downloaded as a file. It never writes over a table of the same name without
 * asking: the user chooses to replace it or to keep both.
 */
@Component({
  selector: 'app-pen-table-editor',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsColorPickerComponent,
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
    BsTableComponent,
    FormsModule,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pen-table-editor.component.html',
  styleUrl: './pen-table-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PenTableEditorComponent {
  private readonly assets = inject(AccountAssetsService);
  private readonly lang = inject(SparkLanguageService);

  readonly open = input.required<boolean>();
  /** The account's tables, for the list to open from and for the check of a name. */
  readonly tables = input<readonly PenTableEntry[]>([]);
  /** The table to start from, when the dialog opens: an account table's id. */
  readonly startWith = input<string | null>(null);
  /** The table was saved in the account: the page lists the tables again. */
  readonly saved = output<string>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly ends = PEN_ENDS;
  protected readonly joins = PEN_JOINS;
  protected readonly fills = [FILL_OBJECT, FILL_SOLID] as const;
  protected readonly table = signal<PenTable | null>(null);
  protected readonly name = signal('');
  protected readonly selected = signal<ReadonlySet<number>>(new Set());
  protected readonly onlyChanged = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly savedName = signal<string | null>(null);
  /** The name of a table that is in the account and that the user may replace: set after a save was refused for the name. */
  protected readonly askReplace = signal<PenTableEntry | null>(null);
  protected readonly dirty = signal(false);
  private anchor = 0;

  protected readonly readyIds: readonly ReadyMadeId[] = ['colors', 'black', 'grey', 'stb'];

  protected readonly rows = computed(() => {
    const table = this.table();
    if (table === null) return [];
    const shown = this.onlyChanged() ? new Set(changedIndices(table)) : null;
    return table.styles.flatMap((style, index) => (shown === null || shown.has(index) ? [{ index, style }] : []));
  });

  protected readonly common = computed<CommonStyle | null>(() => {
    const table = this.table();
    return table === null ? null : commonOf(table, [...this.selected()]);
  });

  protected readonly nameClash = computed(() => {
    const table = this.table();
    const name = this.name();
    return table !== null && nameTaken(name, table.kind, this.tables()) ? (this.tables().find((t) => t.kind === table.kind && nameTaken(name, table.kind, [t])) ?? null) : null;
  });

  constructor() {
    // The dialog opens on a table of the account, or on the colours as they are.
    effect(() => {
      if (!this.open()) return;
      const start = this.startWith();
      untracked(() => {
        this.savedName.set(null);
        this.error.set(null);
        this.askReplace.set(null);
        const entry = start === null ? null : (this.tables().find((t) => t.id === start) ?? null);
        if (entry !== null) void this.openAccountTable(entry);
        else this.load(readyMade('colors'), '');
      });
    });
  }

  // ------------------------------------------------------------------------------------------------ opening a table

  private load(table: PenTable, name: string): void {
    this.table.set(table);
    this.name.set(name);
    this.selected.set(new Set());
    this.anchor = 0;
    this.dirty.set(false);
    this.askReplace.set(null);
    this.error.set(null);
  }

  protected openSource(id: unknown): void {
    if (typeof id !== 'string') return;
    if (id.startsWith('ready:')) {
      const ready = id.slice(6) as ReadyMadeId;
      this.load(readyMade(ready), '');
      return;
    }
    const entry = this.tables().find((t) => `account:${t.id}` === id);
    if (entry !== undefined) void this.openAccountTable(entry);
  }

  private async openAccountTable(entry: PenTableEntry): Promise<void> {
    this.busy.set(true);
    try {
      const bytes = await fetchPenTable(entry);
      if (bytes === null) throw new Error('The file could not be fetched.');
      this.load(await readPenTable(bytes), entry.name.replace(/\.(ctb|stb)$/i, ''));
    } catch (error) {
      this.error.set(this.say(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async openFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) return;
    this.busy.set(true);
    try {
      this.load(await readPenTable(new Uint8Array(await file.arrayBuffer())), file.name.replace(/\.(ctb|stb)$/i, ''));
    } catch (error) {
      this.error.set(this.say(error));
    } finally {
      this.busy.set(false);
    }
  }

  private say(error: unknown): string {
    if (error instanceof PenTableError) return this.lang.t('app.penFileUnreadable');
    return error instanceof Error ? error.message : String(error);
  }

  // ------------------------------------------------------------------------------------------------ the selection

  protected pick(index: number, on: boolean, shift = false): void {
    const next = new Set(this.selected());
    if (shift && this.anchor !== index) for (const i of rangeOf(this.anchor, index)) (on ? next.add(i) : next.delete(i));
    else if (on) next.add(index);
    else next.delete(index);
    this.anchor = index;
    this.selected.set(next);
  }

  /** A click on a style's name selects it; with shift it selects the range from the last one. */
  protected rowClick(event: MouseEvent, index: number): void {
    if ((event.target as HTMLElement).tagName === 'INPUT') return;
    this.pick(index, event.shiftKey ? true : !this.selected().has(index), event.shiftKey);
  }

  protected selectShown(on: boolean): void {
    this.selected.set(on ? new Set(this.rows().map((r) => r.index)) : new Set());
  }

  // ------------------------------------------------------------------------------------------------ changes

  /** Applies a change to every selected style. */
  protected change(patch: PenPatch): void {
    const table = this.table();
    if (table === null || this.selected().size === 0) return;
    this.table.set(patchStyles(table, this.selected(), patch));
    this.dirty.set(true);
    this.savedName.set(null);
  }

  protected setColor(value: string): void {
    const rgb = rgbFromHex(value);
    if (rgb !== null) this.change({ color: rgb });
  }

  protected useObjectColor(on: boolean): void {
    const first = [...this.selected()][0];
    this.change({ color: on ? null : swatchOf(first ?? 0) });
  }

  protected setNumber(kind: 'screening' | 'weightMm', event: Event): void {
    const value = Number.parseFloat(String((event.target as HTMLInputElement).value).replace(',', '.'));
    if (Number.isFinite(value)) this.change({ [kind]: value });
  }

  protected setChoice(kind: 'end' | 'join' | 'fillStyle', value: unknown): void {
    if (value === 'mixed' || value === null || value === undefined) return;
    this.change({ [kind]: value } as PenPatch);
  }

  protected hexOf(color: CommonStyle['color']): string {
    return color === 'mixed' || color === null ? '#000000' : rgbToHex(color);
  }

  protected css = cssColor;

  protected swatch(index: number, own: readonly number[] | null): string {
    return cssColor((own ?? swatchOf(index)) as [number, number, number]);
  }

  protected labelOf(index: number): string {
    const table = this.table();
    return table?.kind === 'stb' ? (table.styles[index]?.name ?? '') : String(index + 1);
  }

  protected rename(index: number, event: Event): void {
    const table = this.table();
    if (table !== null) {
      this.table.set(renameNamedStyle(table, index, (event.target as HTMLInputElement).value));
      this.dirty.set(true);
    }
  }

  protected addStyle(): void {
    const table = this.table();
    if (table === null) return;
    const added = addNamedStyle(table, this.lang.t('app.penNewStyle'));
    this.table.set(added.table);
    this.selected.set(new Set([added.index]));
    this.dirty.set(true);
  }

  protected removeSelected(): void {
    let table = this.table();
    if (table === null) return;
    for (const index of [...this.selected()].sort((a, b) => b - a)) table = removeNamedStyle(table, index);
    this.table.set(table);
    this.selected.set(new Set());
    this.dirty.set(true);
  }

  protected setDescription(event: Event): void {
    const table = this.table();
    if (table !== null) {
      this.table.set({ ...table, description: (event.target as HTMLInputElement).value });
      this.dirty.set(true);
    }
  }

  protected setName(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value);
    this.askReplace.set(null);
    this.savedName.set(null);
  }

  // ------------------------------------------------------------------------------------------------ saving

  /** The file of the table as it is now. The table is copied first: writing a table adds the weights it uses to its own list. */
  private async bytes(): Promise<{ bytes: Uint8Array; fileName: string } | null> {
    const table = this.table();
    if (table === null) return null;
    return { bytes: await writePenTable(cloneTable(table)), fileName: penFileName(this.name(), table.kind) };
  }

  protected async download(): Promise<void> {
    const made = await this.bytes();
    if (made !== null) downloadInBrowser(new Blob([made.bytes.slice()], { type: 'application/octet-stream' }), made.fileName);
  }

  /** Saves in the account. A name the account has is not written over: the user is asked first (`askReplace`). */
  protected async save(): Promise<void> {
    const table = this.table();
    if (table === null || this.busy()) return;
    const clash = this.nameClash();
    if (clash !== null) {
      this.askReplace.set(clash);
      return;
    }
    await this.upload(null);
  }

  /** The user said to replace the table of the same name. */
  protected async replace(): Promise<void> {
    const old = this.askReplace();
    if (old !== null) await this.upload(old);
  }

  /** The user said to keep both: the table goes in under the next free name. */
  protected async keepBoth(): Promise<void> {
    const table = this.table();
    if (table === null) return;
    this.name.set(freeName(this.name(), table.kind, this.tables()));
    this.askReplace.set(null);
    await this.upload(null);
  }

  private async upload(replacing: PenTableEntry | null): Promise<void> {
    const made = await this.bytes();
    if (made === null) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      // The old table goes only after the new one is written to the server's side of the name: the server refuses a name it has, so the old
      // one is deleted first, and if the upload then fails the user is told that the old one is gone and the new one is still here to save.
      if (replacing !== null) await this.assets.delete(replacing.id);
      const asset = await this.assets.upload(new Blob([made.bytes.slice()]), made.fileName);
      this.askReplace.set(null);
      this.savedName.set(asset.name);
      this.dirty.set(false);
      this.saved.emit(asset.id);
    } catch (error) {
      this.error.set(this.assets.say(error));
    } finally {
      this.busy.set(false);
    }
  }
}
