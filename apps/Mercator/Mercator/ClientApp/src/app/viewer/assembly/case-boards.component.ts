import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BoardStand, CaseSide, type EnclosureCase } from '@mintplayer/mercator-cad';
import { boardKey, settingOfBoard, settingOfOpening, withBoard, withOpening, type OpeningName } from '@mintplayer/mercator-enclosure';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { numberOf } from './case-settings.component';
import { sideKey, SIDES, tenths } from './case-texts';
import type { AssembledBoard, AssembledCase } from './assembly.protocol';

const STANDS: readonly { readonly stand: BoardStand; readonly key: string }[] = [
  { stand: BoardStand.Flat, key: 'app.caseStandFlat' },
  { stand: BoardStand.OnBottomEdge, key: 'app.caseStandBottom' },
  { stand: BoardStand.OnRightEdge, key: 'app.caseStandRight' },
  { stand: BoardStand.OnTopEdge, key: 'app.caseStandTop' },
  { stand: BoardStand.OnLeftEdge, key: 'app.caseStandLeft' },
];

/** A connector on the list, with the opening it has now. */
interface ConnectorRow extends OpeningName {
  readonly boardLabel: string;
  readonly side: CaseSide;
  /** Where it comes out now, in words. */
  readonly now: string;
  readonly width: number;
  readonly height: number;
  readonly set: { readonly width: number; readonly height: number; readonly along: number; readonly up: number };
  readonly open: boolean;
}

/** Where the boards of an enclosure stand, and where their connectors come out (docs/mercator_multi_board_PRD.md D21, D22). */
@Component({
  selector: 'app-case-boards',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, FormsModule, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './case-boards.component.html',
  styleUrl: './case-boards.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CaseBoardsComponent {
  private readonly language = inject(SparkLanguageService);

  readonly enclosure = input.required<AssembledCase>();
  readonly boards = input.required<readonly (AssembledBoard & { readonly label: string })[]>();
  /** Another tab edits the drawing: what is set can be read. */
  readonly locked = input(false);
  /** Not `change`: the fields' own event of that name comes up to here too. */
  readonly caseChange = output<EnclosureCase>();
  readonly turnOver = output<AssembledBoard>();

  protected readonly colors = Color;
  protected readonly stands = STANDS;
  protected readonly sides = SIDES;
  protected readonly flat = BoardStand.Flat;
  protected readonly numberOf = numberOf;
  /** The connector whose opening is being changed. */
  protected readonly chosen = signal('');

  protected readonly rows = computed(() =>
    this.boards().map((board, _at, boards) => {
      const set = settingOfBoard(this.enclosure().settings, board);
      // Copies of the same board are numbered in the order of the list.
      const copies = boards.filter((other) => boardKey(other) === boardKey(board));
      const label = copies.length > 1 ? `${board.label} (${copies.indexOf(board) + 1})` : board.label;
      return { board, label, set, height: tenths(board.height, this.language.language()) };
    }),
  );
  protected readonly connectors = computed<readonly ConnectorRow[]>(() => {
    const { settings, made } = this.enclosure();
    // The same board shown twice has its connectors once: what is set of one counts for both.
    const seen = new Set<string>();
    return this.boards().flatMap(({ design, board, label, connectors }) =>
      connectors.flatMap(({ designator, inside }): ConnectorRow[] => {
        const key = `${design}/${board}/${designator}`;
        if (seen.has(key)) return [];
        seen.add(key);
        const set = settingOfOpening(settings, { design, board, connector: designator });
        const opening = made?.openings.find((one) => one.design === design && one.board === board && one.connector === designator);
        const now = opening !== undefined ? this.language.t(sideKey(opening.side)) : this.language.t(inside ? 'app.caseOpeningInside' : 'app.caseOpeningNone');
        return [{ design, board, connector: designator, boardLabel: label, side: set.side, now, width: opening?.width ?? 0, height: opening?.height ?? 0, set, open: opening !== undefined }];
      }),
    );
  });

  protected keyOf({ design, board, connector }: OpeningName): string {
    return `${design}/${board}/${connector}`;
  }

  protected setBoard(board: AssembledBoard, change: Parameters<typeof withBoard>[2]): void {
    this.caseChange.emit(withBoard(this.enclosure().settings, board, change));
  }

  protected setOpening(name: OpeningName, change: Parameters<typeof withOpening>[2]): void {
    this.caseChange.emit(withOpening(this.enclosure().settings, name, change));
  }

  protected rounded(value: number): string {
    return tenths(value, this.language.language());
  }
}
