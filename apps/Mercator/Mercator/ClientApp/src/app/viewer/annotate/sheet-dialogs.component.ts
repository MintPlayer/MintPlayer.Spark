import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  pageSetup,
  paperSpec,
  PAPER_SIZES,
  type PageSetup,
  type SheetCopyAnswer,
  type SheetDeleteAnswer,
  type SheetFromTemplateAnswer,
  type SheetMoveAnswer,
  type SheetNewAnswer,
  type SheetRenameAnswer,
  type SheetSaveTemplateAnswer,
  type SheetSaveTemplateData,
  type SheetSetupAnswer,
  type SheetTemplate,
  type TemplateText,
} from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { typedNumber } from './annotation-forms';

/** The dialogs of the sheet commands that ask one thing or two (annotation PRD D9, D10, D24): a name, a place, a paper, a template. */
export const SHEET_DIALOG_NAMES = ['sheetNew', 'sheetFromTemplate', 'sheetRename', 'sheetCopy', 'sheetMove', 'sheetDelete', 'sheetSetup', 'sheetSaveTemplate'] as const;
export type SheetDialogKey = (typeof SHEET_DIALOG_NAMES)[number];

export type SheetAnswer = SheetNewAnswer | SheetFromTemplateAnswer | SheetRenameAnswer | SheetCopyAnswer | SheetMoveAnswer | SheetDeleteAnswer | SheetSetupAnswer | SheetSaveTemplateAnswer;

/** A name for a sheet that no sheet has: `Sheet 3` after `Sheet 1` and `Sheet 2`. */
export function freeSheetName(names: readonly string[], word: string): string {
  const taken = new Set(names.map((name) => name.toUpperCase()));
  let n = names.length + 1;
  while (taken.has(`${word} ${n}`.toUpperCase())) n++;
  return `${word} ${n}`;
}

/** The answer of the save-as-template form: the ticked lines with the names they get. */
export function saveTemplateAnswer(sheet: string, templateName: string, texts: readonly TemplateText[], ticked: ReadonlySet<string>, names: Readonly<Record<string, string>>): SheetSaveTemplateAnswer | null {
  if (templateName.trim() === '' || sheet === '') return null;
  return { name: sheet, templateName: templateName.trim(), ticked: texts.filter((text) => ticked.has(text.handle)).map((text) => ({ handle: text.handle, name: names[text.handle] ?? text.proposedName })) };
}

/**
 * The forms of the sheet commands. One component: they share the sheet list, and each is a few fields. The labels are the page's
 * own, the data and the answers are the library's (`sheet-dialogs.ts`).
 */
@Component({
  selector: 'app-sheet-dialogs',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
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
  templateUrl: './sheet-dialogs.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SheetDialogsComponent {
  /** The command's dialog that is open, or null. */
  readonly dialog = input<string | null>(null);
  readonly data = input<unknown>(undefined);
  /** The drawing's sheets in tab order, and the one the user is on. */
  readonly sheets = input<readonly string[]>([]);
  readonly current = input<string | null>(null);
  readonly templates = input<readonly SheetTemplate[]>([]);
  readonly submitted = output<SheetAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly sizes = PAPER_SIZES.map((size) => size.name);
  protected readonly open = computed(() => (SHEET_DIALOG_NAMES as readonly string[]).includes(this.dialog() ?? ''));
  protected readonly name = signal('');
  protected readonly sheet = signal('');
  protected readonly size = signal('A3');
  protected readonly landscape = signal(true);
  protected readonly place = signal('1');
  protected readonly scale = signal('');
  protected readonly template = signal<string | null>(null);
  protected readonly templateName = signal('');
  protected readonly ticked = signal<ReadonlySet<string>>(new Set());
  protected readonly tagNames = signal<Readonly<Record<string, string>>>({});

  protected readonly texts = computed((): readonly TemplateText[] => (this.dialog() === 'sheetSaveTemplate' ? ((this.data() as SheetSaveTemplateData | undefined)?.texts ?? []) : []));

  constructor() {
    effect(() => {
      if (!this.open()) return;
      const [dialog, sheets, current] = [this.dialog(), this.sheets(), this.current()];
      untracked(() => {
        const own = current !== null && sheets.includes(current) ? current : (sheets[0] ?? '');
        this.sheet.set(own);
        this.name.set(dialog === 'sheetCopy' ? freeSheetName(sheets, own) : dialog === 'sheetNew' || dialog === 'sheetFromTemplate' ? freeSheetName(sheets, 'Sheet') : own);
        this.place.set(String(Math.max(sheets.indexOf(own), 0) + 1));
        this.template.set(this.templates()[0]?.name ?? null);
        this.scale.set('');
        this.templateName.set(own);
        this.ticked.set(new Set(this.texts().filter((text) => text.field !== null).map((text) => text.handle)));
        this.tagNames.set({});
      });
    });
  }

  protected tick(handle: string, on: boolean): void {
    this.ticked.update((own) => new Set(on ? [...own, handle] : [...own].filter((item) => item !== handle)));
  }

  protected rename(handle: string, value: string): void {
    this.tagNames.update((own) => ({ ...own, [handle]: value }));
  }

  /** What the open form answers, or null while it cannot. */
  protected readonly answer = computed((): SheetAnswer | null => {
    const [name, sheet] = [this.name().trim(), this.sheet()];
    const spec = paperSpec({ size: this.size(), landscape: this.landscape() });
    switch (this.dialog()) {
      case 'sheetNew':
        return name === '' ? null : { name, setup: pageSetup({ paper: spec }) as PageSetup };
      case 'sheetFromTemplate': {
        const chosen = this.templates().find((own) => own.name === this.template());
        const scale = this.scale().trim() === '' ? null : typedNumber(this.scale());
        if (chosen === undefined || name === '' || (this.scale().trim() !== '' && (scale === null || scale <= 0))) return null;
        return { template: chosen, name, scale };
      }
      case 'sheetRename':
        return sheet === '' || name === '' ? null : { name: sheet, to: name };
      case 'sheetCopy':
        return sheet === '' || name === '' ? null : { name: sheet, to: name };
      case 'sheetMove': {
        const place = typedNumber(this.place());
        return sheet === '' || place === null || place < 1 || place > this.sheets().length ? null : { name: sheet, index: Math.round(place) - 1 };
      }
      case 'sheetDelete':
        return sheet === '' || this.sheets().length < 2 ? null : { name: sheet };
      case 'sheetSetup':
        return sheet === '' ? null : { name: sheet, changes: { paper: spec } };
      case 'sheetSaveTemplate':
        return saveTemplateAnswer(sheet, this.templateName(), this.texts(), this.ticked(), this.tagNames());
      default:
        return null;
    }
  });

  protected apply(): void {
    const answer = this.answer();
    if (answer !== null) this.submitted.emit(answer);
  }
}
