import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { EditorService } from './editor.service';

const WHITE = [0, 2, 4, 5, 7, 9, 11];
/** The black keys, by the white key that each comes after. */
const BLACK: Readonly<Record<number, number>> = { 0: 1, 1: 3, 3: 6, 4: 8, 5: 10 };
const OCTAVES = 2;

interface WhiteKey {
  readonly midi: number;
  readonly name: string;
  /** Only the Cs, so that one knows where one is. */
  readonly label: string;
  readonly black: { readonly midi: number; readonly name: string } | null;
}

/** A piano on the screen: each key writes a note at the caret. The other way to write on a phone (docs/mintbeats_PRD.md D15). */
@Component({
  selector: 'app-piano',
  imports: [BsButtonTypeDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './piano.component.html',
  styleUrl: './piano.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PianoComponent {
  protected readonly colors = Color;
  private readonly editor = inject(EditorService);
  private readonly language = inject(SparkLanguageService);

  /** The octave of the first key, as in C4. */
  protected readonly octave = signal(4);
  protected readonly keys = computed<readonly WhiteKey[]>(() =>
    Array.from({ length: OCTAVES * 7 }, (_, i) => {
      const octave = this.octave() + Math.floor(i / 7);
      const step = i % 7;
      const base = 12 * (octave + 1);
      const name = this.language.t(`app.pitch.${step}`);
      const black = BLACK[step];
      return {
        midi: base + WHITE[step],
        name: `${name}${octave}`,
        label: step === 0 ? `${name}${octave}` : '',
        black: black === undefined ? null : { midi: base + black, name: `${name}♯${octave}` },
      };
    }),
  );

  protected shift(by: 1 | -1): void {
    this.octave.update((octave) => Math.min(7, Math.max(0, octave + by)));
  }

  protected press(midi: number): void {
    this.editor.key(midi);
  }
}
