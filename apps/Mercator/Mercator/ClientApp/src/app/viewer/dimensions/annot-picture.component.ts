import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { Picture } from './annot-picture';

/** A picture of what a builder made (`annot-picture.ts`): the forms show one live, so the surveyor sees the result before he asks for it. */
@Component({
  selector: 'app-annot-picture',
  templateUrl: './annot-picture.component.html',
  styleUrl: './annot-picture.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnnotPictureComponent {
  readonly picture = input<Picture | null>(null);
  /** What the picture shows, for a screen reader. */
  readonly label = input<string>('');
}
