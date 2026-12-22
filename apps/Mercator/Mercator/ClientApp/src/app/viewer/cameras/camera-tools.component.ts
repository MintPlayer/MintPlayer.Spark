import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAX_LENS, MIN_LENS } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { CAMERA_FRAMES, MAX_SIZE, type ImageCamera } from '../images/image-setup';
import type { SceneCameras } from './scene-cameras';

const OWN_FRAME = 'own';

/**
 * The cameras of a 3D window (docs/mercator_3d_views_PRD.md D7), under its picture: one from what the window shows now, the list, and of the one that is
 * looked through its name, frame, lens and background.
 */
@Component({
  selector: 'app-camera-tools',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, FormsModule, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './camera-tools.component.html',
  styleUrl: './camera-tools.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraToolsComponent {
  readonly cameras = input.required<SceneCameras>();
  /** The cameras that this window can show. */
  readonly listed = input.required<readonly ImageCamera[]>();
  /** Whether there is something to see. */
  readonly ready = input(false);
  /** The list is open: the cameras are seen in the picture, and can be moved there. */
  readonly open = model(false);
  /** They are seen in the picture, also while the list is closed. */
  readonly shown = input(false);
  readonly show = output<boolean>();
  /** One is to be made of what the window shows now. */
  readonly here = output();
  readonly exports = output();

  protected readonly colors = Color;
  protected readonly frames = CAMERA_FRAMES;
  protected readonly own = OWN_FRAME;
  protected readonly maxSize = MAX_SIZE;
  protected readonly minLens = MIN_LENS;
  protected readonly maxLens = MAX_LENS;
  protected readonly through = computed(() => this.listed().find(({ id }) => id === this.cameras().through()?.id) ?? null);

  protected frameOf({ width, height }: ImageCamera): string {
    return CAMERA_FRAMES.find((frame) => frame.width === width && frame.height === height)?.id ?? OWN_FRAME;
  }

  protected pickFrame(camera: ImageCamera, id: unknown): void {
    const frame = CAMERA_FRAMES.find((one) => one.id === id);
    if (frame !== undefined) this.cameras().change(camera.id, { width: frame.width, height: frame.height });
  }

  protected look(camera: ImageCamera): void {
    this.cameras().look(this.through()?.id === camera.id ? null : camera.id);
  }

  protected rename(camera: ImageCamera, event: Event): void {
    const field = event.target as HTMLInputElement;
    if (field.value.trim() !== '') this.cameras().change(camera.id, { name: field.value.trim() });
    // What was refused or left empty shows the name that it has.
    field.value = this.through()?.name ?? '';
  }

  protected setNumber(camera: ImageCamera, what: 'width' | 'height' | 'lens', event: Event): void {
    const field = event.target as HTMLInputElement;
    const typed = Number.parseFloat(field.value);
    if (Number.isFinite(typed)) {
      const [least, most] = what === 'lens' ? [MIN_LENS, MAX_LENS] : [1, MAX_SIZE];
      const value = Math.min(most, Math.max(least, what === 'lens' ? typed : Math.round(typed)));
      this.cameras().change(camera.id, { [what]: value });
    }
    field.value = `${this.through()?.[what] ?? ''}`;
  }

  protected setBackground(camera: ImageCamera, background: string | null): void {
    this.cameras().change(camera.id, { background });
  }

  protected colorIn(event: Event): string {
    return (event.target as HTMLInputElement).value.toLowerCase();
  }

  protected readonly rounded = (value: number): number => Math.round(value * 10) / 10;
}
