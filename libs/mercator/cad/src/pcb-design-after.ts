import type { Operation } from './edits';
import { PcbDesign } from './generated/pcb/pcb';
import { DESIGN_PIECE_MEMBERS, designPieceMember, isDesignPiece } from './pcb-records';
import { valueOfRecord, type RecordObject, type RecordValue } from './records';

/**
 * The design as a command leaves it, before the command is applied (docs/mercator_multi_board_PRD.md D40, D42). Most commands change the open design in
 * place and state it whole: then it is `design` itself. A plan that ran on a document of its own says by the design's records what it changed, such as
 * a board that is gone.
 */
export function designAfter(design: PcbDesign, operations: readonly Operation[]): PcbDesign {
  const isWhole = (value: RecordValue | undefined): boolean => typeof value === 'object' && value !== null && DESIGN_PIECE_MEMBERS.some((member) => Array.isArray((value as RecordObject)[member]));
  if (operations.some((operation) => operation.op === 'header' && isWhole(operation.set['pcb']))) return design;
  const changes = operations.filter((operation) => (operation.op === 'header' ? operation.set['pcb'] != null : isDesignPiece(operation.handle)));
  if (changes.length === 0) return design;

  const now = Object.assign(new PcbDesign(), design);
  const lists = now as unknown as Record<string, { id: number }[]>;
  for (const operation of changes) {
    if (operation.op === 'header') {
      const kept = Object.fromEntries(DESIGN_PIECE_MEMBERS.map((member) => [member, lists[member]]));
      Object.assign(now, valueOfRecord(operation.set['pcb']), kept);
      continue;
    }
    const member = designPieceMember(operation.handle);
    const id = Number.parseInt(operation.handle.slice(3), 16);
    const others = lists[member].filter((item) => item.id !== id);
    if (operation.op === 'put') others.push(valueOfRecord(operation.record) as { id: number });
    lists[member] = others.sort((a, b) => a.id - b.id);
  }
  return now;
}
