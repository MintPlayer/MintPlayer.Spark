import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { PlaceAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { failureText } from '../../pcb/pcb-parts';
import { placeChoice, PlaceRefused } from '../../pcb/place-component';
import type { PcbWaitingPart } from '../annotate/annotation.protocol';

/** A component of the user's library, as the list shows it. */
interface ListedComponent {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly description: string;
}

/** The type the components are, as Spark's routes name it. */
const COMPONENT_TYPE = 'pcbcomponent';

/**
 * PLACE's form (docs/mercator_pcb_PRD.md §5.5 C3): the user's components with a search. A choice reads the component with its symbols
 * and footprints (`placeChoice`) and answers with what the design copies; a built-in part is copied on the parts page first. On a sheet
 * it lists the parts waiting on the board for their gates first (D26); on the board it says the footprint is what goes there.
 */
@Component({
  selector: 'app-pcb-place-dialog',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './pcb-place-dialog.component.html',
  styleUrl: './pcb-place-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbPlaceDialogComponent {
  readonly open = input.required<boolean>();
  /** PLACE on the board (D26): the choice places the component's footprint, a part its sheet gets later. */
  readonly board = input(false);
  /** On a sheet: the parts placed on the board first, waiting for their gates (D26); null while the worker reads them. */
  readonly waiting = input<readonly PcbWaitingPart[] | null>(null);
  readonly submitted = output<PlaceAnswer>();
  readonly dismissed = output<void>();

  private readonly spark = inject(SparkService);
  private readonly lang = inject(SparkLanguageService);
  protected readonly colors = Color;
  protected readonly components = signal<readonly ListedComponent[] | 'loading' | 'failed'>('loading');
  protected readonly query = signal('');
  protected readonly reading = signal<string | null>(null);
  protected readonly failed = signal<string | null>(null);

  protected readonly shown = computed(() => {
    const all = this.components();
    if (typeof all === 'string') return [];
    const words = this.query().toLowerCase().split(/\s+/u).filter((word) => word !== '');
    return all.filter((component) => words.every((word) => `${component.name} ${component.prefix} ${component.description}`.toLowerCase().includes(word)));
  });

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => void this.load());
    });
  }

  protected typed(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected setQuery(text: string): void {
    this.query.set(text);
  }

  private async load(): Promise<void> {
    this.components.set('loading');
    this.failed.set(null);
    this.reading.set(null);
    try {
      const result = await this.spark.executeQueryByName('My_PcbComponents', { take: 1000 });
      const text = (item: (typeof result.items)[number], key: string): string => String(item.values.find((v) => v.key === key)?.value ?? '');
      this.components.set(
        result.items
          .map((item) => ({ id: item.id, name: text(item, 'Name'), prefix: text(item, 'Prefix'), description: text(item, 'Description') }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    } catch {
      this.components.set('failed');
    }
  }

  /** A part waiting on the board: its gates are placed next, as that part (D26). */
  protected chooseWaiting(part: PcbWaitingPart): void {
    if (this.reading() !== null) return;
    this.submitted.emit({ waiting: part.part });
  }

  protected async choose(component: ListedComponent): Promise<void> {
    if (this.reading() !== null) return;
    this.reading.set(component.id);
    this.failed.set(null);
    try {
      this.submitted.emit(await placeChoice(await this.spark.get(COMPONENT_TYPE, component.id)));
    } catch (error) {
      this.failed.set(error instanceof PlaceRefused ? this.lang.t(`app.${error.code}`) : failureText(error, this.lang));
    } finally {
      this.reading.set(null);
    }
  }
}
