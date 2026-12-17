import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MODEL_FORMATS, type Body3DAnswer, type Body3DSettings } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { DrawingFilesService } from '../files/drawing-files.service';
import type { DrawingFileInfo } from '../files/file-types';
import { typedLength } from './pcb-zone-dialog.component';

/** What BODY3D's form opens with (§5.10 T6): whether the drawing is a footprint, and its body (null: none). */
export interface Body3DFacts {
  readonly footprint: boolean;
  readonly body: Body3DSettings | null;
}

/** The file types a model is chosen from; the server sniffs the bytes (`MercatorFileSniffer`). */
export const MODEL_ACCEPT = '.glb,.gltf,.obj,.step,.stp';

/** A number typed with a point or a comma, as text for a field. */
const shown = (value: number): string => String(Math.round(value * 1e6) / 1e6);

/**
 * BODY3D's form (docs/mercator_pcb_PRD.md §5.10 T6, D20): the footprint's 3D body. Without a model, the 3D view draws a box over the
 * footprint's fabrication outline, of this height (0: the assembly type's). A model is a file of this footprint drawing: one of the
 * drawing's models, or a new one added here (glTF, GLB, OBJ or STEP), placed by its offset, rotation and scale in the footprint's
 * coordinates, z up from the board. A design copies the body when it places the footprint, and names the file without copying it.
 */
@Component({
  selector: 'app-pcb-body3d-dialog',
  imports: [
    BsButtonTypeDirective,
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
  templateUrl: './pcb-body3d-dialog.component.html',
  styleUrls: ['../quick-select.component.scss', './pcb-body3d-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbBody3dDialogComponent {
  private readonly files = inject(DrawingFilesService);
  private readonly lang = inject(SparkLanguageService);

  readonly open = input.required<boolean>();
  /** The body as the footprint has it; null while the worker reads it. */
  readonly facts = input<Body3DFacts | null>(null);
  /** The footprint drawing's key: its models are its files. */
  readonly drawingKey = input.required<string>();
  readonly submitted = output<Body3DAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly accept = MODEL_ACCEPT;
  protected readonly axes = [0, 1, 2] as const;

  /** The drawing's model files; null while they are read. */
  protected readonly models = signal<readonly DrawingFileInfo[] | null>(null);
  /** The chosen model's file id; empty for none. */
  protected readonly model = signal('');
  protected readonly height = signal('0');
  protected readonly offset = signal<readonly [string, string, string]>(['0', '0', '0']);
  protected readonly rotation = signal<readonly [string, string, string]>(['0', '0', '0']);
  protected readonly scale = signal('1');
  protected readonly uploading = signal(false);
  protected readonly error = signal<string | null>(null);

  /** The form starts from the footprint's body, and reads the drawing's models, each time it opens. */
  private readonly reset = effect(() => {
    const facts = this.facts();
    if (!this.open() || facts === null) return;
    untracked(() => {
      const body = facts.body;
      this.model.set(body?.file ?? '');
      this.height.set(shown(body?.height ?? 0));
      this.offset.set(body === null ? ['0', '0', '0'] : [shown(body.offset[0]), shown(body.offset[1]), shown(body.offset[2])]);
      this.rotation.set(body === null ? ['0', '0', '0'] : [shown(body.rotation[0]), shown(body.rotation[1]), shown(body.rotation[2])]);
      this.scale.set(shown(body?.scale ?? 1));
      this.error.set(null);
      void this.readModels();
    });
  });

  private async readModels(): Promise<void> {
    this.models.set(null);
    try {
      const list = await this.files.list(this.drawingKey());
      this.models.set(list.files.filter((file) => file.kind === 'model'));
    } catch (error) {
      this.models.set([]);
      this.error.set(this.files.say(error));
    }
  }

  protected setOffset(axis: number, text: string): void {
    this.offset.update((now) => now.map((value, at) => (at === axis ? text : value)) as unknown as readonly [string, string, string]);
  }

  protected setRotation(axis: number, text: string): void {
    this.rotation.update((now) => now.map((value, at) => (at === axis ? text : value)) as unknown as readonly [string, string, string]);
  }

  /** A model file added to the drawing, and chosen. */
  protected async upload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined || this.uploading()) return;
    this.uploading.set(true);
    this.error.set(null);
    try {
      const stored = await this.files.upload(this.drawingKey(), file, file.name);
      // A picture or a PDF named as a model is kept as what its bytes are (the images' manager lists it), but it is no model.
      if (stored.kind !== 'model') {
        this.error.set(this.lang.t('app.pcbBody3dNotModel'));
        return;
      }
      this.models.update((now) => [...(now ?? []).filter((m) => m.id !== stored.id), stored]);
      this.model.set(stored.id);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.uploading.set(false);
    }
  }

  /** Every number typed: the height and the scale not below 0 (a scale above it), the offsets and angles any. */
  protected valid(): boolean {
    const height = typedLength(this.height());
    const scale = typedLength(this.scale());
    return height >= 0 && scale > 0 && [...this.offset(), ...this.rotation()].every((text) => Number.isFinite(typedLength(text)));
  }

  protected apply(): void {
    if (!this.valid()) return;
    const file = this.models()?.find((m) => m.id === this.model()) ?? null;
    const triple = (texts: readonly [string, string, string]): [number, number, number] => [typedLength(texts[0]), typedLength(texts[1]), typedLength(texts[2])];
    // The wizard's generated body (family and sizes) stays as it is; the form edits the height, the model and its placement.
    const shape = this.facts()?.body?.shape;
    this.submitted.emit({
      body: {
        ...(shape === undefined ? {} : { shape }),
        height: typedLength(this.height()),
        drawing: file === null ? '' : this.drawingKey(),
        file: file?.id ?? '',
        format: file === null ? '' : (MODEL_FORMATS[file.contentType] ?? ''),
        offset: triple(this.offset()),
        rotation: triple(this.rotation()),
        scale: typedLength(this.scale()),
      },
    });
  }

  /** The body taken away: the 3D view draws the assembly type's box. */
  protected remove(): void {
    this.submitted.emit({ body: null });
  }
}
