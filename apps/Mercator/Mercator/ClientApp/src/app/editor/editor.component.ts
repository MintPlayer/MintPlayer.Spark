import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { DrawingViewerComponent } from '../viewer/drawing-viewer.component';

/** The editor's route, `/d/:key` (plan, Stage 1): the drawing, drawn by tiles (S17). Editing comes with Stage 2. */
@Component({
  selector: 'app-editor',
  imports: [DrawingViewerComponent],
  template: `
    <!-- One viewer per drawing: another key opens a viewer of its own. -->
    @for (key of keys(); track key) {
      <app-drawing-viewer [key]="key" [attr.data-drawing]="key" />
    }
  `,
  styleUrl: './editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EditorComponent {
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('key'))));
  protected readonly keys = computed(() => {
    const key = this.key();
    return key ? [key] : [];
  });
}
