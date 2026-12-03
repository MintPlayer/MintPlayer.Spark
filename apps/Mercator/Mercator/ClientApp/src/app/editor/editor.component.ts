import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { DrawingViewerComponent } from '../viewer/drawing-viewer.component';

/**
 * A drawing's key from the route's id (PRD §5.26). Spark's links name a drawing by its document id, `Drawings/{key}`
 * (the type's route `d/{id}`); a bare key, as the earlier links had it, is taken as it is.
 */
export function drawingKeyOf(id: string | null): string | null {
  if (!id) return null;
  const key = id.slice(id.lastIndexOf('/') + 1);
  return key === '' ? null : key;
}

/** The editor's route, Drawing's own (`d/{id}`, Stage 1): the drawing, drawn by tiles (S17). Editing comes with Stage 2. */
@Component({
  selector: 'app-editor',
  imports: [DrawingViewerComponent],
  template: `
    <!-- One viewer per drawing: another key opens a viewer of its own. -->
    @for (entry of keys(); track entry.id) {
      <app-drawing-viewer [key]="entry.key" [attr.data-drawing]="entry.key" (reopen)="reopened.update((n) => n + 1)" />
    }
  `,
  styleUrl: './editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EditorComponent {
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => drawingKeyOf(p.get('id')))));
  /** Counts the restores of a snapshot (§5.44): a restored drawing is another generation, so its viewer is made again. */
  protected readonly reopened = signal(0);
  protected readonly keys = computed(() => {
    const key = this.key();
    return key ? [{ key, id: `${key}#${this.reopened()}` }] : [];
  });
}
