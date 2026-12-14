import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import type { PlanFinding } from '@mintplayer/mercator-snap';
import { findingKey, openFindings } from './plot-check-list';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * PLOTCHECK's list (D12, F3): what the decree's list finds missing, and what only a person can look at. Each line can be ticked off
 * and zoomed to; the plot can go on anyway. The page owns the words (`app.plotCheck…`); nothing here decides about the plot.
 */
@Component({
  selector: 'app-plot-check-dialog',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './plot-check-dialog.component.html',
  styleUrl: './plot-check-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlotCheckDialogComponent {
  readonly open = input.required<boolean>();
  readonly findings = input<readonly PlanFinding[]>([]);
  /** Zoom to the shapes (or the place) of a finding. */
  readonly zoom = output<PlanFinding>();
  /** The surveyor goes on to the plot with what is left. */
  readonly plotAnyway = output<void>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly ticked = signal<ReadonlySet<string>>(new Set());
  protected readonly remaining = computed(() => openFindings(this.findings(), this.ticked()));

  constructor() {
    // A new check starts with nothing ticked off.
    effect(() => {
      this.findings();
      untracked(() => this.ticked.set(new Set()));
    });
  }

  protected key(f: PlanFinding): string {
    return findingKey(f);
  }

  protected tick(f: PlanFinding, on: boolean): void {
    this.ticked.update((set) => {
      const next = new Set(set);
      if (on) next.add(findingKey(f));
      else next.delete(findingKey(f));
      return next;
    });
  }

  protected canZoom(f: PlanFinding): boolean {
    return f.shapes.length > 0 || f.at !== null;
  }
}
