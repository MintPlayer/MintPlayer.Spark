import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { MakerSource } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { makerChoices, MYSELF } from './pcb-maker-choices';
import type { PcbMakerPage } from './pcb-maker-page';
import type { MakerAbilities, MakerRow } from './pcb-makers.service';
import { PcbMyselfFormComponent } from './pcb-myself-form.component';

/** Where the maker comes from, as the card says it. Its own choice says itself. */
const SOURCE_TEXTS: Readonly<Partial<Record<MakerSource, string>>> = { implementation: 'app.pcbMakerFromImplementation', account: 'app.pcbMakerFromYourAccount', pinned: 'app.pcbMakerPinned' };

/**
 * Who makes the board in view (docs/mercator_pcb_capabilities_PRD.md C-D1, C-D7, C-D8, C-D28), at the top of the Board window: one choice for all the
 * boards of the implementation, and another for this board where there are more. It says where the maker comes from and what they can do. A shared maker's
 * abilities are an administrator's to change; what the user can do themselves is changed here.
 */
@Component({
  selector: 'app-pcb-maker-card',
  imports: [BsButtonTypeDirective, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, PcbMyselfFormComponent, RouterLink, TranslateKeyPipe],
  templateUrl: './pcb-maker-card.component.html',
  styleUrl: './pcb-maker-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:focus)': 'page().back()' },
})
export class PcbMakerCardComponent {
  readonly page = input.required<PcbMakerPage>();

  protected readonly colors = Color;
  protected readonly myself = MYSELF;
  protected readonly sourceTexts = SOURCE_TEXTS;
  protected readonly row = computed(() => this.page().row());
  protected readonly maker = computed(() => this.row()?.maker ?? null);
  /** "Myself" was chosen, for all the boards or for this one, before the user said what they can do. */
  protected readonly describing = signal<'all' | 'board' | null>(null);
  protected readonly working = signal(false);

  /** The choice for all the boards: the implementation's maker, empty when they follow the account. */
  protected readonly forAll = computed(() => {
    const implementation = this.page().implementation();
    return implementation === null ? (this.maker()?.id ?? '') : implementation.maker;
  });
  /** The choice for this board alone; empty when it follows. */
  protected readonly forBoard = computed(() => {
    const row = this.row();
    return row !== null && (row.makerFrom === 'board' || (row.makerFrom === '' && row.maker.id !== '')) ? row.maker.id : '';
  });
  /** With one board there is one choice, unless that board has a maker of its own. */
  protected readonly several = computed(() => {
    const implementation = this.page().implementation();
    return implementation !== null && (implementation.boards.length > 1 || this.forBoard() !== '');
  });

  protected readonly makers = computed<readonly MakerRow[]>(() => {
    const [maker, implementation] = [this.maker(), this.page().implementation()];
    const also = implementation !== null && implementation.maker !== '' ? { id: implementation.maker, name: implementation.makerName } : maker === null ? null : { id: maker.id, name: maker.name };
    return makerChoices(this.page().list(), this.page().myself(), also);
  });
  protected readonly boardMakers = computed<readonly MakerRow[]>(() => {
    const maker = this.maker();
    return makerChoices(this.page().list(), this.page().myself(), maker === null ? null : { id: maker.id, name: maker.name });
  });

  /** The board's maker is the user, who can change here what they can do. */
  protected readonly isMyself = computed(() => {
    const [id, myself] = [this.maker()?.id ?? '', this.page().myself()];
    return id !== '' && id === myself;
  });

  protected fill(text: string, value: string | number): string {
    return text.replace('{0}', String(value));
  }

  protected choose(id: string): void {
    this.describing.set(id === MYSELF ? 'all' : null);
    if (id !== MYSELF && id !== this.forAll()) void this.page().choose(id);
  }

  protected chooseBoard(id: string): void {
    this.describing.set(id === MYSELF ? 'board' : null);
    if (id !== MYSELF && id !== this.forBoard()) void this.page().chooseBoard(id);
  }

  /** What the user can do: said for the first time, it is also the choice they were making. */
  protected async say(abilities: MakerAbilities): Promise<void> {
    const describing = this.describing();
    this.working.set(true);
    const id = await this.page().sayMyself(abilities);
    this.working.set(false);
    if (id === null) return;
    this.describing.set(null);
    if (describing === 'all') await this.page().choose(id);
    else if (describing === 'board') await this.page().chooseBoard(id);
  }
}
