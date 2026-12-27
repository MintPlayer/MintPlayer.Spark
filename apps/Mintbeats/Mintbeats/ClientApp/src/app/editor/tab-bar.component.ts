import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { Technique } from '@mintplayer/music-model';
import { MAX_FRET } from '@mintplayer/music-model';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { EditorService } from './editor.service';
import type { BendShape, TechniqueName } from './tablature';
import { BEND_HEIGHTS, bendOf, BENDS, has, shapeOf } from './tablature';

const NONE = 'none';

/** Frets and ways to play, for the string that the caret is on or the notes that are selected (docs/mintbeats_PRD.md D71). */
@Component({
  selector: 'app-tab-bar',
  imports: [BsButtonGroupComponent, BsButtonTypeDirective, BsFormComponent, BsSelectComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './tab-bar.component.html',
  styleUrl: './tab-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TabBarComponent {
  protected readonly colors = Color;
  protected readonly editor = inject(EditorService);
  private readonly language = inject(SparkLanguageService);

  protected readonly frets = computed(() => Array.from({ length: MAX_FRET - (this.editor.tab()?.capo ?? 0) + 1 }, (_, fret) => fret));
  /** The signs as they stand on a tab, with the key of each. */
  protected readonly buttons: readonly { readonly name: TechniqueName; readonly sign: string; readonly key: string }[] = [
    { name: 'hammer', sign: 'H/P', key: 'H' },
    { name: 'slide', sign: 'sl.', key: 'S' },
    { name: 'shift', sign: 's.', key: 'Shift+S' },
    { name: 'vibrato', sign: '∿', key: 'V' },
    { name: 'mute', sign: 'P.M.', key: 'P' },
  ];
  protected readonly has = has;

  private readonly bend = computed(() => shapeOf(this.editor.technique()?.bend));
  protected readonly bendShape = computed(() => this.bend()?.shape ?? NONE);
  protected readonly bendHeight = computed(() => {
    const semitones = this.bend()?.semitones ?? 2;
    // One from a file may be of any height: it is shown as the nearest one here, and stays as it is until something is chosen.
    return `${BEND_HEIGHTS.reduce((best, h) => (Math.abs(h - semitones) < Math.abs(best - semitones) ? h : best))}`;
  });
  protected readonly slideIn = computed(() => this.editor.technique()?.slideIn ?? NONE);
  protected readonly slideOut = computed(() => this.editor.technique()?.slideOut ?? NONE);

  protected readonly shapes = computed(() => this.options(BENDS.map((shape) => [shape, `app.tab.bends.${shape}`])));
  protected readonly heights = computed(() => BEND_HEIGHTS.map((h) => ({ value: `${h}`, label: this.language.t(`app.tab.heights.${h}`) })));
  protected readonly slidesIn = computed(() => this.options([['below', 'app.tab.slideInBelow'], ['above', 'app.tab.slideInAbove']]));
  protected readonly slidesOut = computed(() => this.options([['down', 'app.tab.slideOutDown'], ['up', 'app.tab.slideOutUp']]));

  private options(list: readonly (readonly [string, string])[]): { readonly value: string; readonly label: string }[] {
    return [{ value: NONE, label: this.language.t('app.tab.none') }, ...list.map(([value, key]) => ({ value, label: this.language.t(key) }))];
  }

  protected on(active: boolean): Color {
    return active ? Color.primary : Color.secondary;
  }

  protected chooseBend(shape: string | null, height: string | null): void {
    // The list says its value when it is filled too.
    if (shape === null || height === null || (shape === this.bendShape() && height === this.bendHeight())) return;
    this.editor.setTechnique({ bend: shape === NONE ? null : bendOf(shape as BendShape, Number(height)) });
  }

  protected chooseSlideIn(value: string | null): void {
    if (value !== null && value !== this.slideIn()) this.editor.setTechnique({ slideIn: value === NONE ? null : (value as NonNullable<Technique['slideIn']>) });
  }

  protected chooseSlideOut(value: string | null): void {
    // A note slides away or goes on in the next one, not both.
    if (value !== null && value !== this.slideOut()) this.editor.setTechnique(value === NONE ? { slideOut: null } : { slideOut: value as NonNullable<Technique['slideOut']>, link: null });
  }
}
