import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ZoneSettings } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbRulesFacts } from '../annotate/annotation.protocol';

/** A length typed with a point or a comma; NaN for anything else. */
export const typedLength = (text: string): number => (text.trim() === '' ? NaN : Number(text.trim().replace(',', '.')));

/** How a zone joins its net's pads, as `PcbZoneConnection` numbers them. */
export const ZONE_CONNECTIONS = [
  { value: 2, key: 'app.pcbZoneThermal' },
  { value: 1, key: 'app.pcbZoneSolid' },
  { value: 3, key: 'app.pcbZoneNone' },
] as const;

/**
 * ZONE's form (docs/mercator_pcb_PRD.md §5.6 B6, D12): the pour's net and copper layer, its priority, and its clearance and minimum
 * width (empty or 0 takes the net class's), how it joins the pads of its net, and whether islands go. The outline is drawn after it.
 */
@Component({
  selector: 'app-pcb-zone-dialog',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-zone-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbZoneDialogComponent {
  readonly open = input.required<boolean>();
  /** The nets and copper layers; null while the worker reads them. */
  readonly facts = input<PcbRulesFacts | null>(null);
  readonly submitted = output<ZoneSettings>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly connections = ZONE_CONNECTIONS;

  protected readonly net = signal(0);
  protected readonly copper = signal(0);
  protected readonly priority = signal('0');
  protected readonly clearance = signal('');
  protected readonly minWidth = signal('');
  protected readonly connection = signal(2);
  protected readonly removeIslands = signal(true);

  /**
   * A ground net first, on the current copper layer, as KiCad's form does. Not the bottom by default: a pour removes the islands
   * its net's copper does not reach, so on a board of surface-mount parts a bottom pour would come out empty.
   */
  private readonly reset = effect(() => {
    const facts = this.facts();
    if (facts === null) return;
    untracked(() => {
      const ground = facts.nets.find((net) => /^(GND|VSS|AGND|DGND)$/i.test(net.name)) ?? facts.nets[0];
      this.net.set(ground?.id ?? 0);
      this.copper.set(facts.copper.some((layer) => layer.copper === facts.layer) ? facts.layer : (facts.copper[0]?.copper ?? 0));
    });
  });

  /** The lengths typed, each a number not below 0; empty is 0, which takes the net class's. */
  protected valid(): boolean {
    const priority = Number(this.priority());
    return Number.isInteger(priority) && priority >= 0 && [this.clearance(), this.minWidth()].every((text) => text.trim() === '' || typedLength(text) >= 0);
  }

  protected apply(): void {
    if (!this.valid()) return;
    const length = (text: string) => (text.trim() === '' ? 0 : typedLength(text));
    this.submitted.emit({
      net: this.net(),
      copper: this.copper(),
      priority: Number(this.priority()),
      clearance: length(this.clearance()),
      minWidth: length(this.minWidth()),
      connection: this.connection(),
      removeIslands: this.removeIslands(),
    });
  }
}
