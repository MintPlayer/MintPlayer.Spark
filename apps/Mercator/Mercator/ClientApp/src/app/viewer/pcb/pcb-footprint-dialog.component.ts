import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { PartPreview } from '@mintplayer/mercator-pcb';
import type { FootprintAnswer } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { PartPreviewComponent } from '../../pcb/part-preview.component';
import type { ComponentVariant } from '../../pcb/parts-library';
import { failureText } from '../../pcb/pcb-parts';
import { PcbPartsLibraryService } from '../../pcb/pcb-parts-library.service';
import type { PcbFootprintFacts } from '../annotate/annotation.protocol';
import { LibraryFootprints, type ShippedFootprints } from './library-footprints';

/**
 * CHOOSEFOOTPRINT's form (docs/mercator_multi_board_PRD.md D42): another footprint for the selected parts in this implementation, such as a
 * prototype's through-hole ones. It offers what their component has in the design, and what Mercator ships for it.
 */
@Component({
  selector: 'app-pcb-footprint-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    PartPreviewComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-footprint-dialog.component.html',
  styleUrl: './pcb-boards-dialogs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbFootprintDialogComponent {
  readonly open = input.required<boolean>();
  readonly facts = input<PcbFootprintFacts | null>(null);
  /** The implementation it is for; null when the design has only one. */
  readonly implementation = input<string | null>(null);
  readonly submitted = output<FootprintAnswer>();
  readonly dismissed = output<void>();

  private readonly lang = inject(SparkLanguageService);
  private readonly library = new LibraryFootprints(inject(PcbPartsLibraryService), inject(SparkService));

  protected readonly colors = Color;
  /** One of the component's footprints, by its block, or a shipped one. */
  protected readonly choice = signal<string | ComponentVariant>('');
  private readonly shipped = signal<ShippedFootprints | null>(null);
  /** The shipped footprints the component does not have yet. */
  protected readonly others = computed(() => {
    const own = new Set(this.facts()?.footprints);
    return this.shipped()?.variants.filter(({ label }) => !own.has(label)) ?? [];
  });
  protected readonly picture = signal<PartPreview | null>(null);
  protected readonly reading = signal(false);
  protected readonly taking = signal(false);
  protected readonly failed = signal<string | null>(null);

  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts === null) return;
    untracked(() => {
      this.choice.set(facts.chosen === '' ? facts.footprints[0] : facts.chosen);
      this.shipped.set(null);
      this.picture.set(null);
      this.failed.set(null);
      void this.read(facts);
    });
  });

  /** What is shipped for the component comes a moment later: the first time, the whole list of parts is read for it. */
  private async read(facts: PcbFootprintFacts): Promise<void> {
    this.reading.set(true);
    try {
      const shipped = await this.library.of(facts.libraryId);
      if (this.facts() === facts) this.shipped.set(shipped);
    } catch (error) {
      if (this.facts() === facts) this.failed.set(failureText(error, this.lang));
    } finally {
      if (this.facts() === facts) this.reading.set(false);
    }
  }

  protected names(): string {
    return this.facts()?.of.map(({ designator }) => designator).join(', ') ?? '';
  }

  protected choose(choice: string | ComponentVariant): void {
    this.choice.set(choice);
    this.picture.set(null);
    const shipped = this.shipped();
    if (typeof choice === 'string' || shipped === null) return;
    // No picture is no reason to stop: the name says what it is.
    this.library.picture(shipped, choice).then(
      (picture) => this.choice() === choice && this.picture.set(picture),
      () => undefined,
    );
  }

  protected async apply(): Promise<void> {
    const facts = this.facts();
    const choice = this.choice();
    const shipped = this.shipped();
    if (facts === null) return;
    const parts = facts.of.map(({ part }) => part);
    if (typeof choice === 'string') {
      this.submitted.emit({ parts, footprint: choice });
      return;
    }
    if (shipped === null) return;
    this.taking.set(true);
    this.failed.set(null);
    try {
      const library = await this.library.take(shipped, choice);
      // Closed meanwhile: nothing waits for an answer any more.
      if (library !== null && this.facts() === facts && this.open()) this.submitted.emit({ parts, footprint: library.block, library });
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.taking.set(false);
    }
  }
}
