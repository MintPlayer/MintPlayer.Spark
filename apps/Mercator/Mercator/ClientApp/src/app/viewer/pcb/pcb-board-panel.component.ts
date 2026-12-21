import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BOARD_UNITS } from '@mintplayer/mercator-core';
import { BOARD_GRIDS, boardGridLabel, boardGridOf, type BoardGrid } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { BoardFormRequest } from '@mintplayer/mercator-snap';
import type { PcbBoardState } from '../annotate/annotation.protocol';
import type { BoardTodo, BoardTodoAction } from './board-todo';
import { ON_NO_BOARD } from './design-boards';
import type { BoardRow, PcbBoardsPage } from './pcb-boards-page';
import { PcbMakerCardComponent } from './pcb-maker-card.component';
import type { PcbMakerPage } from './pcb-maker-page';

/**
 * The Board window. On top the design's boards, the one in view marked (docs/mercator_multi_board_PRD.md D2), and the ways it is built when there is
 * more than one (D42). What follows is about the board in view: what it still needs, each with its buttons (docs/mercator_command_ui_PRD.md D45).
 *
 * Then its sync (docs/mercator_pcb_PRD.md §5.6 B2, D4): the board follows the schematic as it changes; Freeze stops that, and the
 * window counts what waits until Unfreeze applies it, as one step. The unplaced tray lists the parts whose footprint is not on the
 * board yet, by designator: "Place" starts PLACEBOARD with that part. The grid and the unit (§5.6 B9, D10) are the design's own settings.
 */
@Component({
  selector: 'app-pcb-board-panel',
  imports: [BsBadgeComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsSelectComponent, BsSelectOption, BsTableComponent, FormsModule, PcbMakerCardComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './pcb-board-panel.component.html',
  styleUrl: './pcb-board-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: Ctrl+Z takes a change back, a letter starts a command.
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class PcbBoardPanelComponent {
  /** The board's state; null when the drawing is no design. */
  readonly state = input.required<PcbBoardState | null>();
  /** What is left to do. */
  readonly todo = input<readonly BoardTodo[]>([]);
  readonly run = output<BoardTodoAction>();
  readonly freeze = output<boolean>();
  readonly place = output<number>();
  /** §5.6 B9: a grid or a unit chosen; the page stores it in the design, as one step. */
  readonly units = output<{ grid?: number; gridUnit?: string; displayUnit?: string }>();
  /** Whether the lines of the design's enclosure are drawn (docs/mercator_command_ui_PRD.md D58); null when it has none. */
  readonly enclosure = input<boolean | null>(null);
  readonly enclosureChange = output<boolean>();
  /** Whether the board is seen from below (docs/mercator_pcb_quality_PRD.md Q-D24). */
  readonly below = input(false);
  readonly belowChange = output<boolean>();

  /** The design's boards (multi-board PRD D2, D42). */
  readonly boards = input.required<PcbBoardsPage>();
  /** Who makes the board in view (docs/mercator_pcb_quality_PRD.md Q-D21d). */
  readonly maker = input.required<PcbMakerPage>();
  readonly form = output<BoardFormRequest>();
  /** A command of the boards: NEWBOARD, SENDTOBOARD, IMPLEMENTATION, TAKELAYOUT, CONNECTIONS. */
  readonly command = output<'pcbNewBoard' | 'pcbSend' | 'pcbNewImplementation' | 'pcbSplit' | 'pcbTakeLayout' | 'pcbConnections' | 'pcbPanel'>();
  /** A part of the tray, by its id, to another board. */
  readonly send = output<number>();

  protected readonly colors = Color;
  protected readonly noBoard = ON_NO_BOARD;
  protected readonly gridLabel = boardGridLabel;
  protected readonly unitList = BOARD_UNITS;
  /** The presets, and the design's own grid when it is none of them. */
  protected readonly grids = computed((): readonly BoardGrid[] => {
    const state = this.state();
    if (state === null || boardGridOf(state.grid) !== null) return BOARD_GRIDS;
    const unit = state.gridUnit === 'mm' ? 'mm' : 'mil';
    return [...BOARD_GRIDS, { mm: state.grid, unit, value: Math.round((unit === 'mm' ? state.grid : state.grid / 0.0254) * 1e4) / 1e4 }];
  });
  protected readonly grid = computed(() => {
    const state = this.state();
    return state === null ? null : (this.grids().find((grid) => Math.abs(grid.mm - state.grid) < 1e-6) ?? null);
  });

  protected counted(text: string, { count, more }: BoardTodo): string {
    return text.replace('{n}', String(count)).replace('{m}', String(more));
  }

  /** "12 parts", and how many still wait for a place. */
  protected partsText(row: BoardRow, text: string): string {
    return text.replace('{n}', String(row.parts)).replace('{m}', String(row.waiting));
  }

  protected chooseGrid(grid: BoardGrid | null): void {
    if (grid !== null) this.units.emit({ grid: grid.mm, gridUnit: grid.unit });
  }
}
