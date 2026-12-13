import type { Insert } from './generated/entities/insert';
import type { AttributeEntity } from './generated/entities/text';
import { labelAnchor, labelWidth, placeLabel, POINT_LABELS, pointAttribute } from './survey-points';

// Places the labels of survey points so that they cover each other and the points as little as possible
// (docs/mercator_surveying_PRD.md D7). Each point's labels stay together, under each other, on one of six places around it.
// Where they stand by themselves, beside the point, is tried first, so labels with room to spare don't move. Lines are no
// obstacle: a label over a line is readable, and in a drawing there is often no place without one.

type Box = readonly [minX: number, minY: number, maxX: number, maxY: number];

/** From one label to the next, and from the point to its labels, in text heights. */
const LINE = 1.4;
const GAP = 0.6;
/** How far the symbol of a point reaches from it, in text heights. */
const SYMBOL = 0.3;

const overlap = (a: Box, b: Box): number => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// The boxes by the squares they touch, so that a point looks only at what is near it.
class Grid {
  private readonly squares = new Map<string, Set<Box>>();

  constructor(private readonly size: number) {}

  add(box: Box): void {
    for (const key of this.keys(box)) {
      const square = this.squares.get(key);
      if (square === undefined) this.squares.set(key, new Set([box]));
      else square.add(box);
    }
  }

  remove(box: Box): void {
    for (const key of this.keys(box)) this.squares.get(key)?.delete(box);
  }

  /** The area of `box` that others cover, what two of them cover counted twice. */
  covered(box: Box, own: Box): number {
    const near = new Set<Box>();
    for (const key of this.keys(box)) for (const other of this.squares.get(key) ?? []) if (other !== own) near.add(other);
    let area = 0;
    for (const other of near) area += overlap(box, other);
    return area;
  }

  private *keys(box: Box): Generator<string> {
    for (let x = Math.floor(box[0] / this.size); x <= Math.floor(box[2] / this.size); x++) {
      for (let y = Math.floor(box[1] / this.size); y <= Math.floor(box[3] / this.size); y++) yield `${x},${y}`;
    }
  }
}

/** A place for a point's labels: the box they take, and where the first baseline starts or ends. */
interface Spot {
  readonly box: Box;
  readonly anchor: readonly [number, number];
  readonly align: 'left' | 'right';
}

interface Item {
  readonly insert: Insert;
  readonly labels: readonly AttributeEntity[];
  readonly height: number;
  readonly symbol: Box;
  readonly spots: readonly Spot[];
  /** The chosen place by its number, and -1 before there is one. */
  chosen: number;
}

/**
 * Moves the labels of these points, in place, and returns the points whose labels moved. `shown` says which labels count: a
 * label that is switched off goes under the others and takes no room. Give it copies, not a document's own entities. The
 * labels keep their size and their direction, which is taken to be the same for all of them.
 */
export function arrangeLabels(points: readonly Insert[], shown: (label: AttributeEntity) => boolean = () => true): Insert[] {
  // The labels' own frame: x along the text.
  const turn = points.map((p) => p.attributes.find(shown)?.rotation).find((r) => r !== undefined) ?? 0;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const toFrame = (x: number, y: number): [number, number] => [cos * x + sin * y, cos * y - sin * x];
  const toWorld = (x: number, y: number): [number, number] => [cos * x - sin * y, cos * y + sin * x];

  const items: Item[] = [];
  let size = 0;
  for (const insert of points) {
    const all = POINT_LABELS.map((label) => pointAttribute(insert, label)).filter((label) => label !== undefined);
    const visible = all.filter((label) => label.value !== '' && shown(label));
    if (visible.length === 0) continue;
    const labels = [...visible, ...all.filter((label) => !visible.includes(label))];
    const height = Math.max(...visible.map((label) => label.height));
    const width = Math.max(...visible.map(labelWidth));
    const [x, y] = toFrame(insert.insertPoint.x, insert.insertPoint.y);
    const reach = SYMBOL * height;
    items.push({ insert, labels, height, symbol: [x - reach, y - reach, x + reach, y + reach], spots: spotsOf(x, y, width, height, visible.length), chosen: -1 });
    size = Math.max(size, width, (1 + LINE * visible.length) * height);
  }
  if (items.length === 0) return [];

  const grid = new Grid(size);
  for (const item of items) grid.add(item.symbol);
  const choose = (item: Item): boolean => {
    const before = item.chosen;
    if (before >= 0) grid.remove(item.spots[before].box);
    let least = Infinity;
    item.spots.forEach(({ box }, i) => {
      const area = grid.covered(box, item.symbol);
      if (area < least - 1e-9) [least, item.chosen] = [area, i];
    });
    grid.add(item.spots[item.chosen].box);
    return item.chosen !== before;
  };
  // Once in the order given, then again while a point finds a better place now that all the others have one.
  for (const item of items) choose(item);
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const item of items) moved = choose(item) || moved;
    if (!moved) break;
  }

  const changed: Insert[] = [];
  for (const { insert, labels, height, spots, chosen } of items) {
    const { anchor, align } = spots[chosen];
    let moved = false;
    labels.forEach((label, i) => {
      const at = toWorld(anchor[0], anchor[1] - i * LINE * height);
      const [x, y] = labelAnchor(label);
      if (Math.hypot(at[0] - x, at[1] - y) <= 1e-6) return;
      placeLabel(label, at, align);
      moved = true;
    });
    if (moved) changed.push(insert);
  }
  return changed;
}

// The places around a point, best first: to the right and down, to the right and up, the same on the left, above, below.
function spotsOf(x: number, y: number, width: number, height: number, lines: number): Spot[] {
  const rest = (lines - 1) * LINE * height;
  const gap = GAP * height;
  const spot = (left: number, baseline: number, align: 'left' | 'right'): Spot => ({
    box: [left, baseline - rest - 0.2 * height, left + width, baseline + height],
    anchor: [align === 'left' ? left : left + width, baseline],
    align,
  });
  const beside = y + 0.25 * height;
  return [
    spot(x + gap, beside, 'left'),
    spot(x + gap, beside + rest, 'left'),
    spot(x - gap - width, beside, 'right'),
    spot(x - gap - width, beside + rest, 'right'),
    spot(x - width / 2, y + gap + rest, 'left'),
    spot(x - width / 2, y - gap - height, 'left'),
  ];
}
