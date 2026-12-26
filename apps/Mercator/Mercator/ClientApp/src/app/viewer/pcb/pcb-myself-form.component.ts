import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { PcbMakerCopy } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { abilitiesOf, type MakerAbilities } from './pcb-makers.service';

const VIAS: readonly { readonly value: MakerAbilities['vias']; readonly text: string }[] = [
  { value: 'rivets', text: 'app.pcbMyselfRivets' },
  { value: 'wires', text: 'app.pcbMyselfWires' },
  { value: 'none', text: 'app.pcbMyselfNoVias' },
];

/** What the user can do who makes their own boards (docs/mercator_pcb_capabilities_PRD.md C-D7): in the window that asks, and in the card. */
@Component({
  selector: 'app-pcb-myself-form',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './pcb-myself-form.component.html',
  styleUrl: './pcb-myself-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbMyselfFormComponent {
  /** What they said before; null the first time. */
  readonly maker = input<PcbMakerCopy | null>(null);
  readonly disabled = input(false);
  readonly submitted = output<MakerAbilities>();

  protected readonly colors = Color;
  protected readonly ways = VIAS;
  protected readonly vias = signal<MakerAbilities['vias']>('rivets');
  protected readonly platesHoles = signal(false);
  protected readonly viasUnderParts = signal(true);
  protected readonly changed = computed(() => {
    const maker = this.maker();
    return maker === null || JSON.stringify(abilitiesOf(maker)) !== JSON.stringify(this.abilities());
  });

  private readonly reset = effect(() => {
    const maker = this.maker();
    if (maker === null) return;
    untracked(() => {
      const { vias, platesHoles, viasUnderParts } = abilitiesOf(maker);
      this.vias.set(vias);
      this.platesHoles.set(platesHoles);
      this.viasUnderParts.set(viasUnderParts);
    });
  });

  private abilities(): MakerAbilities {
    return { vias: this.vias(), platesHoles: this.platesHoles(), viasUnderParts: this.viasUnderParts() };
  }

  /** The solder of a wire stands out on both sides, and a rivet can be pressed flat: that is where the other answer starts. */
  protected way(vias: MakerAbilities['vias']): void {
    this.vias.set(vias);
    this.viasUnderParts.set(vias !== 'wires');
  }

  protected submit(): void {
    this.submitted.emit(this.abilities());
  }
}
