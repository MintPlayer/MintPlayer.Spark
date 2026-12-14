import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { ImageFileData, ImageResidualsData, PdfFileData } from '@mintplayer/mercator-snap';
import { ImageFileDialogComponent } from '../files/dialogs/image-file-dialog.component';
import { ImageManagerDialogComponent } from '../files/dialogs/image-manager-dialog.component';
import { ImageResidualsDialogComponent } from '../files/dialogs/image-residuals-dialog.component';
import { PdfFileDialogComponent } from '../files/dialogs/pdf-file-dialog.component';
import { PdfLayersDialogComponent } from '../files/dialogs/pdf-layers-dialog.component';
import type { ImageManagerInput, PdfLayersData } from '../files/file-dialogs';

/** The names of the forms the picture and PDF commands open (`io.dialog({ dialog })` of `image-commands.ts`). */
export const FILE_DIALOG_NAMES = ['imageFile', 'imageResiduals', 'imageManager', 'pdfFile', 'pdfLayers'] as const;
export type FileDialogName = (typeof FILE_DIALOG_NAMES)[number];

/** Whether a command's form is one of these. */
export const isFileDialog = (name: string | null): name is FileDialogName => name !== null && (FILE_DIALOG_NAMES as readonly string[]).includes(name);

/**
 * The forms of the picture and PDF commands (annotation PRD D17, D26; M8, M9): choose a file and put it in the drawing, the residuals of a
 * placement by points, the drawing's pictures, a PDF's page and layers. The file dialogs of `viewer/files/dialogs` do the work; this hosts
 * them the way the command session asks for a form, by name, and says when the drawing's files changed.
 */
@Component({
  selector: 'app-file-dialogs',
  imports: [ImageFileDialogComponent, ImageManagerDialogComponent, ImageResidualsDialogComponent, PdfFileDialogComponent, PdfLayersDialogComponent],
  templateUrl: './file-dialogs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileDialogsComponent {
  /** The command's form that is open, or null. */
  readonly dialog = input<string | null>(null);
  readonly data = input<unknown>(undefined);
  readonly drawingKey = input.required<string>();
  /** What the image manager lists: the drawing's pictures and how often each PDF is used. */
  readonly uses = input<ImageManagerInput>({ images: [], pdfUses: {} });
  /** The layers of the PDFs of the underlays with these handles, and which are off: the pictures know them from the open PDF. */
  readonly layersOf = input<(handles: readonly string[]) => PdfLayersData>(() => ({ layers: [], off: [] }));
  /** What a form answered, or null when it was given up. */
  readonly submitted = output<unknown>();
  /** The drawing's files changed: a file was added, taken from the list, or deleted. */
  readonly filesChanged = output<void>();

  protected readonly imageFile = computed(() => (this.data() ?? {}) as ImageFileData);
  protected readonly pdfFile = computed(() => (this.data() ?? {}) as PdfFileData);
  protected readonly residuals = computed(() => this.data() as ImageResidualsData | undefined);
  protected readonly layers = computed(() => this.layersOf()((this.data() as { handles?: readonly string[] } | undefined)?.handles ?? []));

  /** A form is answered; the drawing's files may have changed with it (a file was uploaded, then the form given up). */
  protected answer(answer: unknown, files: boolean): void {
    if (files) this.filesChanged.emit();
    this.submitted.emit(answer);
  }
}
