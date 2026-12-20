import { boardSpace, ownersOf, referenceKey, type CadDocument, type Command, type PcbDesign, type RecordObject } from '@mintplayer/mercator-cad';
import { isPcbDesign } from '@mintplayer/mercator-snap';
import { SCHEMATIC } from '../drawing-parts';
import { emptyCommand, hexOf, joined, type StylesHost } from '../styles/styles-host';
import { designPlan, type DesignPlan } from './pcb-board';
import { applyDesignPlan } from './pcb-board-apply';
import { symbolNamesCommand } from './pcb-board-symbols';
import { designInRecords } from './pcb-design-records';
import { referredKeys } from './pcb-followers';

/** The boards follow with the same change this often in a row at most. After that, two tabs undo each other's work, and it would never end. */
const MAX_SAME = 3;
const NAME = 'Follow';

/** A footprint that went off a board with its part: all its records, its own first. */
interface TakenOff {
  readonly part: number;
  readonly owner: string;
  readonly records: readonly (readonly [string, RecordObject])[];
}

/**
 * The boards this tab holds brought in step after another tab changed the schematic, or after this tab got a board from another one
 * (docs/mercator_multi_board_PRD.md §8.2 item 8): what `boardFollowers` does in the command of the one that changes it. The tab that holds the
 * schematic also lets a net go that no board has any more. It is no undo step: undoing it would only put the board out of step.
 *
 * A part that the other tab takes off the schematic and puts back with an undo comes back to where its footprint stood.
 */
export class BoardFollower {
  /** What it did last, and how often in a row without a command of the user's in between. */
  private last = { did: '', times: 0 };
  private takenOff: TakenOff[] = [];

  constructor(private readonly host: StylesHost) {}

  /** The user did something: what it did last may be needed again after that. */
  userDid(): void {
    this.last.times = 0;
  }

  async follow(): Promise<void> {
    const { host } = this;
    const { view } = host;
    const { document } = view.builder.entities([]);
    const design = document.header.pcb;
    if (design === null || !isPcbDesign(document)) return;
    let plan = await designPlan(host, document, design);
    const records = this.comeBack(document, design, plan).flatMap((footprint) => footprint.records);
    if (records.length > 0) {
      await this.apply({
        name: NAME,
        operations: records.map(([handle, record]) => ({ op: 'put', handle, record })),
        inverses: records.map(([handle]) => ({ op: 'remove', handle })),
      });
      plan = await designPlan(host, document, design);
    }
    const names = view.parts.holds(SCHEMATIC) ? await symbolNamesCommand(host, document, NAME, plan.circuit, plan.index, new Set()) : emptyCommand(NAME);
    const header = view.contentHead.document['header'] as RecordObject | undefined;
    const command = designInRecords(view, joined(names, await applyDesignPlan(host, document, design, header, plan, NAME)));
    // Nothing to do is the usual answer.
    if (command.operations.length === 0) return;
    const did = JSON.stringify(command.operations);
    const again = did === this.last.did;
    if (again && this.last.times >= MAX_SAME) return;
    await this.apply(command);
    this.last = { did, times: again ? this.last.times + 1 : 1 };
    this.remember(command);
  }

  private async apply(command: Command): Promise<void> {
    const { view } = this.host;
    view.parts.claim(view, command.operations, command.inverses);
    view.parts.ahead.length = 0;
    view.history.forgetOver(command.operations);
    await this.host.applyEdit(command.operations, ownersOf(command), performance.now());
  }

  /** Keeps the footprints that a command took off the boards. */
  private remember({ operations, inverses }: Command): void {
    const gone = new Set(operations.flatMap((operation) => (operation.op === 'remove' ? [operation.handle] : [])));
    const records = inverses.flatMap((operation) => (operation.op === 'put' && gone.has(operation.handle) ? [[operation.handle, operation.record] as const] : []));
    for (const [handle, record] of records) {
      const part = (record['pcb'] as RecordObject | undefined)?.['part'] as RecordObject | undefined;
      if (record.$t !== 'Insert' || part === undefined) continue;
      this.takenOff.push({ part: part['id'] as number, owner: referenceKey(record['owner'])!, records: [[handle, record], ...records.filter(([, other]) => referenceKey(other['owner']) === handle)] });
    }
  }

  /** The footprints it took off whose part is on the schematic again and on no board yet. Each is looked at once: after that it is the user's. */
  private comeBack(document: CadDocument, design: PcbDesign, { implementations, parts }: DesignPlan): TakenOff[] {
    if (this.takenOff.length === 0) return [];
    const boards = new Map(design.boards.flatMap((board) => {
      const space = boardSpace(document, board);
      return space === null ? [] : [[hexOf(space.handle), board] as const];
    }));
    const known = this.host.view.builder.currentRecords().head.records;
    const back: TakenOff[] = [];
    this.takenOff = this.takenOff.filter((footprint) => {
      const { part, owner, records } = footprint;
      const board = boards.get(owner);
      const side = implementations.find(({ implementation }) => board !== undefined && implementation.boards.includes(board.id));
      // The board itself is gone.
      if (board === undefined || side === undefined) return false;
      const plug = side.implementation.connections.flatMap(({ plugs }) => plugs).find((one) => one.part === part);
      if (plug === undefined && !parts.has(part)) return true;
      if (!side.plan.unplaced.includes(part)) return false;
      if (this.host.view.parts.leavesAlone(board)) return true;
      const goesTo = plug?.board ?? side.places.of(part);
      const own = new Set(records.map(([handle]) => handle));
      // Its block, or its layer, may be gone meanwhile.
      const whole = records.every(([, record]) => referredKeys(record).every((key) => own.has(key) || known.has(key)));
      if (whole && (goesTo === null || goesTo === board.id)) back.push(footprint);
      return false;
    });
    return back;
  }
}
