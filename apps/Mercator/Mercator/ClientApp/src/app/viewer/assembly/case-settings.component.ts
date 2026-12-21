import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CaseFastening, CaseModel, CaseOutline, type EnclosureCase } from '@mintplayer/mercator-cad';
import { caseOf } from '@mintplayer/mercator-enclosure';
import { MODEL_FORMATS } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { DrawingFilesService } from '../files/drawing-files.service';
import { MODEL_ACCEPT } from '../pcb/pcb-body3d-dialog.component';
import type { AssembledCase } from './assembly.protocol';
import { tenths } from './case-texts';

/** A field's number; an empty field, or one below the least it may be, is 0: what Mercator works out itself. */
export function numberOf(event: Event, least = 0): number {
  const value = Number.parseFloat((event.target as HTMLInputElement).value.replace(',', '.'));
  return Number.isFinite(value) && value >= least ? value : 0;
}

type NumberMember = 'wall' | 'floor' | 'lid' | 'clearance' | 'radius' | 'lip' | 'slack' | 'openingRoom' | 'height';

/** A number of the case: its name, its least value, and whether 0 is worked out by Mercator. */
interface CaseField {
  readonly member: NumberMember;
  readonly key: string;
  readonly least: number;
}

const FIELDS: readonly CaseField[] = [
  { member: 'wall', key: 'app.caseWall', least: 0.4 },
  { member: 'floor', key: 'app.caseFloor', least: 0.4 },
  { member: 'lid', key: 'app.caseLid', least: 0.4 },
  { member: 'clearance', key: 'app.caseClearance', least: 0 },
  { member: 'radius', key: 'app.caseRadius', least: 0 },
  { member: 'lip', key: 'app.caseLip', least: 0 },
  { member: 'slack', key: 'app.caseSlack', least: 0 },
  { member: 'openingRoom', key: 'app.caseOpeningRoom', least: 0 },
];

const OUTLINES: readonly { readonly outline: CaseOutline; readonly key: string }[] = [
  { outline: CaseOutline.Boards, key: 'app.caseOutlineBoards' },
  { outline: CaseOutline.Outside, key: 'app.caseOutlineOutside' },
  { outline: CaseOutline.Inside, key: 'app.caseOutlineInside' },
  { outline: CaseOutline.Edge, key: 'app.caseOutlineEdge' },
];

const SCREWS = [2, 2.5, 3, 4] as const;

type ModelMember = 'x' | 'y' | 'z' | 'rotateX' | 'rotateY' | 'rotateZ' | 'scale' | 'floor';
const MODEL_FIELDS: readonly { readonly member: ModelMember; readonly key: string }[] = [
  { member: 'x', key: 'app.caseModelX' },
  { member: 'y', key: 'app.caseModelY' },
  { member: 'z', key: 'app.caseModelZ' },
  { member: 'rotateX', key: 'app.caseModelTurnX' },
  { member: 'rotateY', key: 'app.caseModelTurnY' },
  { member: 'rotateZ', key: 'app.caseModelTurnZ' },
  { member: 'scale', key: 'app.caseModelScale' },
  { member: 'floor', key: 'app.caseModelFloor' },
];

/** The numbers a case is made from (docs/mercator_multi_board_PRD.md D20), or the bought case that takes its place (D47). */
@Component({
  selector: 'app-case-settings',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './case-settings.component.html',
  styleUrl: './case-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CaseSettingsComponent {
  private readonly language = inject(SparkLanguageService);
  private readonly files = inject(DrawingFilesService);

  readonly enclosure = input.required<AssembledCase>();
  readonly drawingKey = input.required<string>();
  readonly locked = input(false);
  /** Not `change`: the fields' own event of that name comes up to here too. */
  readonly caseChange = output<EnclosureCase>();

  protected readonly colors = Color;
  protected readonly fields = FIELDS;
  protected readonly modelFields = MODEL_FIELDS;
  protected readonly screws = SCREWS;
  protected readonly fastenings = CaseFastening;
  protected readonly accept = MODEL_ACCEPT;
  protected readonly numberOf = numberOf;
  protected readonly uploading = signal(false);
  protected readonly error = signal('');
  protected readonly settings = computed(() => this.enclosure().settings);
  /** A drawing that gives a board its edge offers that shape only (D20). */
  protected readonly outlines = computed(() => OUTLINES.filter(({ outline }) => !this.enclosure().givesEdge || outline === CaseOutline.Edge));
  protected readonly drawn = computed(() => this.settings().outline !== CaseOutline.Boards);
  protected readonly inside = computed(() => {
    const made = this.enclosure().made;
    return made === null ? '' : tenths(made.inside[2], this.language.language());
  });

  protected set(change: Partial<EnclosureCase>): void {
    this.caseChange.emit(Object.assign(caseOf(this.settings()), change));
  }

  protected setNumber({ member, least }: CaseField, event: Event): void {
    const value = Number.parseFloat((event.target as HTMLInputElement).value.replace(',', '.'));
    if (Number.isFinite(value) && value >= least) this.set({ [member]: value });
    else (event.target as HTMLInputElement).value = String(this.settings()[member]);
  }

  protected setModel(change: Partial<CaseModel>): void {
    const { model } = this.settings();
    if (model !== null) this.set({ model: Object.assign(new CaseModel(), model, change) });
  }

  protected setModelNumber(member: ModelMember, event: Event): void {
    const value = Number.parseFloat((event.target as HTMLInputElement).value.replace(',', '.'));
    if (Number.isFinite(value) && (member !== 'scale' || value > 0)) this.setModel({ [member]: value });
    else (event.target as HTMLInputElement).value = String(this.settings().model?.[member] ?? 0);
  }

  protected shapeText({ handle, width, depth }: AssembledCase['shapes'][number]): string {
    const language = this.language.language();
    return `${tenths(width, language)} × ${tenths(depth, language)} mm (${handle})`;
  }

  /** A file becomes one of the drawing's, and then its case. */
  protected async load(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (file === undefined || this.uploading()) return;
    this.uploading.set(true);
    this.error.set('');
    try {
      const stored = await this.files.upload(this.drawingKey(), file, file.name);
      const format = MODEL_FORMATS[stored.contentType] ?? '';
      // A picture named as a model is kept as what its bytes are, but it is no model.
      if (stored.kind !== 'model' || format === '') this.error.set(this.language.t('app.caseModelUnknown'));
      else this.set({ model: Object.assign(new CaseModel(), { drawing: this.drawingKey(), file: stored.id, format, name: stored.name }) });
    } catch (error) {
      this.error.set(this.files.say(error));
    } finally {
      this.uploading.set(false);
    }
  }
}
