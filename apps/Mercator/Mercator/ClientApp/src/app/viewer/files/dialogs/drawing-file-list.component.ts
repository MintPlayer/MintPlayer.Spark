import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { DrawingFileInfo } from '../file-types';
import { megabytesText } from '../image-prepare';

/** One row of the list, with what the page says about it. */
interface Row {
  readonly file: DrawingFileInfo;
  readonly size: string;
  readonly pixels: string | null;
  readonly uses: number | null;
}

/**
 * The files of a drawing as a table (annotation PRD D17, D26): name, size, how often it is used, and what can be done with it. The
 * dialogs that pick a file and the image manager show the same list; which buttons it has depends on what the caller listens to.
 */
@Component({
  selector: 'app-drawing-file-list',
  imports: [BsButtonTypeDirective, BsTableComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './drawing-file-list.component.html',
  styleUrl: './drawing-file-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrawingFileListComponent {
  readonly files = input.required<readonly DrawingFileInfo[]>();
  /** File id to how often it is used in the drawing; a file that is not in it shows no number. */
  readonly uses = input<Readonly<Record<string, number>> | null>(null);
  /** The buttons: "Use" and "Delete". */
  readonly canUse = input(false);
  readonly canDelete = input(false);
  readonly disabled = input(false);
  readonly use = output<DrawingFileInfo>();
  readonly remove = output<DrawingFileInfo>();

  protected readonly colors = Color;

  protected readonly rows = computed<readonly Row[]>(() => {
    const uses = this.uses();
    return this.files().map((file) => ({
      file,
      size: megabytesText(file.bytes),
      pixels: file.kind === 'image' ? `${file.width} x ${file.height}` : null,
      uses: uses === null ? null : (uses[file.id] ?? 0),
    }));
  });
}
