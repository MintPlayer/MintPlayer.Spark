import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { textStyleSpec, type TextStyleOp, type TextStyleSpec } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { entriesOf, newEntry, styleOps, typedNumber, type StyleEntry } from './annotation-forms';

/** What STYLE gives the form. */
export interface TextStylesData {
  readonly styles: readonly TextStyleSpec[];
  readonly current: string | null;
  readonly template: TextStyleSpec;
}

const DEGREES = 180 / Math.PI;

/** The typefaces the app ships fonts for; any other name can be typed, and a font of the drawing is found by its name (D2). */
export const TYPEFACES: readonly string[] = ['Arial', 'Times New Roman', 'Courier New', 'Calibri'];

/**
 * The drawing's text styles (STYLE, annotation PRD D1, D2): make, rename, change and remove them, and choose the current one. The
 * drawing keeps the font names it had; the form says nothing about which free font stands in, the notice on opening does.
 */
@Component({
  selector: 'app-text-styles-dialog',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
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
    TranslateKeyPipe,
  ],
  templateUrl: './text-styles-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TextStylesDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<TextStylesData | undefined>(undefined);
  readonly submitted = output<readonly TextStyleOp[]>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly typefaces = TYPEFACES;
  protected readonly entries = signal<readonly StyleEntry[]>([]);
  protected readonly chosen = signal<number | null>(null);
  protected readonly current = signal<string | null>(null);
  /** The numbers as typed, which may be half a number for a moment. */
  protected readonly typed = signal<Readonly<Record<string, string>>>({});

  protected readonly shown = computed(() => this.entries().filter((entry) => !entry.removed));
  protected readonly entry = computed(() => this.entries().find((candidate) => candidate.id === this.chosen() && !candidate.removed) ?? null);
  protected readonly ops = computed(() => styleOps(this.entries(), { was: this.data()?.current ?? null, now: this.current() }));
  /** A name twice, or none: the form cannot be answered. */
  protected readonly problem = computed(() => {
    const names = this.shown().map((entry) => entry.spec.name.trim().toUpperCase());
    return names.some((name) => name === '') || new Set(names).size !== names.length;
  });

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        const entries = entriesOf(data.styles);
        this.entries.set(entries);
        this.chosen.set(entries[0]?.id ?? null);
        this.current.set(data.current);
        this.typed.set({});
      });
    });
  }

  /** The field's text: what was typed, else the value. */
  protected text(key: 'fixedHeight' | 'widthFactor' | 'oblique', spec: TextStyleSpec): string {
    return this.typed()[`${spec.name}|${key}`] ?? String(key === 'oblique' ? Math.round(spec.oblique * DEGREES * 100) / 100 : spec[key]);
  }

  protected edit(change: Partial<TextStyleSpec>): void {
    const id = this.chosen();
    this.entries.update((entries) => entries.map((entry) => (entry.id === id ? { ...entry, spec: { ...entry.spec, ...change } } : entry)));
  }

  /** A file name (`txt.shx`, `arial.ttf`) is the style's font; any other name is a typeface, whose TrueType file is named after it. */
  protected editFont(value: string): void {
    if (/\.(shx|ttf|otf)$/i.test(value.trim())) this.edit({ font: value.trim(), typeface: null });
    else this.edit({ typeface: value, font: value.trim() === '' ? '' : `${value.trim().toLowerCase().replace(/\s+/g, '')}.ttf` });
  }

  protected editNumber(key: 'fixedHeight' | 'widthFactor' | 'oblique', value: string): void {
    const entry = this.entry();
    if (entry === null) return;
    this.typed.update((typed) => ({ ...typed, [`${entry.spec.name}|${key}`]: value }));
    const number = typedNumber(value);
    if (number === null) return;
    if (key === 'oblique') this.edit({ oblique: number / DEGREES });
    else if (key === 'fixedHeight' ? number >= 0 : number > 0) this.edit({ [key]: number });
  }

  protected add(): void {
    const data = this.data();
    const fresh = newEntry(this.entries(), data?.template ?? textStyleSpec());
    this.entries.update((entries) => [...entries, fresh]);
    this.chosen.set(fresh.id);
  }

  /** A style can go unless it is Standard or the current one; the worker also checks that no text uses it. */
  protected canRemove(entry: StyleEntry): boolean {
    return entry.spec.name.toUpperCase() !== 'STANDARD' && entry.spec.name !== this.current();
  }

  protected remove(): void {
    const entry = this.entry();
    if (entry === null || !this.canRemove(entry)) return;
    this.entries.update((entries) => entries.map((own) => (own.id === entry.id ? { ...own, removed: true } : own)));
    this.chosen.set(this.shown()[0]?.id ?? null);
  }

  protected apply(): void {
    if (!this.problem()) this.submitted.emit(this.ops());
  }
}
