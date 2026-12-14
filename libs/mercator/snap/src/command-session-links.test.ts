import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ, type Draft } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import type { Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, isPoint, type CommandHost } from './command-session';
import type { MeasureContext } from './measure-tool';
import type { SnappedPlace } from './nodes';
import { EntityGeometry } from './primitives';
import { SelectionSet } from './selection';

// The points a drawing tool snapped to a vertex, which linked mode shares a node at (PRD §5.42).

const X = 150_000;
const Y = 170_000;

function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const line = new Line();
  line.startPoint = new XYZ(X, Y, 0);
  line.endPoint = new XYZ(X + 4, Y, 0);
  line.layer = layer;
  line.owner = model;
  model.entities.push(line);
  const snaps = new SnapCellSet();
  snaps.add(4, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), [['1', line]]));
  return { radius: 0.1, snaps, drawn: [4] };
}

const where = context();
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// A tool that asks two points and draws the line between them.
async function drawLine(picks: { at: Vec2; alt?: boolean }[], linkMode = true) {
  const drawn: { drafts: readonly Draft[]; links: readonly SnappedPlace[] | undefined }[] = [];
  const host: CommandHost = {
    draw: (_name, drafts, links) => drawn.push({ drafts, links }),
    modify: () => undefined,
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
  };
  const session = new CommandSession(
    'line',
    async (io) => {
      const a = await io.point({ prompt: 'first' });
      const b = isPoint(a) ? await io.point({ prompt: 'next', from: a }) : null;
      if (isPoint(a) && isPoint(b)) io.draw('line', [{ kind: 'line', from: a, to: b }]);
    },
    host,
  );
  session.linkMode = linkMode;
  for (const { at, alt } of picks) {
    await settle();
    session.pick(at, where, { alt: alt === true });
  }
  await session.ended;
  return drawn;
}

describe('the points a drawing tool snapped (§5.42)', () => {
  it('in linked mode, the points that snapped to an endpoint go with the draw', async () => {
    const drawn = await drawLine([{ at: [X + 0.02, Y] }, { at: [X + 2, Y + 3] }]);
    expect(drawn[0].links).toEqual([[X, Y]]);
  });

  it('in free mode, none do', async () => {
    const drawn = await drawLine([{ at: [X + 0.02, Y] }, { at: [X + 2, Y + 3] }], false);
    expect(drawn[0].links ?? []).toEqual([]);
  });

  it('Alt does the other mode for that one point', async () => {
    const linked = await drawLine([{ at: [X + 0.02, Y], alt: true }, { at: [X + 3.98, Y] }]);
    expect(linked[0].links).toEqual([[X + 4, Y]]);
    const free = await drawLine([{ at: [X + 0.02, Y], alt: true }, { at: [X + 3.98, Y] }], false);
    expect(free[0].links).toEqual([[X, Y]]);
  });

  it('a point picked on nothing is no link', async () => {
    const drawn = await drawLine([{ at: [X + 2, Y + 3] }, { at: [X + 3, Y + 3] }]);
    expect(drawn[0].links ?? []).toEqual([]);
  });
});
