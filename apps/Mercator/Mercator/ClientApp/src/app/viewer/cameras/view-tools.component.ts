import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { MAX_SCALE, type ImageView } from '../images/image-setup';
import type { SceneCameras } from './scene-cameras';

/** The views of a 3D window that pictures are made of (docs/mercator_3d_views_PRD.md D38): kept from what is seen now, with a name and a scale. */
@Component({
  selector: 'app-view-tools',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './view-tools.component.html',
  styleUrl: './camera-tools.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ViewToolsComponent {
  readonly cameras = input.required<SceneCameras>();
  /** The views that this window can show. */
  readonly listed = input.required<readonly ImageView[]>();
  /** Whether there is something to see. */
  readonly ready = input(false);
  /** Whether it has the way to the images: the cameras have it when there are any. */
  readonly withExports = input(true);
  /** One is to be made of what the window shows now. */
  readonly keep = output();
  /** The window is to look as this one does. */
  readonly look = output<ImageView>();
  readonly exports = output();

  protected readonly colors = Color;
  protected readonly maxScale = MAX_SCALE;
  protected readonly open = signal(false);

  protected rename(view: ImageView, event: Event): void {
    const field = event.target as HTMLInputElement;
    if (field.value.trim() !== '') this.cameras().changeView(view.id, { name: field.value.trim() });
    this.shown(view, field, ({ name }) => name);
  }

  /** Nothing typed: as large as it fits. */
  protected setScale(view: ImageView, event: Event): void {
    const field = event.target as HTMLInputElement;
    const typed = Number.parseFloat(field.value);
    if (field.value.trim() === '' || typed > 0) this.cameras().changeView(view.id, { scale: field.value.trim() === '' ? null : Math.min(MAX_SCALE, typed) });
    this.shown(view, field, ({ scale }) => `${scale ?? ''}`);
  }

  /** What was refused shows what it is now. */
  private shown({ id }: ImageView, field: HTMLInputElement, what: (view: ImageView) => string): void {
    const now = this.cameras().views().find((one) => one.id === id);
    if (now !== undefined) field.value = what(now);
  }
}
