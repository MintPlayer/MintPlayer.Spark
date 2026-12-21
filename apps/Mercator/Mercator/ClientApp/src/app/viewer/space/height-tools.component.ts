import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HEIGHT_OUTSIDE, HEIGHT_STOPS, type HeightRange } from '@mintplayer/mercator-view3d';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { STRETCHES } from '../images/image-setup';

const css = (color: readonly number[]): string => `rgb(${color.join(' ')})`;

/** How the heights of drawings are shown in 3D (docs/mercator_3d_views_PRD.md D24, D27): larger than they are, and in colour, with what the colours mean. */
@Component({
  selector: 'app-height-tools',
  imports: [BsCheckboxComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './height-tools.component.html',
  styleUrl: './height-tools.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeightToolsComponent {
  private readonly language = inject(SparkLanguageService);

  /** How many times larger the heights are shown than they are. */
  readonly stretch = model.required<number>();
  readonly byHeight = model.required<boolean>();
  /** The heights at the ends of the colours; null while there are no colours. */
  readonly ends = input<HeightRange | null>(null);

  protected readonly stretches = STRETCHES;
  protected readonly gradient = `linear-gradient(to right, ${HEIGHT_STOPS.map(css).join(', ')})`;
  protected readonly outside = css(HEIGHT_OUTSIDE);
  protected readonly scale = computed(() => {
    const ends = this.ends();
    if (ends === null) return null;
    const said = new Intl.NumberFormat(this.language.language(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return { low: said.format(ends.low), high: said.format(ends.high) };
  });
}
