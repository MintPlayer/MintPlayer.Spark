import { BlockRecord, CadDocument, DocumentAnchor, DocumentLink, DocumentTie, type RecordObject } from '@mintplayer/mercator-cad';
import { BOARD_REFERENCE_PRESET } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { boardsWaiting, linkFacts, statedLinks, tieConflicts } from './document-links';
import { copyDigest } from './reference-links';

// docs/mercator_pcb_PRD.md §5.8 J5, J7: the links the worker reads from the drawing, the conflicts of a reference's ties, the links a
// save states to the server, and the digest that lets an update that would copy the same again write the time only.

const anchor = (name: string, x: number, y: number): DocumentAnchor => Object.assign(new DocumentAnchor(), { name, x, y });
const tie = (shape: string, name: string, x: number, y: number): DocumentTie => Object.assign(new DocumentTie(), { shape, anchor: name, x, y });

function withReference(document: CadDocument, name: string, link: Partial<DocumentLink>): BlockRecord {
  const block = new BlockRecord();
  block.name = name;
  block.handle = 0x1f + document.blockRecords.entries().length;
  block.link = Object.assign(new DocumentLink(), link);
  document.blockRecords.add(block);
  return block;
}

describe('tieConflicts', () => {
  it('is none while each tied anchor is where it was tied, and names an anchor that moved or is gone', () => {
    const link = Object.assign(new DocumentLink(), {
      anchors: [anchor('J1', 10, 10), anchor('J2', 52, 10)],
      ties: [tie('B1', 'J1', 10, 10), tie('B2', 'J2', 50, 10), tie('B3', 'J3', 0, 0)],
    });
    expect(tieConflicts(link)).toEqual([
      { kind: 'tieOff', anchor: 'J2', shape: 'B2', moved: 2 },
      { kind: 'tieOff', anchor: 'J3', shape: 'B3', moved: null },
    ]);
  });
});

describe('linkFacts and statedLinks', () => {
  it('lists each reference with its block, and states one link per source to the server', () => {
    const document = new CadDocument();
    const first = withReference(document, 'Board', { sourceId: 'drawings/board', sourceName: 'Board', sourceModified: '2026-12-17T11:00:00.000Z', frozen: true });
    withReference(document, 'Board (2)', {
      sourceId: 'drawings/board',
      sourceName: 'Board',
      sourceModified: '2026-12-17T10:00:00.000Z',
      anchors: [anchor('J1', 1, 1)],
      ties: [tie('B1', 'J1', 0, 0)],
    });
    withReference(document, 'Plan', { sourceId: 'drawings/plan', sourceName: 'Plan', sourceModified: '2026-12-17T09:00:00.000Z' });

    const facts = linkFacts(document);
    expect(facts.map((link) => [link.kind, link.sourceId, link.block, link.frozen, link.conflicts.length])).toEqual([
      ['reference', 'drawings/board', first.handle.toString(16).toUpperCase(), true, 0],
      ['reference', 'drawings/board', expect.any(String), false, 1],
      ['reference', 'drawings/plan', expect.any(String), false, 0],
    ]);
    // Two references of one source are one link to the server: the earliest copy, frozen only when both are, the conflicts summed.
    expect(statedLinks(document)).toEqual([
      { sourceId: 'drawings/board', kind: 'reference', sourceModified: '2026-12-17T10:00:00.000Z', frozen: false, conflicts: 1 },
      { sourceId: 'drawings/plan', kind: 'reference', sourceModified: '2026-12-17T09:00:00.000Z', frozen: false, conflicts: 0 },
    ]);
  });

  it('states a link per board that a drawing shows (multi-board PRD D27)', () => {
    const document = new CadDocument();
    const shown = { sourceId: 'drawings/design', sourceName: 'Design', preset: BOARD_REFERENCE_PRESET, sourceModified: '2026-12-20T10:00:00.000Z' };
    withReference(document, 'Control', { ...shown, board: 1 });
    withReference(document, 'Power', { ...shown, board: 2, frozen: true });
    withReference(document, 'Power (2)', { ...shown, board: 2 });
    expect(statedLinks(document)).toEqual([
      { sourceId: 'drawings/design', kind: 'reference', sourceModified: '2026-12-20T10:00:00.000Z', frozen: false, conflicts: 0, board: 1 },
      { sourceId: 'drawings/design', kind: 'reference', sourceModified: '2026-12-20T10:00:00.000Z', frozen: false, conflicts: 0, board: 2 },
    ]);
  });

  it('knows the boards a new enclosure was made for, until they are in it (multi-board PRD D29)', () => {
    const link = { sourceId: 'drawings/amp', kind: 'reference' as const, sourceModified: '1970-01-01T00:00:00+00:00', frozen: false, conflicts: 0 };
    expect(boardsWaiting([{ ...link, board: 1 }, { ...link, board: 8 }, { ...link, sourceId: 'drawings/other', board: 3 }])).toEqual({ design: 'amp', boards: [1, 8] });
    expect(boardsWaiting([link])).toEqual({ design: 'amp', boards: [] });
    expect(boardsWaiting([{ ...link, sourceModified: '2026-12-20T10:00:00Z', board: 1 }])).toBeNull();
  });

  it('is empty for a drawing without links', () => {
    expect(linkFacts(new CadDocument())).toEqual([]);
    expect(statedLinks(new CadDocument())).toEqual([]);
  });
});

describe('copyDigest', () => {
  const line = (handle: string, x: number, owner: string, layer: string): [string, RecordObject] => [
    handle,
    { $t: 'Line', $k: 2 ** 40 + parseInt(handle, 16), owner: { $h: owner }, layer: { $h: layer }, startPoint: { $t: 'XYZ', x, y: 0, z: 0 }, endPoint: { $t: 'XYZ', x: x + 1, y: 0, z: 0 } },
  ];

  it('is the same for the same content copied again under other handles, and differs when the content does', () => {
    const before = copyDigest([[line('A1', 0, '1F', '10')], [line('A2', 5, '1F', '10')]], [anchor('J1', 1, 2)]);
    const again = copyDigest([[line('B7', 0, '1F', '10')], [line('B8', 5, '1F', '10')]], [anchor('J1', 1, 2)]);
    expect(again).toBe(before);
    expect(copyDigest([[line('B7', 0, '1F', '10')], [line('B8', 6, '1F', '10')]], [anchor('J1', 1, 2)])).not.toBe(before);
    // A connector that moved is a change, as a shape is.
    expect(copyDigest([[line('B7', 0, '1F', '10')], [line('B8', 5, '1F', '10')]], [anchor('J1', 1, 3)])).not.toBe(before);
    // So is a shape on another layer.
    expect(copyDigest([[line('B7', 0, '1F', '11')], [line('B8', 5, '1F', '10')]], [anchor('J1', 1, 2)])).not.toBe(before);
  });
});
