import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { map } from 'rxjs';

/** The editor's route, `/d/:key` (plan, Stage 0). Stage 1 puts the viewer here. */
@Component({
  selector: 'app-editor',
  imports: [RouterLink, TranslateKeyPipe],
  template: `
    <main class="p-4" [attr.data-drawing]="key()">
      <p>{{ 'app.editorComingSoon' | t }}</p>
      <a routerLink="/home">{{ 'app.title' | t }}</a>
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export default class EditorComponent {
  protected readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('key'))));
}
