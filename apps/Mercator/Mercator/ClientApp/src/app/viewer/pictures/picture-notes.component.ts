import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { ImageFileAnswer, Modification, PdfFileAnswer, SelectedEntity } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../fill-text';
import { FileDialogsComponent } from './file-dialogs.component';
import type { PictureLayer, PictureNoteLine } from './picture-layer';

/** Changes a notice makes to the drawing: the page's `modify` of the viewer, with the command's name first. */
export type PictureModify = (name: string, entities: readonly SelectedEntity[], change: Modification) => void;

/**
 * What the pictures of the open drawing say to the user (annotation PRD D17, D27): a file the drawing lacks (the usual case of a drawing
 * that came from a DWG, so said calmly, with a way to add the file), a scan the server is cutting, a picture shown smaller or not at all,
 * and the question of a locked PDF's password. Each notice can be put away; it comes back when the drawing is opened again.
 */
@Component({
  selector: 'app-picture-notes',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, FileDialogsComponent, TranslateKeyPipe],
  templateUrl: './picture-notes.component.html',
  styleUrl: './picture-notes.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PictureNotesComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly layer = input.required<PictureLayer>();
  readonly drawingKey = input.required<string>();
  /** Whether this tab may change the drawing: a missing file is linked to its shapes only then. */
  readonly editable = input(false);
  readonly modify = input.required<PictureModify>();

  protected readonly colors = Color;
  protected readonly dismissed = signal<ReadonlySet<string>>(new Set());
  /** The missing file the user is adding. */
  protected readonly adding = signal<PictureNoteLine | null>(null);
  protected readonly password = signal('');

  protected readonly lines = computed(() =>
    this.layer()
      .notes()
      .filter((line) => !this.dismissed().has(line.key))
      .map((line) => ({ line, text: this.textOf(line), color: line.kind === 'missing' ? ('info' as const) : line.kind === 'making' ? ('info' as const) : ('warning' as const) })),
  );

  protected readonly dialog = computed(() => {
    const line = this.adding();
    return line === null ? null : line.pictureKind === 'image' ? 'imageFile' : 'pdfFile';
  });
  protected readonly dialogData = computed(() => ({ replacing: this.adding()?.entities[0]?.handle }));

  protected readonly asked = computed(() => this.layer().password());
  protected readonly askText = computed(() => {
    const ask = this.asked();
    if (ask === null) return '';
    return `${ask.name}: ${this.lang.t(ask.reason === 'wrong' ? 'app.pdfFilePasswordWrong' : 'app.pdfFilePasswordNeeded')}`;
  });

  private textOf(line: PictureNoteLine): string {
    switch (line.kind) {
      case 'missing':
        return this.lang.t(line.pictureKind === 'image' ? 'app.pictureNote_missing' : 'app.pictureNote_missingPdf');
      case 'making':
        return fillText(this.lang.t('app.pictureNote_making'), Math.round((line.progress ?? 0) * 100));
      default:
        return this.lang.t(`app.pictureNote_${line.kind}_${line.reason}`);
    }
  }

  protected dismiss(key: string): void {
    this.dismissed.set(new Set([...this.dismissed(), key]));
  }

  protected add(line: PictureNoteLine): void {
    this.adding.set(line);
  }

  /** The form of the file was answered: a file that was put in the drawing, or taken from its list, becomes the file of the shapes. */
  protected answered(answer: unknown): void {
    const line = this.adding();
    this.adding.set(null);
    if (line === null || answer === null || !this.editable()) return;
    if (line.pictureKind === 'image') {
      const { file } = answer as ImageFileAnswer;
      this.modify()('imageChange', line.entities, { kind: 'image', op: { op: 'change', change: { kind: 'replace', file } } });
    } else {
      this.modify()('underlayChange', line.entities, { kind: 'underlay', op: { op: 'change', change: { kind: 'replace', pdf: answer as PdfFileAnswer } } });
    }
  }

  protected answerPassword(password: string | null): void {
    this.layer().password()?.answer(password);
    this.password.set('');
  }
}
