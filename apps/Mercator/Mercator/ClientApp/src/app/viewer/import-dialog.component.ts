import { ChangeDetectionStrategy, Component, effect, type ElementRef, input, model, output, signal, viewChild } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { DEFAULT_IMPORT_OPTIONS, type ImportIntoOptions } from '../import/import-into';
import { showFile } from './file-field';
import { HEAD_BYTES, isDrawingFile } from './points/points-file';

/** What the dialog hands over: the file and Pythagoras' options. */
export interface ImportChoice {
  readonly file: File;
  readonly options: ImportIntoOptions;
}

/**
 * The Import dialog (styles PRD D45, D49): a DWG, DXF or Pythagoras file placed into the open drawing. The blocks become symbols, points or
 * their exploded entities; the hatches planes, exploded or skipped; the scale of texts and symbols and the file's units.
 */
@Component({
  selector: 'app-import-dialog',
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
    BsRadioComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './import-dialog.component.html',
  styleUrl: './import-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportDialogComponent {
  readonly open = model(false);
  /** Whether an import runs: the dialog stays open and says so. */
  readonly running = input(false);
  /** The last import's failure or notes, or null. */
  readonly message = input<string | null>(null);
  readonly start = output<ImportChoice>();
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  /** A drawing that was dropped on the open one: the dialog opens with it. */
  readonly dropped = input<File | null>(null);
  /** The file that was picked is no drawing: it may hold survey points, whose import has a dialog of its own. */
  readonly pointsPicked = output<File>();

  protected readonly colors = Color;
  protected readonly blocksChoices = ['symbols', 'points', 'exploded'] as const;
  protected readonly hatchChoices = ['planes', 'exploded', 'skipped'] as const;
  protected readonly file = signal<File | null>(null);
  protected readonly blocks = signal<ImportIntoOptions['blocks']>(DEFAULT_IMPORT_OPTIONS.blocks);
  protected readonly hatches = signal<ImportIntoOptions['hatches']>(DEFAULT_IMPORT_OPTIONS.hatches);
  protected readonly textScale = signal(String(DEFAULT_IMPORT_OPTIONS.textScale));
  protected readonly unitScale = signal(String(DEFAULT_IMPORT_OPTIONS.unitScale));
  protected readonly sourceCrs = signal(DEFAULT_IMPORT_OPTIONS.sourceCrs);

  constructor() {
    effect(() => {
      if (this.dropped() !== null) this.file.set(this.dropped());
    });
    effect(() => {
      const field = this.field();
      const dropped = this.dropped();
      if (field !== undefined && dropped !== null) showFile(field.nativeElement, dropped);
    });
  }

  protected async pick(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0] ?? null;
    const drawing = file === null || isDrawingFile(file.name, new TextDecoder('latin1').decode(await file.slice(0, HEAD_BYTES).arrayBuffer()));
    this.file.set(drawing ? file : null);
    if (!drawing) this.pointsPicked.emit(file);
  }

  protected go(): void {
    const file = this.file();
    if (file === null) return;
    const positive = (text: string, fallback: number): number => (Number(text) > 0 ? Number(text) : fallback);
    this.start.emit({
      file,
      options: {
        blocks: this.blocks(),
        hatches: this.hatches(),
        textScale: positive(this.textScale(), 1),
        unitScale: positive(this.unitScale(), 1),
        sourceCrs: this.sourceCrs().trim(),
      },
    });
  }
}
