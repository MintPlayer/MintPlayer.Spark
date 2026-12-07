import { ChangeDetectionStrategy, Component, computed, effect, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { StyleDisplay, StyleItemKind, StyleSize } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { StyleDrawingHost } from './style-drawing-host';

/** The kinds, sizes and display modes the dialog offers, with the translation key of each (D3, D4, D5). */
export const STYLE_KINDS: readonly { value: StyleItemKind; label: string }[] = [
  { value: 'symbol', label: 'app.styleKindSymbol' },
  { value: 'lineStyle', label: 'app.styleKindLineStyle' },
  { value: 'pattern', label: 'app.styleKindPattern' },
];
export const STYLE_SIZES: readonly { value: StyleSize; label: string }[] = [
  { value: 'world', label: 'app.styleSizeWorld' },
  { value: 'print', label: 'app.styleSizePrint' },
];
export const STYLE_DISPLAYS: readonly { value: StyleDisplay; label: string }[] = [
  { value: 'printed', label: 'app.styleDisplayPrinted' },
  { value: 'fixed', label: 'app.styleDisplayFixed' },
  { value: 'printedMin', label: 'app.styleDisplayPrintedMin' },
];

/**
 * "Add layer" in a style drawing (docs/mercator_styles_symbols_PRD.md D5): the name, the kind (symbol, line style or
 * pattern), the size (real-world or print), the display mode, and for a symbol Rotatable and Always north. The same
 * dialog edits an item's settings later. The host (`StyleDrawingHost`) holds its state and sends the command.
 */
@Component({
  selector: 'app-style-layer-dialog',
  imports: [
    BsAlertComponent,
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
    BsRadioComponent,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './style-layer-dialog.component.html',
  styleUrl: './style-layer-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StyleLayerDialogComponent {
  readonly host = input.required<StyleDrawingHost>();

  protected readonly colors = Color;
  protected readonly kinds = STYLE_KINDS;
  protected readonly sizes = STYLE_SIZES;
  protected readonly displays = STYLE_DISPLAYS;
  protected readonly name = signal('');
  protected readonly kind = signal<StyleItemKind>('symbol');
  protected readonly size = signal<StyleSize>('print');
  protected readonly display = signal<StyleDisplay>('printed');
  protected readonly rotatable = signal(false);
  protected readonly north = signal(false);
  protected readonly open = computed(() => this.host().dialog() !== null);
  /** Editing an item's settings: its name is not changed here. */
  protected readonly editing = computed(() => this.host().dialog()?.layer != null);
  protected readonly refusalKey = computed(() => {
    const refusal = this.host().dialogRefusal();
    return refusal === null ? null : `app.styleLayerRefusal${refusal.charAt(0).toUpperCase()}${refusal.slice(1)}`;
  });

  constructor() {
    // The dialog opens with the settings the host gives it.
    effect(() => {
      const dialog = this.host().dialog();
      if (dialog === null) return;
      untracked(() => {
        this.name.set(dialog.name);
        this.kind.set(dialog.settings.kind);
        this.size.set(dialog.settings.size);
        this.display.set(dialog.settings.display);
        this.rotatable.set(dialog.settings.rotatable);
        this.north.set(dialog.settings.north);
      });
    });
  }

  protected ok(): void {
    void this.host().confirmLayer(this.name(), {
      kind: this.kind(),
      size: this.size(),
      display: this.display(),
      rotatable: this.kind() === 'symbol' && this.rotatable(),
      north: this.kind() === 'symbol' && this.north(),
    });
  }

  protected cancel(): void {
    this.host().cancelLayer();
  }
}
