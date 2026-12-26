import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { makerChoices, MYSELF } from './pcb-maker-choices';
import type { PcbMakerPage } from './pcb-maker-page';
import type { MakerAbilities } from './pcb-makers.service';
import { PcbMyselfFormComponent } from './pcb-myself-form.component';

/**
 * "Who makes your boards?" (docs/mercator_pcb_capabilities_PRD.md C-D25): asked once, when a user's first design opens, however it was made. An error
 * that comes from having no maker opens it again (C-D26).
 */
@Component({
  selector: 'app-pcb-maker-question',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    PcbMyselfFormComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-maker-question.component.html',
  styleUrl: './pcb-maker-question.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbMakerQuestionComponent {
  readonly page = input.required<PcbMakerPage>();

  protected readonly colors = Color;
  protected readonly myself = MYSELF;
  protected readonly chosen = signal('');
  protected readonly working = signal(false);
  protected readonly choices = computed(() => makerChoices(this.page().list(), this.page().myself()));

  protected async choose(): Promise<void> {
    const id = this.chosen();
    if (id !== '' && id !== MYSELF) await this.page().answer(id);
  }

  /** "Myself", with what they can do: that maker is made first. */
  protected async asMyself(abilities: MakerAbilities): Promise<void> {
    this.working.set(true);
    const id = await this.page().sayMyself(abilities);
    this.working.set(false);
    if (id !== null) await this.page().answer(id);
  }
}
