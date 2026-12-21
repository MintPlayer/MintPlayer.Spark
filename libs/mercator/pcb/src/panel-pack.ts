// Where the boards of a panel lie (docs/mercator_multi_board_PRD.md D34, §8.6). Boards are boxes here: a board of another shape is moved by hand when it can nest.
//
// - For a saw, and for tabs, the boxes are laid so that straight cuts from side to side part them one after another (a guillotine cutting): that is also how somebody saws.
// - A V-cut runs across the whole panel, so it goes through every board that lies in its way. Boards of one height stand in rows, those of one width below each other,
//   and boards that share no side lie at a corner of each other.

/** How the boards of a panel come apart: sawn along a printed line, broken along V-cuts, or broken off tabs with small holes. */
export type PanelParting = 'lines' | 'vcuts' | 'tabs';

/** A board on the panel: the lower left corner of its box there, and its quarter turns counter-clockwise. */
export interface PanelPlace {
  readonly board: number;
  readonly x: number;
  readonly y: number;
  readonly turns: number;
}

/** What a board covers on the panel. */
export interface PlaceBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export const placeBox = ({ width, height }: { readonly width: number; readonly height: number }, { x, y, turns }: PanelPlace): PlaceBox =>
  turns % 2 === 0 ? { x, y, w: width, h: height } : { x, y, w: height, h: width };

/** A board to lay, as often as it is wanted. Its size as it is drawn. */
export interface PanelKind {
  readonly board: number;
  readonly width: number;
  readonly height: number;
  readonly count: number;
}

export interface PanelAsk {
  /** The panel's size in mm; 0 = as small as the boards allow. */
  readonly width: number;
  readonly height: number;
  readonly parting: PanelParting;
  /** The room between two boards, and between a board and the strip. V-cuts need none. */
  readonly gap: number;
  /** A strip along the four edges; 0 = none. */
  readonly rail: number;
}

export interface PanelLayout {
  readonly width: number;
  readonly height: number;
  readonly places: readonly PanelPlace[];
  /** The boards that found no room, each as often as it is missing. */
  readonly left: readonly number[];
}

interface Box {
  readonly board: number;
  readonly w: number;
  readonly h: number;
}
interface Laid extends Box {
  readonly x: number;
  readonly y: number;
  readonly turned: boolean;
}
/** Two lengths this close are the same one, in mm. */
const SAME = 0.01;
/** So many widths are tried for a panel that may have any size. */
const WIDTHS = 40;
/** V-cuts: with more kinds of boards than this none is turned, and so many layouts are tried of all of them. */
const MOST_TURNED = 6;
const LAYOUTS = 40_000;

/** The room between boards: V-cuts need none. */
export const panelGap = ({ parting, gap }: Pick<PanelAsk, 'parting' | 'gap'>): number => (parting === 'vcuts' ? 0 : gap);

/** How far the boards stay from the panel's edge: they may be at it, unless there is a strip. */
export const panelMargin = (ask: Pick<PanelAsk, 'parting' | 'gap' | 'rail'>): number => (ask.rail > 0 ? ask.rail + panelGap(ask) : 0);

/** Lays boxes one by one, each in the free room it fits best, and divides what is left of that room in two. */
function guillotine(boxes: readonly Box[], width: number, height: number, across: boolean): { laid: Laid[]; left: Box[] } {
  const free: PlaceBox[] = [{ x: 0, y: 0, w: width, h: height }];
  const laid: Laid[] = [];
  const left: Box[] = [];
  for (const box of boxes) {
    let best: { at: number; w: number; h: number; turned: boolean; waste: number } | null = null;
    free.forEach((room, at) => {
      for (const turned of [false, true]) {
        const [w, h] = turned ? [box.h, box.w] : [box.w, box.h];
        if (w > room.w + SAME || h > room.h + SAME) continue;
        // The side where the least is left over; lowest first when it is the same.
        const waste = Math.min(room.w - w, room.h - h) + room.y * 1e-6 + room.x * 1e-9;
        if (best === null || waste < best.waste) best = { at, w, h, turned, waste };
      }
    });
    if (best === null) {
      left.push(box);
      continue;
    }
    const { at, w, h, turned } = best as { at: number; w: number; h: number; turned: boolean };
    const [room] = free.splice(at, 1);
    laid.push({ board: box.board, x: room.x, y: room.y, w, h, turned });
    // The room beside it and the room above it: one of the two gets the corner.
    const beside: PlaceBox = { x: room.x + w, y: room.y, w: room.w - w, h: across ? h : room.h };
    const above: PlaceBox = { x: room.x, y: room.y + h, w: across ? room.w : w, h: room.h - h };
    for (const rest of [beside, above]) if (rest.w > SAME && rest.h > SAME) free.push(rest);
  }
  return { laid, left };
}

const extent = (laid: readonly Laid[]): [width: number, height: number] => [Math.max(0, ...laid.map(({ x, w }) => x + w)), Math.max(0, ...laid.map(({ y, h }) => y + h))];
const areaOf = (boxes: readonly Box[]): number => boxes.reduce((sum, { w, h }) => sum + w * h, 0);

/** Less area is better, and of two with the same the one that is less of a strip. */
const badness = ([w, h]: readonly [number, number]): number => w * h * (1 + 0.02 * (Math.max(w, h) / Math.max(SAME, Math.min(w, h)) - 1));

const ORDERS: readonly ((a: Box, b: Box) => number)[] = [
  (a, b) => b.w * b.h - a.w * a.h,
  (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h),
  (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h),
  (a, b) => b.w + b.h - a.w - a.h,
];

/** The best of the orders and divisions, in a room of which a side may be endless. */
function laidBest(boxes: readonly Box[], width: number, height: number): { laid: Laid[]; left: Box[] } {
  const total = areaOf(boxes);
  const widths = Number.isFinite(width) ? [width] : widthsFor(boxes, height);
  let best: { laid: Laid[]; left: Box[]; score: number } | null = null;
  for (const order of ORDERS) {
    const sorted = [...boxes].sort((a, b) => order(a, b) || a.board - b.board);
    for (const wide of widths) {
      for (const across of [true, false]) {
        const made = guillotine(sorted, wide, height, across);
        // First as much as possible on it; then as small as possible.
        const score = areaOf(made.left) * total * 1e3 + badness(extent(made.laid));
        if (best === null || score < best.score - 1e-9) best = { ...made, score };
      }
    }
  }
  return best ?? { laid: [], left: [...boxes] };
}

/** The widths worth trying: sides beside each other, from the widest board to all of them in a row. */
function widthsFor(boxes: readonly Box[], height: number): number[] {
  const narrow = Math.max(0, ...boxes.map(({ w, h }) => (Math.max(w, h) <= height + SAME ? Math.min(w, h) : w <= height + SAME ? h : w)));
  let sums = new Set<number>([0]);
  for (const { w, h } of boxes) {
    const more = new Set(sums);
    for (const sum of sums) more.add(Math.round((sum + w) * 1000) / 1000).add(Math.round((sum + h) * 1000) / 1000);
    sums = more.size > 4000 ? sums : more;
  }
  const found = [...sums].filter((sum) => sum >= narrow - SAME).sort((a, b) => a - b);
  if (found.length <= WIDTHS) return found;
  return Array.from({ length: WIDTHS }, (_, at) => found[Math.round((at * (found.length - 1)) / (WIDTHS - 1))]);
}

// ---- V-cuts

interface Kind extends PanelKind {
  readonly turned: boolean;
}
interface Block {
  readonly w: number;
  readonly h: number;
  readonly laid: readonly Laid[];
}

/** Boards of one height in so many rows: every column has boards of one width, so a cut runs between two of them on every row. */
function rowsOf(kinds: readonly Kind[], rows: number): Block {
  const laid: Laid[] = [];
  let x = 0;
  for (const { board, width, height, count, turned } of kinds) {
    for (let at = 0; at < count; at++) laid.push({ board, x: x + Math.floor(at / rows) * width, y: (at % rows) * height, w: width, h: height, turned });
    x += Math.ceil(count / rows) * width;
  }
  return { w: x, h: Math.min(rows, Math.max(...kinds.map(({ count }) => count))) * kinds[0].height, laid };
}

/** The kinds that have one height, together. */
function bandsOf(kinds: readonly Kind[]): Kind[][] {
  const bands: Kind[][] = [];
  for (const kind of kinds) {
    const band = bands.find(([first]) => Math.abs(first.height - kind.height) < SAME);
    if (band === undefined) bands.push([kind]);
    else band.push(kind);
  }
  return bands;
}

const flipped = ({ w, h, laid }: Block): Block => ({ w: h, h: w, laid: laid.map((one) => ({ ...one, x: one.y, y: one.x, w: one.h, h: one.w })) });

/** Blocks that share no side, each at the corner of the one before it. */
function cornered(blocks: readonly Block[]): Laid[] {
  const laid: Laid[] = [];
  let [x, y] = [0, 0];
  for (const block of blocks) {
    for (const one of block.laid) laid.push({ ...one, x: one.x + x, y: one.y + y });
    x += block.w;
    y += block.h;
  }
  return laid;
}

/** Boards that V-cuts can part, as small as possible within the room; null when there is no such way. */
function laidForCuts(kinds: readonly PanelKind[], width: number, height: number): Laid[] | null {
  let best: { laid: Laid[]; score: number } | null = null;
  const ways = kinds.length <= MOST_TURNED ? 2 ** kinds.length : 1;
  /** The numbers of rows that give another number of columns. */
  const rowsFor = (band: readonly Kind[]): number[] => {
    const most = Math.max(...band.map(({ count }) => count));
    const columns = (rows: number): number => band.reduce((sum, { count }) => sum + Math.ceil(count / rows), 0);
    return Array.from({ length: most }, (_, at) => at + 1).filter((rows) => rows === 1 || columns(rows) < columns(rows - 1));
  };
  for (let way = 0; way < ways; way++) {
    const turned = kinds.map((kind, at): Kind => ((way >> at) & 1 ? { ...kind, width: kind.height, height: kind.width, turned: true } : { ...kind, turned: false }));
    // Rows of one height, and the same thing on its side: columns of one width.
    for (const side of [false, true]) {
      const bands = bandsOf(side ? turned.map((kind) => ({ ...kind, width: kind.height, height: kind.width })) : turned);
      const choices = bands.map((band) => rowsFor(band).map((rows) => (side ? flipped(rowsOf(band, rows)) : rowsOf(band, rows))));
      let tries = LAYOUTS / ways / 2;
      const put = (at: number, x: number, y: number, blocks: readonly Block[]): void => {
        if (x > width + SAME || y > height + SAME || tries <= 0) return;
        if (at === choices.length) {
          tries--;
          const score = badness([x, y]);
          if (best === null || score < best.score - 1e-9) best = { laid: cornered(blocks), score };
          return;
        }
        for (const block of choices[at]) put(at + 1, x + block.w, y + block.h, [...blocks, block]);
      };
      put(0, 0, 0, []);
    }
  }
  return (best as { laid: Laid[] } | null)?.laid ?? null;
}

// ---- The panel

const times = (kinds: readonly PanelKind[]): PanelKind[] => kinds.filter(({ count, width, height }) => count > 0 && width > 0 && height > 0);

/** The panel's own size: as asked, or round what lies on it. */
function sizeOf(ask: PanelAsk, reachX: number, reachY: number): [width: number, height: number] {
  const margin = panelMargin(ask);
  const round = (value: number): number => Math.round(value * 1e4) / 1e4;
  return [ask.width > 0 ? ask.width : round(reachX + margin), ask.height > 0 ? ask.height : round(reachY + margin)];
}

/** Lays the boards on a panel. What finds no room is in `left`. */
export function arrangePanel(kinds: readonly PanelKind[], ask: PanelAsk): PanelLayout {
  const wanted = times(kinds);
  const [gap, margin] = [panelGap(ask), panelMargin(ask)];
  // Every board takes the room after it along, and so does the panel: the last one needs none.
  const room = (size: number): number => (size > 0 ? size - 2 * margin + gap : Infinity);
  const boxes = wanted.flatMap(({ board, width, height, count }): Box[] => Array.from({ length: count }, () => ({ board, w: width + gap, h: height + gap })));
  const cuts = ask.parting === 'vcuts' ? laidForCuts(wanted, room(ask.width), room(ask.height)) : null;
  // Where V-cuts can't part them all the boards lie as for a saw, and the panel says through which a cut would go.
  const { laid, left } = cuts !== null ? { laid: cuts, left: [] } : laidBest(boxes, room(ask.width), room(ask.height));
  if (laid.length === 0) return { width: ask.width, height: ask.height, places: [], left: left.map(({ board }) => board) };
  const [w, h] = extent(laid);
  const [width, height] = sizeOf(ask, w - gap + margin, h - gap + margin);
  const places = laid.map(({ board, x, y, turned }): PanelPlace => ({ board, x: Math.round((x + margin) * 1e4) / 1e4, y: Math.round((y + margin) * 1e4) / 1e4, turns: turned ? 1 : 0 }));
  return { width, height, places: places.sort((a, b) => a.y - b.y || a.x - b.x), left: left.map(({ board }) => board) };
}

/**
 * A panel whose boards are wanted in another number: those that lie on it stay where they are, and one that comes is laid beside them. Where that can't be,
 * all of them are laid anew.
 */
export function refitPanel(kinds: readonly PanelKind[], places: readonly PanelPlace[], ask: PanelAsk): PanelLayout {
  const wanted = times(kinds);
  const [gap, margin] = [panelGap(ask), panelMargin(ask)];
  const open = new Map(wanted.map(({ board, count }) => [board, count]));
  const kept = places.filter(({ board }) => {
    const more = open.get(board) ?? 0;
    open.set(board, more - 1);
    return more > 0;
  });
  const missing = wanted.map((kind) => ({ ...kind, count: Math.max(0, open.get(kind.board)!) })).filter(({ count }) => count > 0);
  // A V-cut runs through whatever lies in its way, so a board more lays them all anew.
  if (kept.length === 0 || (missing.length > 0 && ask.parting === 'vcuts')) return arrangePanel(kinds, ask);
  const sizes = new Map(wanted.map((kind) => [kind.board, kind]));
  const boxOf = (place: PanelPlace): PlaceBox => placeBox(sizes.get(place.board)!, place);
  const boxes = kept.map(boxOf);
  const [right, top] = [ask.width > 0 ? ask.width - margin : Infinity, ask.height > 0 ? ask.height - margin : Infinity];
  for (const kind of missing) {
    for (let more = 0; more < kind.count; more++) {
      const xs = [margin, ...boxes.map(({ x, w }) => x + w + gap)];
      const ys = [margin, ...boxes.map(({ y, h }) => y + h + gap)];
      let best: { place: PanelPlace; score: number } | null = null;
      for (const turns of [0, 1]) {
        const [w, h] = turns === 0 ? [kind.width, kind.height] : [kind.height, kind.width];
        for (const x of xs) {
          for (const y of ys) {
            if (x + w > right + SAME || y + h > top + SAME) continue;
            if (boxes.some((box) => x < box.x + box.w + gap - SAME && box.x < x + w + gap - SAME && y < box.y + box.h + gap - SAME && box.y < y + h + gap - SAME)) continue;
            const score = badness([Math.max(x + w, ...boxes.map((box) => box.x + box.w)), Math.max(y + h, ...boxes.map((box) => box.y + box.h))]);
            if (best === null || score < best.score - 1e-9) best = { place: { board: kind.board, x, y, turns }, score };
          }
        }
      }
      if (best === null) return arrangePanel(kinds, ask);
      kept.push(best.place);
      boxes.push(boxOf(best.place));
    }
  }
  // A panel that is as small as its boards starts where they do, also after one was dragged past its edge or taken off it.
  const dx = ask.width > 0 ? 0 : margin - Math.min(...boxes.map(({ x }) => x));
  const dy = ask.height > 0 ? 0 : margin - Math.min(...boxes.map(({ y }) => y));
  const [width, height] = sizeOf(ask, dx + Math.max(...boxes.map(({ x, w }) => x + w)), dy + Math.max(...boxes.map(({ y, h }) => y + h)));
  return { width, height, places: dx === 0 && dy === 0 ? kept : kept.map((place) => ({ ...place, x: place.x + dx, y: place.y + dy })), left: [] };
}

/**
 * Where a board goes that is dragged to `box`: within reach it stands at the panel's edge, at the room from another board, or in line with one; elsewhere where it was
 * dragged, in tenths of a millimetre.
 */
export function snapPlace(box: PlaceBox, others: readonly PlaceBox[], panel: PanelAsk, within: number): [x: number, y: number] {
  const [gap, margin] = [panelGap(panel), panelMargin(panel)];
  const along = (at: number, size: number, most: number, sides: readonly (readonly [number, number])[]): number => {
    const stands = [margin, most - margin - size, ...sides.flatMap(([from, long]) => [from - gap - size, from + long + gap, from, from + long - size])];
    const nearest = stands.reduce((best, one) => (Math.abs(one - at) < Math.abs(best - at) ? one : best));
    return Math.round((Math.abs(nearest - at) <= within ? nearest : Math.round(at * 10) / 10) * 1e4) / 1e4;
  };
  return [
    along(box.x, box.w, panel.width, others.map(({ x, w }) => [x, w])),
    along(box.y, box.h, panel.height, others.map(({ y, h }) => [y, h])),
  ];
}
