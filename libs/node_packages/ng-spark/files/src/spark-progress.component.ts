import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BsProgressBarComponent, BsProgressComponent } from '@mintplayer/ng-bootstrap/progress-bar';
import { formatFileSize } from '@mintplayer/ng-spark/models';
import { SparkProgress, SparkProgressPhase, sparkProgressPercent } from './spark-progress';

/**
 * The phases of a `SparkProgress`, each with its label, its figure ("12.3 MB / 219 MB", "1,204 / 4,005") and a bar: striped
 * while under way, indeterminate while its total is unknown, red when it failed (D34 of docs/mercator_PRD.md).
 */
@Component({
  selector: 'spark-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BsProgressComponent, BsProgressBarComponent],
  templateUrl: './spark-progress.component.html',
  styleUrl: './spark-progress.component.scss',
})
export class SparkProgressComponent {
  readonly progress = input.required<SparkProgress>();

  protected percent(phase: SparkProgressPhase): number {
    return sparkProgressPercent(phase);
  }

  protected color(phase: SparkProgressPhase): 'primary' | 'success' | 'danger' | 'secondary' {
    switch (phase.state) {
      case 'failed': return 'danger';
      case 'done': return 'success';
      case 'active': return 'primary';
      default: return 'secondary';
    }
  }

  protected figure(phase: SparkProgressPhase): string {
    const format = phase.unit === 'bytes' ? (n: number) => formatFileSize(n) : (n: number) => n.toLocaleString();
    if (phase.state === 'pending' || phase.unit === 'none') return '';
    return phase.total === null ? format(phase.done) : `${format(phase.done)} / ${format(phase.total)}`;
  }
}
