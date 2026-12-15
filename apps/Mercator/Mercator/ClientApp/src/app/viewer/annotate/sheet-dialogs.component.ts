import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { SheetTemplateService } from '../sheets/templates/sheet-template.service';
import { TemplateListComponent, templateId } from '../sheets/templates/template-list.component';
import type { TemplateListing } from '../sheets/templates/template-graft';
import { FormsModule } from '@angular/forms';
import {
  pageSetup,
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
  type TemplateText,
} from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { fillText } from '../../fill-text';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { typedNumber } from './annotation-forms';
import { DEFAULT_PAPER_FORM, OWN_SIZE, ownPaperLabel, paperAnswer, paperFormOf, setupChanges, type PaperForm } from './paper-form';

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
    BsAlertComponent,
    TemplateListComponent,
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
  /** The key of the open drawing: the pictures of a template are copied into it (annotation PRD D24). */
  readonly drawing = input<string | null>(null);
  readonly submitted = output<SheetAnswer>();
  private readonly library = inject(SheetTemplateService);
  /** The templates of all the user's style drawings, with their pictures. */
  protected readonly templates = this.library.listings;
  protected readonly styleChoices = computed(() => (this.dialog() === 'sheetSaveTemplate' ? this.library.choices() : []));
  protected readonly targetKey = signal<string | null>(null);
  protected readonly working = signal(false);
  protected readonly notice = signal<string | null>(null);
  protected readonly templateId = templateId;
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly lang = inject(SparkLanguageService);
  protected readonly open = computed(() => (SHEET_DIALOG_NAMES as readonly string[]).includes(this.dialog() ?? ''));
  protected readonly name = signal('');
  protected readonly sheet = signal('');
  protected readonly size = signal(DEFAULT_PAPER_FORM.size);
  /** The long side typed in mm; empty is the A size's own (annotation PRD D10). */
  protected readonly length = signal(DEFAULT_PAPER_FORM.length);
  protected readonly landscape = signal(DEFAULT_PAPER_FORM.landscape);
  /** What the form held when it was filled from the sheet: the setup changes nothing while it is as it was. */
  private readonly initialPaper = signal<PaperForm>(DEFAULT_PAPER_FORM);
  /** The page setups of the sheets, as the page read them for the setup form (the worker's `pageSetups`). */
  private readonly setups = computed((): Readonly<Record<string, PageSetup>> => (this.data() as { setups?: Record<string, PageSetup> } | undefined)?.setups ?? {});
  /** The chosen sheet's own paper, when it is a size the list does not know. */
  private readonly ownPaper = computed(() => {
    const paper = this.dialog() === 'sheetSetup' ? this.setups()[this.sheet()]?.paper : undefined;
    return paper === undefined || paperFormOf(paper).size !== OWN_SIZE ? null : paper;
  });
  /** The sizes to choose from: the A sizes, and a sheet's own size as itself. */
  protected readonly sizes = computed(() => [...PAPER_SIZES.map((size) => ({ value: size.name, label: size.name })), ...(this.ownPaper() === null ? [] : [{ value: OWN_SIZE, label: ownPaperLabel(this.ownPaper()!) }])]);
  protected readonly isOwn = computed(() => this.size() === OWN_SIZE);
  /** The A size's own length: what an empty length means. */
  protected readonly ownLength = computed(() => String(PAPER_SIZES.find((size) => size.name === this.size())?.height ?? ''));
  private readonly paperForm = computed((): PaperForm => ({ size: this.size(), length: this.length(), landscape: this.landscape() }));
  /** Why the length typed is refused, in the user's language; null while it is fine. */
  protected readonly lengthMessage = computed((): string | null => {
    if (this.dialog() !== 'sheetNew' && this.dialog() !== 'sheetSetup') return null;
    const made = paperAnswer(this.paperForm(), this.ownPaper());
    if (!('refused' in made)) return null;
    return made.refused === 'number' ? this.lang.t('app.sheetLengthNumber') : fillText(this.lang.t('app.sheetLengthShort'), String(made.least));
  });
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
        this.notice.set(null);
        // The setup form is filled from the sheet by `followSheet`.
        if (dialog !== 'sheetSetup') this.fillPaper(DEFAULT_PAPER_FORM);
        this.template.set(null);
        this.targetKey.set(this.library.choices()[0]?.key ?? null);
        if (dialog === 'sheetFromTemplate' || dialog === 'sheetSaveTemplate') void this.library.refresh().then(() => this.template.set(this.templates()[0] === undefined ? null : templateId(this.templates()[0])));
        this.scale.set('');
        this.templateName.set(own);
        this.ticked.set(new Set(this.texts().filter((text) => text.field !== null).map((text) => text.handle)));
        this.tagNames.set({});
      });
    });
  }

  /** Puts a paper in the form, as the form it starts from. */
  private fillPaper(form: PaperForm): void {
    this.size.set(form.size);
    this.length.set(form.length);
    this.landscape.set(form.landscape);
    this.initialPaper.set(form);
  }

  /** The page setup starts from the sheet's own paper, and follows when another sheet is chosen (annotation PRD D10). */
  private readonly followSheet = effect(() => {
    if (this.dialog() !== 'sheetSetup') return;
    const paper = this.setups()[this.sheet()]?.paper;
    untracked(() => this.fillPaper(paper === undefined ? DEFAULT_PAPER_FORM : paperFormOf(paper)));
  });

  protected tick(handle: string, on: boolean): void {
    this.ticked.update((own) => new Set(on ? [...own, handle] : [...own].filter((item) => item !== handle)));
  }

  protected rename(handle: string, value: string): void {
    this.tagNames.update((own) => ({ ...own, [handle]: value }));
  }

  /** What the open form answers, or null while it cannot. */
  protected readonly answer = computed((): SheetAnswer | null => {
    const [name, sheet] = [this.name().trim(), this.sheet()];
    switch (this.dialog()) {
      case 'sheetNew': {
        const made = paperAnswer(this.paperForm(), null);
        return name === '' || 'refused' in made ? null : { name, setup: pageSetup({ paper: made.paper }) as PageSetup };
      }
      case 'sheetFromTemplate':
        // The template itself is read when the form is applied (`apply`): its drawing is read as it is then.
        return this.fromTemplate() === null ? null : ({ template: null, name, scale: null } as unknown as SheetAnswer);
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
      case 'sheetSetup': {
        const changes = setupChanges(this.paperForm(), this.initialPaper(), this.ownPaper());
        return sheet === '' || 'refused' in changes ? null : { name: sheet, changes };
      }
      case 'sheetSaveTemplate':
        return saveTemplateAnswer(sheet, this.templateName(), this.texts(), this.ticked(), this.tagNames());
      default:
        return null;
    }
  });

  /** The chosen template, the sheet's name and the scale typed (null for each view's own), or null while the form cannot be answered. */
  private fromTemplate(): { listing: TemplateListing; name: string; scale: number | null } | null {
    const listing = this.templates().find((own) => templateId(own) === this.template());
    const scale = this.scale().trim() === '' ? null : typedNumber(this.scale());
    const name = this.name().trim();
    if (listing === undefined || name === '' || (this.scale().trim() !== '' && (scale === null || scale <= 0))) return null;
    return { listing, name, scale };
  }

  protected async apply(): Promise<void> {
    if (this.working()) return;
    if (this.dialog() === 'sheetFromTemplate') {
      const own = this.fromTemplate();
      const into = this.drawing();
      if (own === null || into === null) return;
      this.working.set(true);
      this.notice.set(null);
      // The template is read from its drawing now, and its logo copied into this one.
      const read = await this.library.resolve(own.listing, into);
      this.working.set(false);
      if ('message' in read) {
        this.notice.set(read.message);
        return;
      }
      this.submitted.emit({ template: read.template, name: own.name, scale: own.scale });
      return;
    }
    const answer = this.answer();
    if (answer === null) return;
    // The style drawing the template goes to is the last one used first (D24): the choice is kept as the last.
    if (this.dialog() === 'sheetSaveTemplate' && this.targetKey() !== null) this.library.setLast(this.targetKey()!);
    this.submitted.emit(answer);
  }

  protected async renameTemplate(event: { listing: TemplateListing; to: string }): Promise<void> {
    const outcome = await this.library.rename(event.listing, event.to);
    this.notice.set(outcome.message);
  }

  protected async removeTemplate(listing: TemplateListing): Promise<void> {
    const outcome = await this.library.delete(listing);
    this.notice.set(outcome.message);
    if (this.template() === templateId(listing)) this.template.set(null);
  }
}
