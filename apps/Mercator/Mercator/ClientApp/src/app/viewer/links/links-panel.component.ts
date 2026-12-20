import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { LinkConflict } from '../annotate/annotation.protocol';
import { linkTitle, type LinkRow } from './document-links';

/** What a row of the Links window shows as its state. */
export type LinkState = 'gone' | 'frozen' | 'waiting' | 'conflicts' | 'upToDate';

/** A link's state, the worst first: a source gone, frozen, updates that wait, conflicts, else up to date. */
export function linkState(row: LinkRow): LinkState {
  if (row.gone) return 'gone';
  if (row.frozen) return 'frozen';
  if (row.waiting) return 'waiting';
  if (row.conflicts.length > 0) return 'conflicts';
  return 'upToDate';
}

/**
 * The Links window (docs/mercator_pcb_PRD.md §5.8 J7, D22): every link the drawing holds, what it copies from, its state and its
 * conflicts. Update now copies the source again; Freeze stops the updates (the copy stays as it is); Detach lets go of the link, and
 * what it copied stays as the drawing's own.
 */
@Component({
  selector: 'app-links-panel',
  imports: [BsBadgeComponent, BsButtonTypeDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './links-panel.component.html',
  styleUrl: './links-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class LinksPanelComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly rows = input.required<readonly LinkRow[]>();
  /** This tab holds the edit lease: without it the window only shows. */
  readonly editing = input(false);
  readonly busy = input(false);
  readonly updateNow = output<LinkRow>();
  readonly freeze = output<{ readonly row: LinkRow; readonly frozen: boolean }>();
  readonly detach = output<LinkRow>();

  protected readonly colors = Color;
  protected readonly state = linkState;
  protected readonly title = linkTitle;

  protected stateColour(row: LinkRow): 'danger' | 'secondary' | 'warning' | 'success' {
    switch (linkState(row)) {
      case 'gone':
      case 'conflicts':
        return 'danger';
      case 'frozen':
        return 'secondary';
      case 'waiting':
        return 'warning';
      default:
        return 'success';
    }
  }

  protected conflictText(conflict: LinkConflict): string {
    if (conflict.kind === 'boardGone') return this.lang.t('app.linkConflictBoardGone');
    if (conflict.kind === 'shapeGone') return `${this.lang.t('app.linkConflictShapeGone')} (${this.lang.t(`app.linkRole_${conflict.role}`)})`;
    if (conflict.kind === 'tieWaits') return `${this.lang.t('app.linkConflictTieWaits')} ${conflict.anchor} (${conflict.moved.toFixed(3)})`;
    return conflict.moved === null
      ? `${this.lang.t('app.linkConflictTieGone')} ${conflict.anchor}`
      : `${this.lang.t('app.linkConflictTieMoved')} ${conflict.anchor} (${conflict.moved.toFixed(3)})`;
  }

  protected when(modified: string): string {
    const time = Date.parse(modified);
    return Number.isFinite(time) ? new Date(time).toLocaleString() : '';
  }
}
