import { Arc, BlockRecord, blockModelSpaceName, CadDocument, Circle, Ellipse, Layer, Line, LwPolyline, LwPolylineVertex, XY, XYZ, type Draft, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { layerFilter } from './cell-snaps';
import { cellOf, drive, near, typed } from './command-drive.testing';
import type { MeasureContext } from './measure-tool';
import { ALL_SNAPS } from './snap-index';
import type { InputSettings } from './tracking';
import { DRAFTING_COMMANDS } from './drafting-commands';

// A point on a shape, placed by its distances (docs/mercator_point_on_shape_PRD.md M3): the session holds a click on a
// plain spot, the panel's boxes move it, Enter places it; every well-known point places at once. Driven as the page drives.

const run = (id: string) => DRAFTING_COMMANDS.find((c) => c.id === id)!.run;
const pointAt = (drafts: readonly Draft[]) => (drafts[0] as Extract<Draft, { kind: 'point' }>).at;
const lineOf = (drafts: readonly Draft[]) => drafts[0] as Extract<Draft, { kind: 'line' }>;

const line = (x0: number, y0: number, x1: number, y1: number): Line => {
  const l = new Line();
  l.startPoint = new XYZ(x0, y0, 0);
  l.endPoint = new XYZ(x1, y1, 0);
  return l;
};
const arc = (x: number, y: number, r: number, start: number, end: number): Arc => {
  const a = new Arc();
  a.center = new XYZ(x, y, 0);
  a.radius = r;
  a.startAngle = start;
  a.endAngle = end;
  return a;
};
const circle = (x: number, y: number, r: number): Circle => {
  const c = new Circle();
  c.center = new XYZ(x, y, 0);
  c.radius = r;
  return c;
};
const polyline = (vertices: [number, number, number][]): LwPolyline => {
  const p = new LwPolyline();
  p.vertices = vertices.map(([x, y, bulge]) => {
    const v = new LwPolylineVertex(new XY(x, y));
    v.bulge = bulge;
    return v;
  });
  return p;
};
const ellipse = (x: number, y: number, major: number, ratio: number): Ellipse => {
  const e = new Ellipse();
  e.center = new XYZ(x, y, 0);
  e.majorAxisEndPoint = new XYZ(major, 0, 0);
  e.radiusRatio = ratio;
  e.startParameter = 0;
  e.endParameter = 2 * Math.PI;
  return e;
};

/** A cell of entities by id; `aids` gives the page's input settings. */
function world(entities: readonly (readonly [string, Entity, number?])[], aids?: Partial<InputSettings>, withoutCenter = false): MeasureContext {
  const document = new CadDocument();
  const layers = [new Layer('0'), new Layer('1')];
  for (const layer of layers) document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  for (const [, entity, layer] of entities) {
    entity.layer = layers[layer ?? 0];
    entity.owner = model;
    model.entities.push(entity);
  }
  const context = cellOf(document, entities.map(([id, entity]) => [id, entity] as const), withoutCenter ? { ...aids } : aids);
  // A circle's centre snaps from its curve (as AutoCAD's), and outranks a plain spot on it: the circle tests run without it.
  if (withoutCenter) context.input = { ...context.input!, kinds: new Set([...ALL_SNAPS].filter((k) => k !== 'center')) };
  return context;
}

const polarAt = (c: readonly [number, number], r: number, angle: number): [number, number] => [c[0] + r * Math.cos(angle), c[1] + r * Math.sin(angle)];

describe('a click on a plain spot holds the point (SC1, SC2, SC17, D1, D17)', () => {
  const ctx = () => world([['1', line(0, 0, 10, 0)]]);

  it('hovering shows the live distances from the neighbour nearer the cursor, without holding', async () => {
    const c = ctx();
    let panel = null as ReturnType<import('./command-session').CommandSession['panel']>;
    await drive(run('point'), [
      (s) => {
        s.hover([2, 0.02], c);
        panel = s.panel();
        s.escape();
      },
    ]);
    expect(panel!.held).toBe(false);
    expect(panel!.fields.map((f) => f.field)).toEqual(['near', 'far']);
    expect(panel!.fields[0].value).toBeCloseTo(2, 9);
    expect(panel!.fields[1].value).toBeCloseTo(8, 9);
    expect(panel!.first).toBe('near');
    expect(panel!.near).toEqual([0, 0]);
    expect(panel!.far).toEqual([10, 0]);
    expect(panel!.legs[0].at(-1)).toEqual([2, 0]);
  });

  it('a click holds: no answer, the panel is held, and Enter places it where it was clicked', async () => {
    const c = ctx();
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.hover([2, 0.02], c);
        s.pick([2, 0.02], c);
        expect(s.request).not.toBeNull();
        expect(s.panel()!.held).toBe(true);
        expect(s.enter()).toBe(true);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), [2, 0]);
  });

  it('a typed distance from the near end moves the point, Enter places it (SC1)', async () => {
    const c = ctx();
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.pick([8, 0.02], c);
        // The click was nearer the end at 10, so the first box counts from there.
        expect(s.typePanel('near', '3,5')).toBe(true);
        const panel = s.panel()!;
        near([panel.point[0], panel.point[1]], [6.5, 0]);
        expect(panel.fields.find((f) => f.field === 'far')!.value).toBeCloseTo(6.5, 9);
        expect(panel.fields.find((f) => f.field === 'near')!.typed).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), [6.5, 0]);
  });

  it('the far box counts from the other end; a point past either end continues along the line (SC2)', async () => {
    const c = ctx();
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.pick([2, 0.02], c);
        expect(s.typePanel('far', '4')).toBe(true);
        expect(s.panel()!.point[0]).toBeCloseTo(6, 9);
        expect(s.typePanel('near', '-3')).toBe(true);
        near([...s.panel()!.point], [-3, 0]);
        expect(s.typePanel('near', '14')).toBe(true);
        near([...s.panel()!.point], [14, 0]);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), [14, 0]);
  });

  it('an invalid text gives no point: false, and the point stays', async () => {
    const c = ctx();
    await drive(run('point'), [
      (s) => {
        s.pick([2, 0.02], c);
        expect(s.typePanel('near', 'abc')).toBe(false);
        expect(s.typePanel('perpendicular', '3')).toBe(false);
        expect(s.typePanel('length', '3')).toBe(false);
        near([...s.panel()!.point], [2, 0]);
        s.escape();
      },
    ]);
  });

  it('hover no longer moves the held point, and the preview follows it', async () => {
    const c = ctx();
    const { drawn } = await drive(run('line'), [
      typed('0,5'),
      (s) => {
        s.pick([8, 0.02], c);
        s.hover([3, 0.02], c);
        near([...s.panel()!.point], [8, 0]);
        const preview = s.preview()[0] as Extract<Draft, { kind: 'line' }>;
        near([...preview.from, ...preview.to], [0, 5, 8, 0]);
        expect(s.enter()).toBe(true);
      },
      (s) => s.enter(),
    ]);
    near([...lineOf(drawn[0]).to], [8, 0]);
  });

  it('Escape lets the point go once, the prompt stays; a second Escape ends the command', async () => {
    const c = ctx();
    const { session } = await drive(run('point'), [
      (s) => {
        s.pick([2, 0.02], c);
        expect(s.releaseHeld()).toBe(true);
        expect(s.panel()).toBeNull();
        expect(s.request).not.toBeNull();
        expect(s.releaseHeld()).toBe(false);
        s.escape();
      },
    ]);
    expect(session.done).toBe(true);
  });

  it('a click elsewhere holds again on a plain spot (SC17)', async () => {
    const c = ctx();
    await drive(run('point'), [
      (s) => {
        s.pick([2, 0.02], c);
        s.pick([7, 0.02], c);
        expect(s.panel()!.held).toBe(true);
        near([...s.panel()!.point], [7, 0]);
        s.escape();
      },
    ]);
  });

  it('a click on a well-known point places there, the held point let go (D17)', async () => {
    const c = ctx();
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.pick([2, 0.02], c);
        s.pick([10.01, 0.01], c);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), [10, 0]);
  });
});

describe('a well-known point places at once (SC22, D5)', () => {
  const answered = async (c: MeasureContext, at: [number, number], aids?: Partial<InputSettings>) => {
    const { drawn } = await drive(run('point'), [(s) => s.pick(at, c), (s) => s.escape()]);
    expect(aids).toBeUndefined();
    return drawn;
  };

  it('an end, a midpoint, an intersection, a circle\'s centre', async () => {
    const c = world([
      ['1', line(0, 0, 10, 0)],
      ['2', line(3, -5, 3, 5)],
      ['c', circle(20, 0, 4)],
    ]);
    near(pointAt((await answered(c, [0.02, 0.01]))[0]), [0, 0]);
    near(pointAt((await answered(c, [5.02, 0.01]))[0]), [5, 0]);
    near(pointAt((await answered(c, [3.02, 0.02]))[0]), [3, 0]);
    near(pointAt((await answered(c, [20.03, 0.02]))[0]), [20, 0]);
  });

  it('no snap places where the cursor is', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    near(pointAt((await answered(c, [5, 3]))[0]), [5, 3]);
  });

  it('a drag released on a shape places at once (D14)', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    const { drawn } = await drive(run('point'), [(s) => s.pick([4, 0.02], c, { drag: true }), (s) => s.escape()]);
    near(pointAt(drawn[0]), [4, 0]);
  });

  it('a distance prompt places at once: a radius picked on a line', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    const { drawn } = await drive(run('circle'), [typed('0,5'), (s) => s.pick([4, 0.02], c)]);
    expect(drawn).toHaveLength(1);
  });
});

describe('the switch (SC23, D6)', () => {
  it('with "Confirm a point on a shape" off, a click on a shape places at once and the panel still shows', async () => {
    const c = world([['1', line(0, 0, 10, 0)]], { confirm: false });
    let panel: unknown = null;
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.hover([4, 0.02], c);
        panel = s.panel();
        s.pick([4, 0.02], c);
      },
      (s) => s.escape(),
    ]);
    expect(panel).not.toBeNull();
    near(pointAt(drawn[0]), [4, 0]);
  });
});

describe('the new line\'s length L (SC8, D10)', () => {
  it('LINE\'s second point on a line: L is a box, the point is where the circle round the last point meets it', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    const { drawn } = await drive(run('line'), [
      typed('3,4'),
      (s) => {
        s.pick([8, 0.02], c);
        const panel = s.panel()!;
        expect(panel.fields.map((f) => f.field)).toEqual(['near', 'far', 'length']);
        expect(panel.first).toBe('near');
        expect(panel.fields[2].value).toBeCloseTo(Math.hypot(5, 4), 9);
        // 5 from (3, 4): the line y = 0 at x = 0 or x = 6; the nearer to the held point, (6, 0).
        expect(s.typePanel('length', '5')).toBe(true);
        near([...s.panel()!.point], [6, 0]);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.enter(),
    ]);
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [3, 4, 6, 0]);
  });

  it('a length that never reaches the line gives no point', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    await drive(run('line'), [
      typed('3,4'),
      (s) => {
        s.pick([8, 0.02], c);
        expect(s.typePanel('length', '2')).toBe(false);
        s.escape();
      },
    ]);
  });
});

describe('PERP and PAR: two clicks (SC3, SC4, SC5, SC6, D9, D10)', () => {
  // '1': the reference P along x. '2': a vertical line X crossing it at (3, 0); '3' a line apart, parallel to P.
  const c = () =>
    world([
      ['1', line(0, 0, 10, 0)],
      ['2', line(3, -5, 3, 5)],
    ]);

  it('a click on P itself holds the start on P: D is disabled, the first distance is first (SC3)', async () => {
    const ctx = c();
    await drive(run('perpendicular'), [
      (s) => s.pick([6, 0.02], ctx),
      (s) => {
        s.pick([7, 0.02], ctx);
        const panel = s.panel()!;
        const d = panel.fields.find((f) => f.field === 'perpendicular')!;
        expect(d.enabled).toBe(false);
        expect(d.value).toBeCloseTo(0, 9);
        expect(panel.first).toBe('near');
        expect(s.typePanel('perpendicular', '2')).toBe(false);
        s.escape();
      },
    ]);
  });

  it('a click on another line X holds the start there: D first, or a distance along X (SC4)', async () => {
    const ctx = c();
    const { drawn } = await drive(run('perpendicular'), [
      (s) => s.pick([6, 0.02], ctx),
      (s) => {
        s.pick([3.02, 2], ctx);
        const panel = s.panel()!;
        expect(panel.fields.map((f) => f.field)).toEqual(['perpendicular', 'near', 'far']);
        expect(panel.first).toBe('perpendicular');
        expect(panel.fields[0].value).toBeCloseTo(2, 9);
        expect(s.typePanel('near', '1')).toBe(true);
        near([...panel.point], [3, 2]);
        near([...s.panel()!.point], [3, 4]);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.type('5', () => null),
    ]);
    // Perpendicular to P (along x) is vertical: the end 5 from (3, 4) towards the cursor-less default.
    near([...lineOf(drawn[0]).from], [3, 4]);
  });

  it('a lone number typed at the start is still the perpendicular distance (D40)', async () => {
    const ctx = c();
    const { drawn } = await drive(run('perpendicular'), [
      (s) => s.pick([6, 0.02], ctx),
      (s) => {
        s.hover([3.02, 2], ctx);
        expect(s.type('4', () => null)).toBe(true);
      },
      (s) => s.type('1', () => null),
    ]);
    near([...lineOf(drawn[0]).from], [3, 4]);
  });

  it('a click on an existing point places the start at once (SC5)', async () => {
    const ctx = c();
    const { drawn } = await drive(run('parallel'), [
      (s) => s.pick([6, 0.02], ctx),
      (s) => s.pick([3.01, 5.01], ctx),
      (s) => s.type('2', () => null),
    ]);
    near([...lineOf(drawn[0]).from], [3, 5]);
  });

  it('PAR is the same, held parallel (SC6)', async () => {
    const ctx = c();
    const { drawn } = await drive(run('parallel'), [
      (s) => s.pick([6, 0.02], ctx),
      (s) => {
        s.pick([3.02, 2], ctx);
        expect(s.typePanel('perpendicular', '3')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.type('2', () => null),
    ]);
    near([...lineOf(drawn[0]).from], [3, 3]);
    expect(lineOf(drawn[0]).to[1]).toBeCloseTo(3, 9);
  });
});

describe('arcs and bulges, along the curve (SC10, D8)', () => {
  it('an ARC: the distance counts from the end nearer the click', async () => {
    const c = world([['a', arc(0, 0, 2, 0, Math.PI / 2)]], {}, true);
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.pick(polarAt([0, 0], 2.01, 0.3), c);
        const panel = s.panel()!;
        expect(panel.fields[0].value + panel.fields[1].value).toBeCloseTo(Math.PI, 9);
        expect(s.typePanel('near', '1')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), polarAt([0, 0], 2, 0.5));
  });

  it('a polyline\'s bulge is an arc between its two vertices, whichever way it was stored', async () => {
    // From (0, 0) to (2, 0) with bulge 1: a semicircle of radius 1 round (1, 0).
    const c = world([['p', polyline([[0, 0, 1], [2, 0, 0]])]], {}, true);
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.pick(polarAt([1, 0], 1.01, Math.PI + 0.5), c);
        const panel = s.panel()!;
        expect(panel.fields[0].value + panel.fields[1].value).toBeCloseTo(Math.PI, 9);
        expect(s.typePanel('near', String(Math.PI / 2))).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.escape(),
    ]);
    const at = pointAt(drawn[0]);
    expect(Math.hypot(at[0] - 1, at[1])).toBeCloseTo(1, 9);
  });

  it('past an end the arc continues round its circle', async () => {
    const c = world([['a', arc(0, 0, 2, 0, Math.PI / 2)]], {}, true);
    await drive(run('point'), [
      (s) => {
        s.pick(polarAt([0, 0], 2.01, 0.3), c);
        expect(s.typePanel('near', '-1')).toBe(true);
        near([...s.panel()!.point], polarAt([0, 0], 2, -0.5));
        expect(s.typePanel('near', '100')).toBe(false);
        s.escape();
      },
    ]);
  });
});

describe('a polyline\'s straight segment (SC12, D7)', () => {
  it('measures between the clicked segment\'s two vertices', async () => {
    const c = world([['p', polyline([[0, 0, 0], [4, 0, 0], [4, 4, 0]])]]);
    await drive(run('point'), [
      (s) => {
        s.pick([4.02, 3], c);
        const panel = s.panel()!;
        expect(panel.near).toEqual([4, 4]);
        expect(panel.far).toEqual([4, 0]);
        expect(panel.fields[0].value).toBeCloseTo(1, 9);
        s.escape();
      },
    ]);
  });
});

describe('the centre snaps near the centre alone while the switch is on (D22)', () => {
  it('with Center ticked, a plain spot on a circle crossed twice holds the point for its distances', async () => {
    const c = world([
      ['c', circle(0, 0, 2)],
      ['1', line(-3, 0, 3, 0)],
    ]);
    await drive(run('point'), [
      (s) => {
        s.pick(polarAt([0, 0], 2.01, 1), c);
        expect(s.panel()?.held).toBe(true);
        s.escape();
      },
    ]);
  });

  it('an arc\'s centre still snaps near the centre, on either side of the arc', async () => {
    const c = world([['a', arc(0, 0, 2, 0, Math.PI / 2)]]);
    const { drawn } = await drive(run('point'), [(s) => s.pick([-0.03, -0.02], c), (s) => s.escape()]);
    near(pointAt(drawn[0]), [0, 0]);
  });

  it('with the switch off, the centre is offered from the curve, as AutoCAD does', async () => {
    const c = world([['c', circle(0, 0, 2)]], { confirm: false });
    const { drawn } = await drive(run('point'), [(s) => s.pick(polarAt([0, 0], 2.01, 1), c), (s) => s.escape()]);
    near(pointAt(drawn[0]), [0, 0]);
  });

  it('a typed CEN finds the centre from the curve for its one point', async () => {
    const c = world([
      ['c', circle(0, 0, 2)],
      ['1', line(-3, 0, 3, 0)],
    ]);
    const { drawn } = await drive(run('point'), [
      (s) => {
        expect(s.type('CEN', () => null)).toBe(true);
        s.pick(polarAt([0, 0], 2.01, 1), c);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), [0, 0]);
  });
});

describe('a circle or an ellipse, between its nearest crossings (SC11, D7)', () => {
  it('crossed by nothing: there is nothing to measure from, a click places at once', async () => {
    const c = world([['c', circle(0, 0, 2)]], {}, true);
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.hover(polarAt([0, 0], 2.01, 1), c);
        expect(s.panel()).toBeNull();
        s.pick(polarAt([0, 0], 2.01, 1), c);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), polarAt([0, 0], 2, 1));
  });

  it('crossed once: both boxes count from that crossing, one each way round', async () => {
    // A line from the circle's own point (2, 0) outwards touches it only there.
    const c = world([
      ['c', circle(0, 0, 2)],
      ['1', line(2, 0, 6, 0)],
    ], {}, true);
    await drive(run('point'), [
      (s) => {
        s.pick(polarAt([0, 0], 2.01, 1), c);
        const panel = s.panel()!;
        near([...panel.far], [...panel.near]);
        near([...panel.near], [2, 0]);
        expect(panel.fields[0].value).toBeCloseTo(2, 9);
        expect(panel.fields[0].value + panel.fields[1].value).toBeCloseTo(4 * Math.PI, 9);
        s.escape();
      },
    ]);
  });

  it('crossed twice: the stretch between the crossings either side of the click', async () => {
    const c = world([
      ['c', circle(0, 0, 2)],
      ['1', line(-5, 0, 5, 0)],
    ], {}, true);
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.pick(polarAt([0, 0], 2.01, 1), c);
        const panel = s.panel()!;
        // The upper half: from (2, 0) to (-2, 0), 2 pi long; the click is 1 radian from the first.
        expect(panel.fields[0].value + panel.fields[1].value).toBeCloseTo(2 * Math.PI, 9);
        expect(panel.fields[0].value).toBeCloseTo(2, 9);
        expect(s.typePanel('near', '3')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), polarAt([0, 0], 2, 1.5));
  });

  it('a layer that cannot be snapped gives no crossing', async () => {
    // The line that crosses is on layer 1, which is Hidden: it cannot be snapped, so it is no neighbour.
    const c = world([
      ['c', circle(0, 0, 2)],
      ['1', line(-5, 0, 5, 0), 1],
    ], {}, true);
    c.snapHidden = layerFilter(
      [
        { name: '0', rgb: [255, 255, 255], mode: 'edit' },
        { name: '1', rgb: [255, 255, 255], mode: 'hidden' },
      ],
      'snap',
    );
    await drive(run('point'), [
      (s) => {
        s.hover(polarAt([0, 0], 2.01, 1), c);
        expect(s.panel()).toBeNull();
        s.escape();
      },
    ]);
  });

  it('an ellipse between its crossings, the distances along the curve', async () => {
    const c = world([
      ['e', ellipse(0, 0, 3, 1 / 3)],
      ['1', line(0, -5, 0, 5)],
    ], {}, true);
    await drive(run('point'), [
      (s) => {
        // The right half, between (0, -1) and (0, 1): half the perimeter, 6.68.
        s.pick([3 * Math.cos(0.65), Math.sin(0.65)], c);
        const panel = s.panel()!;
        const total = panel.fields[0].value + panel.fields[1].value;
        expect(total).toBeGreaterThan(6.6);
        expect(total).toBeLessThan(6.75);
        expect(s.typePanel('near', '1')).toBe(true);
        const point = s.panel()!.point;
        expect((point[0] / 3) ** 2 + point[1] ** 2).toBeCloseTo(1, 2);
        s.escape();
      },
    ]);
  });

  it('a closed ellipse offers no intersection where its chain of chords closes', async () => {
    // The chain starts and ends at (3, 0); its first and last chords meet there, which is no crossing.
    const c = world([
      ['e', ellipse(0, 0, 3, 1 / 3)],
      ['1', line(0, -5, 0, 5)],
    ]);
    await drive(run('point'), [
      (s) => {
        s.pick([3.01, 0.005], c);
        expect(s.panel()?.held).toBe(true);
        s.escape();
      },
    ]);
  });
});

describe('POINT splits the shape at the point (SC19, D15)', () => {
  it('Ctrl+Enter places the point and breaks the shape there, as BREAK does', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    const { drawn, modified } = await drive(run('point'), [
      (s) => {
        s.pick([2, 0.02], c);
        expect(s.panel()!.splits).toBe(true);
        expect(s.typePanel('near', '4')).toBe(true);
        expect(s.placeHeld({ split: true })).toBe(true);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), [4, 0]);
    expect(modified).toHaveLength(1);
    expect(modified[0].name).toBe('break');
    expect(modified[0].entities[0].handle).toBe('1');
    expect(modified[0].change).toMatchObject({ kind: 'kernel', op: { op: 'break', first: [4, 0], second: [4, 0] } });
  });

  it('Enter alone leaves the shape whole', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    const { modified } = await drive(run('point'), [
      (s) => {
        s.pick([2, 0.02], c);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => s.escape(),
    ]);
    expect(modified).toEqual([]);
  });

  it('another prompt does not split', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    const { modified } = await drive(run('line'), [
      (s) => {
        s.pick([2, 0.02], c);
        expect(s.panel()!.splits).toBe(false);
        expect(s.placeHeld({ split: true })).toBe(true);
      },
      (s) => s.escape(),
    ]);
    expect(modified).toEqual([]);
  });
});

describe('/n: the next point at an nth of the hovered shape (SC20, D16)', () => {
  it('takes only the division points, placed at once', async () => {
    const c = world([['1', line(0, 0, 12, 0)]]);
    const { drawn } = await drive(run('point'), [
      (s) => {
        expect(s.type('/3', () => null)).toBe(true);
        s.hover([4.03, 0.04], c);
        expect(s.cursor!.snap!.kind).toBe('division');
        near([...s.cursor!.point], [4, 0]);
        s.pick([4.03, 0.04], c);
      },
      (s) => s.escape(),
    ]);
    near(pointAt(drawn[0]), [4, 0]);
  });

  it('away from a division point there is no snap, and it serves one point only', async () => {
    const c = world([['1', line(0, 0, 12, 0)]]);
    await drive(run('point'), [
      (s) => {
        s.type('/2', () => null);
        s.hover([3, 0.02], c);
        expect(s.cursor!.snap).toBeNull();
        s.hover([6.02, 0.02], c);
        expect(s.cursor!.snap!.kind).toBe('division');
        s.pick([6.02, 0.02], c);
      },
      (s) => {
        s.hover([6.02, 0.02], c);
        expect(s.cursor!.snap!.kind).not.toBe('division');
        s.escape();
      },
    ]);
  });

  it('divides an arc along the curve', async () => {
    const c = world([['a', arc(0, 0, 2, 0, Math.PI)]], {}, true);
    await drive(run('point'), [
      (s) => {
        s.type('/2', () => null);
        s.hover(polarAt([0, 0], 2.02, Math.PI / 2), c);
        near([...s.cursor!.point], [0, 2]);
        s.escape();
      },
    ]);
  });

  it('refuses a number outside 2 to 19', async () => {
    const c = world([['1', line(0, 0, 12, 0)]]);
    await drive(run('point'), [
      (s) => {
        expect(s.type('/1', () => null)).toBe(false);
        expect(s.type('/20', () => null)).toBe(false);
        s.hover([6.02, 0.02], c);
        s.escape();
      },
    ]);
  });
});

describe('the snap carries its curve (S2)', () => {
  it('one query gives the snap and the segment, the arc or the circle it lies on', () => {
    const c = world([
      ['1', polyline([[0, 0, 0], [4, 0, 0], [4, 4, 0]])],
      ['a', arc(10, 0, 2, 0, Math.PI)],
    ]);
    const at = (p: [number, number], kinds?: string[]) => c.snaps.snap(p, 0.1, kinds === undefined ? {} : { kinds: new Set(kinds as never) }, c.drawn);
    // Near a polyline's vertex: the segment it picks is one of the two meeting there.
    const vertex = at([4.02, 0.02])!;
    expect(vertex.kind).toBe('endpoint');
    expect(vertex.on!.primitive.k).toBe('segment');
    // On a bulge-less segment's plain spot, and on an arc.
    expect(at([2, 0.03], ['nearest'])!.on).toMatchObject({ id: '1', primitive: { k: 'segment', a: [0, 0], b: [4, 0] } });
    expect(at(polarAt([10, 0], 2.02, 0.7), ['nearest'])!.on!.primitive.k).toBe('arc');
    // A crossing carries the first of its curves.
    const crossing = world([['1', line(0, 0, 10, 0)], ['2', line(5, -5, 5, 5)]]);
    expect(crossing.snaps.snap([5.02, 0.02], 0.1, {}, crossing.drawn)!.on).toBeDefined();
  });
});

describe('the on-shape position without NEAREST running (D21)', () => {
  // The app's default OSNAP set leaves `nearest` out; the running kinds here are the endpoint alone.
  const endpointsOnly = (aids: Partial<InputSettings>): MeasureContext => {
    const c = world([['1', line(0, 0, 10, 0)]], aids);
    c.input = { ...c.input!, kinds: new Set(['endpoint' as const]) };
    return c;
  };

  it('with the switch on, a click on a plain spot holds although nearest is not a running snap', async () => {
    const c = endpointsOnly({});
    await drive(run('point'), [
      (s) => {
        s.hover([4, 0.02], c);
        expect(s.cursor!.snap!.kind).toBe('nearest');
        s.pick([4, 0.02], c);
        expect(s.panel()!.held).toBe(true);
        s.escape();
      },
    ]);
  });

  it('every exact snap still wins over it', async () => {
    const c = endpointsOnly({});
    const { drawn } = await drive(run('point'), [(s) => s.pick([0.02, 0.02], c), (s) => s.escape()]);
    near(pointAt(drawn[0]), [0, 0]);
  });

  it('with the switch off, nearest comes only from the running kinds: a click places where it is', async () => {
    const c = endpointsOnly({ confirm: false });
    let snap: unknown = 'x';
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.hover([4, 0.02], c);
        snap = s.cursor!.snap;
        s.pick([4, 0.02], c);
      },
      (s) => s.escape(),
    ]);
    expect(snap).toBeNull();
    near(pointAt(drawn[0]), [4, 0.02]);
  });
});

describe('the panel while hovering', () => {
  it('shows live values on any snap on a shape, and none off a shape or at a node', async () => {
    const c = world([['1', line(0, 0, 10, 0)]]);
    const seen: (boolean | null)[] = [];
    await drive(run('point'), [
      (s) => {
        s.hover([0.02, 0.01], c);
        seen.push(s.panel()?.held ?? null);
        s.hover([5, 4], c);
        seen.push(s.panel()?.held ?? null);
        s.hover([5, 0.02], c);
        seen.push(s.panel()?.held ?? null);
        s.escape();
      },
    ]);
    expect(seen).toEqual([false, null, false]);
  });
});
