import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { MakerRow } from './pcb-makers.service';
import type { PcbMakerPage } from './pcb-maker-page';

/**
 * Who makes the board in view (docs/mercator_pcb_quality_PRD.md Q-D21d, Q-D21g), at the top of the Board window. A board without a maker asks how the
 * user makes their boards, with "I don't know yet" as an answer. One with a maker says what that maker can't do, and when their numbers changed.
 */
@Component({
  selector: 'app-pcb-maker-card',
  imports: [BsButtonTypeDirective, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, RouterLink, TranslateKeyPipe],
  templateUrl: './pcb-maker-card.component.html',
  styleUrl: './pcb-maker-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:focus)': 'page().back()' },
})
export class PcbMakerCardComponent {
  readonly page = input.required<PcbMakerPage>();

  protected readonly colors = Color;
  protected readonly maker = computed(() => this.page().row()?.maker ?? null);

  /** The makers to choose from, with the board's own when the user's list has it no more. */
  protected readonly makers = computed<readonly MakerRow[]>(() => {
    const [maker, list] = [this.maker(), this.page().list()];
    return maker === null || maker.id === '' || list.some(({ id }) => id === maker.id) ? list : [{ id: maker.id, name: maker.name }, ...list];
  });

  /** Asked until the user answers, with a maker or with "I don't know yet". */
  protected readonly asks = computed(() => this.maker()?.id === '' && this.page().account() === null);

  protected drills(text: string, drills: readonly number[]): string {
    return text.replace('{0}', drills.join(', '));
  }

  protected choose(id: string): void {
    if (id !== '' && id !== this.maker()?.id) void this.page().choose(id);
  }
}
