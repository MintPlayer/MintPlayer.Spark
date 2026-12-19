import { describe, expect, it } from 'vitest';
import { drive, typed } from './command-drive.testing';
import type { CommandSession } from './command-session';
import { LINK_ANCHORS_DIALOG, LINK_REFERENCE_DIALOG, nearestAnchor, tieCommand, xrefCommand, type LinkAnchorChoice, type ReferenceChoice } from './document-link-commands';
import { BOARD_REFERENCE_PRESET } from './document-link-ops';
import type { MeasureContext } from './measure-tool';
import type { SelectedEntity } from './selection';

// docs/mercator_pcb_PRD.md §5.8 J5, J7: XREF shows another document's content, and TIE ties a shape to a connector of a board reference.

/** A context whose single pick is always `entity`: the drive tests answer a select step with it. */
const picking = (entity: SelectedEntity): MeasureContext => ({ snaps: { pickEntity: () => entity }, radius: 1, drawn: [], hidden: new Set(), edits: [] }) as unknown as MeasureContext;
const answer = (value: unknown) => (s: CommandSession) => expect(s.submit(value)).toBe(true);

describe('XREF', () => {
  it('asks for the document and attaches what the page read of it, as one change', async () => {
    const records = { schema: 4, document: { $t: 'CadDocument' }, records: new Map() };
    const choice: ReferenceChoice = { source: { id: 'drawings/board', name: 'Board', modified: '2026-12-17T10:00:00.000Z' }, layers: [], preset: BOARD_REFERENCE_PRESET, boards: [{ id: 2, name: 'Display' }], records };
    const { modified } = await drive(xrefCommand, [
      (s) => expect(s.request).toMatchObject({ kind: 'dialog', dialog: LINK_REFERENCE_DIALOG }),
      answer(choice),
    ]);
    expect(modified).toEqual([{ name: 'linkAttach', entities: [], change: { kind: 'link', op: { op: 'attach', source: choice.source, layers: [], preset: 'board', boards: choice.boards, records } } }]);
  });

  it('makes nothing when the picker is dismissed', async () => {
    const { modified } = await drive(xrefCommand, [answer(null)]);
    expect(modified).toEqual([]);
  });
});

describe('TIE', () => {
  const reference: SelectedEntity = { handle: 'A1', cell: 3 };
  const shape: SelectedEntity = { handle: 'B2', cell: 3 };
  const anchors: LinkAnchorChoice[] = [
    { block: '1F', name: 'J1', at: [10, 10] },
    { block: '1F', name: 'J2', at: [50, 10] },
  ];

  it('takes the reference, asks the page for its anchors, then ties the shape to the connector nearest the click', async () => {
    const { modified } = await drive(tieCommand, [
      (s) => {
        expect(s.request).toMatchObject({ kind: 'select', prompt: 'linkTieReference', single: true });
        s.pick([0, 0], picking(reference));
      },
      (s) => {
        // The form carries the reference: the page asks the worker where it draws its anchors.
        expect(s.request).toMatchObject({ kind: 'dialog', dialog: LINK_ANCHORS_DIALOG, data: reference });
        s.submit(anchors);
      },
      (s) => {
        expect(s.request).toMatchObject({ kind: 'select', prompt: 'linkTieShape', single: true });
        s.pick([0, 0], picking(shape));
      },
      typed('48,12'),
    ]);
    expect(modified).toEqual([{ name: 'linkTie', entities: [], change: { kind: 'link', op: { op: 'tie', block: '1F', anchor: 'J2', shape: 'B2' } } }]);
  });

  it('says so when the picked shape is no reference with anchors', async () => {
    const { modified, said } = await drive(tieCommand, [(s) => s.pick([0, 0], picking(reference)), answer([])]);
    expect(said).toEqual(['linkTieNoAnchors']);
    expect(modified).toEqual([]);
  });

  it('ends without a tie at Escape on the point', async () => {
    const { modified } = await drive(tieCommand, [(s) => s.pick([0, 0], picking(reference)), answer(anchors), (s) => s.pick([0, 0], picking(shape)), (s) => s.escape()]);
    expect(modified).toEqual([]);
  });
});

describe('nearestAnchor', () => {
  it('is the anchor closest to the point, and none without anchors', () => {
    const anchors: LinkAnchorChoice[] = [
      { block: '1', name: 'J1', at: [0, 0] },
      { block: '1', name: 'J2', at: [10, 0] },
    ];
    expect(nearestAnchor(anchors, [6, 1])?.name).toBe('J2');
    expect(nearestAnchor(anchors, [4, -1])?.name).toBe('J1');
    expect(nearestAnchor([], [0, 0])).toBeNull();
  });
});
