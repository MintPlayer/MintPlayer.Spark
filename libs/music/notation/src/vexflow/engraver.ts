// The only drawing code that knows VexFlow, together with bar.ts and fonts.ts.
import { toNumber } from '@mintplayer/music-model';
import { Barline, CanvasContext, Renderer, Stave, StaveConnector, StaveModifierPosition, type StaveNote, StaveTie, type RenderContext } from 'vexflow/core';
import type { Anchor, BarGeometry, Engraver, Ink, Item, ItemKind, Measurement, SvgTarget, SystemGeometry, SystemLayout } from '../geometry';
import { heightOf, SPACE, STAFF_HEIGHT, STRING_SPACE, TAB_FONT, yOfString } from '../geometry';
import { reachAbove, roomOf } from '../room';
import type { Score, ScoreSlur, StaffInfo } from '../score';
import { isSlurEnd } from '../score';
import { drawSlur, routeSlur, type SlurNote } from '../slur';
import { addBarlines, addSigns, buildBar, formatterFor, separateVoices, TAB_SIGN, type BuiltGlyph } from './bar';
import { useMusicFont } from './fonts';
import { drawTabs, fretText } from './tab-drawing';
import { drawWords } from './words-drawing';

/** VexFlow's smallest width puts notes against each other; this is the air around them. */
const AIR = 1.15;
/** Words have their distance from each other already. */
const AIR_WITH_WORDS = 1.02;
const TWO_VOICES = 1.4;
const PER_MOMENT = 2.4 * SPACE;

/** A stave whose top line is at y, with no room of its own above or below. */
function newStave(x: number, y: number, width: number, lineStart: boolean, { tab }: StaffInfo): Stave {
  const strings = tab === null ? {} : { numLines: tab.tuning.length, spacingBetweenLinesPx: STRING_SPACE };
  const stave = new Stave(x, y, width, { spaceAboveStaffLn: 0, spaceBelowStaffLn: 0, leftBar: lineStart, ...strings });
  // The lines of a tab have gaps for its frets: tab-drawing.ts draws them.
  if (tab !== null) stave.setConfigForLines(tab.tuning.map(() => ({ visible: false })));
  return stave;
}

/** Every staff of a column starts its notes at the same place. */
function alignStarts(staves: Stave[], infos: readonly StaffInfo[], lineStart: boolean): number {
  Stave.formatBegModifiers(staves);
  let start = Math.max(...staves.map((s) => s.getNoteStartX()));
  if (lineStart && infos.some((i) => i.tab !== null)) {
    // The word TAB is ours, so VexFlow leaves no room for it before the meter.
    const signs = staves.flatMap((s) => s.getModifiers(StaveModifierPosition.BEGIN));
    const free = staves[0].getX() + TAB_SIGN;
    const meters = signs.filter((s) => s.getCategory() === 'TimeSignature');
    const shift = Math.max(0, free - Math.min(Infinity, ...meters.map((m) => m.getX())));
    if (shift > 0) {
      for (const sign of signs) if (meters.includes(sign) || (sign instanceof Barline && sign.getType() === Barline.type.REPEAT_BEGIN)) sign.setX(sign.getX() + shift);
      start += shift;
    }
    start = Math.max(start, free);
  }
  for (const stave of staves) stave.setNoteStartX(start);
  return start;
}

function measure(score: Score, index: number): Measurement {
  useMusicFont();
  const bar = score.bars[index];
  // A song without tracks has bars with nothing in them.
  if (score.staves.length === 0) return { width: 4 * PER_MOMENT, startExtra: 0, above: [], below: [], words: [] };
  const column = (lineStart: boolean) =>
    score.staves.map((info, k) => {
      const stave = newStave(0, 0, 600, lineStart, info);
      addSigns(stave, bar, k, info, lineStart);
      addBarlines(stave, bar, k === 0);
      return stave;
    });
  const middle = column(false);
  const middleWidth = alignStarts(middle, score.staves, false);
  const startWidth = alignStarts(column(true), score.staves, true);
  const built = buildBar(bar, score.staves, middle);
  let notes = built.voices.length === 0 ? 0 : formatterFor(built, score.staves).preCalculateMinTotalWidth(built.voices);
  if (bar.staves.some((s) => s.voices.length > 1)) notes *= TWO_VOICES;
  const hasWords = built.glyphs.some((g) => g.glyph.syllables.length > 0);
  const moments = new Set(built.glyphs.map((g) => g.glyph.at.join('/'))).size;
  const slurred = new Set(score.slurs.filter((s) => s.fromBar <= index && s.toBar >= index).map((s) => s.staff));
  return {
    width: Math.ceil(Math.max(notes * (hasWords ? AIR_WITH_WORDS : AIR), moments * PER_MOMENT) + middleWidth + Stave.defaultPadding),
    startExtra: Math.ceil(startWidth - middleWidth),
    ...roomOf(score.staves, bar, slurred),
  };
}

function renderContext(target: CanvasRenderingContext2D | SvgTarget): { readonly context: RenderContext; readonly raw: CanvasRenderingContext2D } {
  if ('element' in target) {
    const renderer = new Renderer(target.element, Renderer.Backends.SVG);
    renderer.resize(target.width * target.zoom, target.height * target.zoom);
    const context = renderer.getContext();
    context.scale(target.zoom, target.zoom);
    // The SVG context has the canvas's path and text calls, which is all that our own drawing uses.
    return { context, raw: context as unknown as CanvasRenderingContext2D };
  }
  return { context: new CanvasContext(target), raw: target };
}

/** A drawn chord, kept for ties, slurs and hit boxes. */
interface Placed extends BuiltGlyph {
  readonly bar: number;
}

function slurNote(placed: Placed): SlurNote {
  const heads = placed.note.getHeadInk();
  const headTop = Math.min(...heads.map((h) => h.y));
  const headBottom = Math.max(...heads.map((h) => h.y + h.h));
  const stemmed = placed.glyph.value > 1;
  const extents = stemmed ? placed.note.getStemExtents() : null;
  return {
    x: (placed.note.getNoteHeadBeginX() + placed.note.getNoteHeadEndX()) / 2,
    headTop,
    headBottom,
    top: extents === null ? headTop : Math.min(headTop, extents.topY, extents.baseY),
    bottom: extents === null ? headBottom : Math.max(headBottom, extents.topY, extents.baseY),
    stem: stemmed ? placed.note.getStemDirection() : 0,
  };
}

function ties(context: RenderContext, placed: readonly Placed[]): void {
  const lanes = new Map<string, Placed[]>();
  for (const item of placed) {
    const key = `${item.staff}:${item.voice}`;
    const lane = lanes.get(key);
    if (lane === undefined) lanes.set(key, [item]);
    else lane.push(item);
  }
  const indexes = (item: Placed) => item.glyph.heads.map((_, i) => i);
  const tie = (first: Placed | null, last: Placed | null) => {
    const some = (first ?? last) as Placed;
    new StaveTie({ firstNote: first?.note, lastNote: last?.note, firstIndexes: indexes(some), lastIndexes: indexes(some) })
      .setContext(context)
      .draw();
  };
  for (const lane of lanes.values()) {
    lane.forEach((item, i) => {
      const next = lane[i + 1];
      // Half a tie where the line begins or ends inside a note.
      if (item.glyph.tieFrom && lane[i - 1]?.glyph.event !== item.glyph.event) tie(null, item);
      if (item.glyph.tieTo) tie(item, next?.glyph.event === item.glyph.event ? next : null);
    });
  }
}

function slurs(
  raw: CanvasRenderingContext2D,
  score: Score,
  system: SystemLayout,
  placed: readonly Placed[],
  bars: readonly BarGeometry[],
): void {
  const here = score.slurs.filter((s: ScoreSlur) => s.fromBar < system.end && s.toBar >= system.first);
  for (const slur of here) {
    const fromIndex = placed.findIndex((p) => isSlurEnd(p.glyph, p.bar, { event: slur.from, bar: slur.fromBar, at: slur.fromAt }));
    // The slur ends on the first piece of its last note.
    const toIndex = placed.findIndex((p) => isSlurEnd(p.glyph, p.bar, { event: slur.to, bar: slur.toBar, at: slur.toAt }));
    const from = fromIndex < 0 ? null : placed[fromIndex];
    const to = toIndex < 0 ? null : placed[toIndex];
    const between = placed.filter(
      (p, i) =>
        p.staff === slur.staff &&
        p.voice === slur.voice &&
        p.glyph.heads.length > 0 &&
        (from === null || i > fromIndex) &&
        (to === null || i < toIndex),
    );
    drawSlur(
      raw,
      routeSlur({
        from: from === null ? null : slurNote(from),
        to: to === null ? null : slurNote(to),
        between: between.map(slurNote),
        left: bars[0].noteStartX - SPACE,
        right: bars[bars.length - 1].noteEndX,
        staffTop: system.staffTops[slur.staff],
        side: slur.side,
      }),
    );
  }
}

function connect(context: RenderContext, score: Score, staves: readonly Stave[], lineStart: boolean): void {
  const draw = (top: number, bottom: number, type: (typeof StaveConnector.type)[keyof typeof StaveConnector.type]) =>
    new StaveConnector(staves[top], staves[bottom]).setType(type).setContext(context).draw();
  if (lineStart && staves.length > 1) draw(0, staves.length - 1, StaveConnector.type['SINGLE_LEFT']);
  score.staves.forEach((info, k) => {
    if (info.place !== 0 || info.staves < 2) return;
    const bottom = k + info.staves - 1;
    if (lineStart) draw(k, bottom, StaveConnector.type[score.staves[bottom].tab === null ? 'BRACE' : 'BRACKET']);
    draw(k, bottom, StaveConnector.type['SINGLE_RIGHT']);
  });
}

const SIGNS: Readonly<Record<string, ItemKind>> = { Clef: 'clef', KeySignature: 'key', TimeSignature: 'meter' };

function signItems(stave: Stave, bar: number, staff: number, top: number, height: number): Item[] {
  const item = (kind: ItemKind, x: number, w: number): Item => ({
    kind, bar, staff, voice: 0, event: null, head: 0, time: 0, glyph: 0, x, w, y: top - SPACE / 2, h: height + SPACE,
  });
  const signs = stave.getModifiers().flatMap((modifier) => {
    const kind = SIGNS[modifier.getCategory()];
    return kind === undefined ? [] : [item(kind, modifier.getX(), Math.max(modifier.getWidth(), SPACE))];
  });
  return [...signs, item('barline', stave.getX() + stave.getWidth() - 3, 6)];
}

/** On a tab: a box around each fret. */
function fretItems(raw: CanvasRenderingContext2D, placed: Placed, top: number, isAlone: boolean): Item[] {
  const { glyph, note, staff, voice, index, bar } = placed;
  if (glyph.heads.length === 0) return isAlone ? noteItems(placed) : [];
  if (glyph.tieFrom && !isAlone) return [];
  const x = (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;
  raw.save();
  raw.font = TAB_FONT;
  const items = glyph.heads.map((head): Item => {
    const w = raw.measureText(fretText(head, glyph.tieFrom)).width;
    const y = yOfString(top, head.fretted?.string ?? 0) - STRING_SPACE / 2;
    return { bar, staff, voice, event: glyph.event, time: toNumber(glyph.at), glyph: index, kind: 'head', head: head.index, x: x - w / 2, y, w, h: STRING_SPACE };
  });
  raw.restore();
  return items;
}

function noteItems(placed: Placed): Item[] {
  const { glyph, note, staff, voice, index, bar } = placed;
  const base = { bar, staff, voice, event: glyph.event, time: toNumber(glyph.at), glyph: index };
  const heads = note.getHeadInk();
  if (glyph.heads.length === 0) {
    const [box] = heads.length > 0 ? heads : [note.getBoundingBox()];
    return [{ ...base, kind: 'rest', head: 0, x: box.x, y: box.y, w: box.w, h: box.h }];
  }
  // The same order as our heads, which are from low to high.
  return heads.map((box, i) => ({ ...base, kind: 'head', head: glyph.heads[i].index, x: box.x, y: box.y, w: box.w, h: box.h }));
}

function anchorsOf(placed: readonly Placed[]): Anchor[] {
  const at = new Map<number, number>();
  for (const { glyph, note } of placed) {
    // A rest that fills the bar stands in its middle, not at its start.
    if (glyph.wholeBar) continue;
    const x = (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;
    const time = toNumber(glyph.at);
    at.set(time, Math.min(at.get(time) ?? Infinity, x));
  }
  return [...at].map(([time, x]) => ({ time, x })).sort((a, b) => a.time - b.time);
}

function marks(raw: CanvasRenderingContext2D, score: Score, system: SystemLayout, bars: readonly BarGeometry[]): void {
  const top = system.staffTops[0];
  raw.save();
  for (const geometry of bars) {
    const bar = score.bars[geometry.bar];
    if (geometry.bar === system.first && system.first > 0) {
      raw.font = 'italic 11px Georgia, serif';
      raw.fillText(`${bar.index + 1}`, geometry.x, top - 0.8 * SPACE);
    }
    for (const tempo of bar.tempos) {
      const anchor = geometry.anchors.find((a) => a.time >= toNumber(tempo.at));
      const x = toNumber(tempo.at) === 0 ? geometry.x + SPACE : (anchor?.x ?? geometry.noteStartX);
      const y = top - reachAbove(score.staves, bar) - (bar.volta === null ? 2.2 : 5.2) * SPACE;
      // The quarter note of a metronome mark.
      raw.font = '20px Bravura';
      raw.fillText('\uECA5', x, y);
      raw.font = 'bold 12px Georgia, serif';
      raw.fillText(`= ${tempo.bpm}`, x + 1.2 * SPACE, y);
    }
    if (bar.repeatEnd !== null && bar.repeatEnd > 2) {
      raw.font = 'italic 11px Georgia, serif';
      raw.fillText(`×${bar.repeatEnd}`, geometry.x + geometry.width - 2.4 * SPACE, top - reachAbove(score.staves, bar) - 0.8 * SPACE);
    }
  }
  raw.restore();
}

function engrave(score: Score, system: SystemLayout, target: CanvasRenderingContext2D | SvgTarget, ink: Ink): SystemGeometry {
  useMusicFont();
  const { context, raw } = renderContext(target);
  context.setFillStyle(ink.ink);
  context.setStrokeStyle(ink.ink);
  // With a default colour, VexFlow leaves its own greys and blacks out.
  context.setDefaultStyle({ fillStyle: ink.ink, strokeStyle: ink.ink });

  const bars: BarGeometry[] = [];
  const items: Item[] = [];
  const placed: Placed[] = [];
  const tabBeams: StaveNote[][] = [];
  let x = system.x;
  if (score.staves.length === 0) return { bars, items, words: [] };
  for (let index = system.first; index < system.end; index++) {
    const bar = score.bars[index];
    const lineStart = index === system.first;
    const width = system.widths[index - system.first];
    const staves = score.staves.map((info, k) => {
      const stave = newStave(x, system.staffTops[k], width, lineStart, info);
      stave.setDefaultLedgerLineStyle({ strokeStyle: ink.ink, lineWidth: 1.4 });
      addSigns(stave, bar, k, info, lineStart);
      addBarlines(stave, bar, k === 0, reachAbove(score.staves, bar));
      return stave;
    });
    const noteStartX = alignStarts(staves, score.staves, lineStart);
    const built = buildBar(bar, score.staves, staves);
    const noteEndX = staves.length === 0 ? x + width : staves[0].getNoteEndX();
    if (built.voices.length > 0) {
      const room = noteEndX - noteStartX - Stave.defaultPadding;
      formatterFor(built, score.staves).format(built.voices, Math.max(room, SPACE), { context });
      separateVoices(built, score.staves);
    }
    // A stave strokes its lines with whatever the context has.
    context.setStrokeStyle(ink.staffLine);
    for (const stave of staves) stave.setContext(context).draw();
    context.setStrokeStyle(ink.ink);
    built.perStaff.forEach((voices, k) => {
      if (score.staves[k].tab === null) voices.forEach((voice) => voice.draw(context, staves[k]));
    });
    for (const { note, glyph, staff } of built.glyphs) if (score.staves[staff].isAlone && glyph.heads.length === 0) note.setContext(context).drawWithStyle();
    for (const beam of built.beams) beam.setContext(context).drawWithStyle();
    for (const tuplet of built.tuplets) tuplet.setContext(context).drawWithStyle();
    connect(context, score, staves, lineStart);

    const own = built.glyphs.map((g) => ({ ...g, bar: index }));
    placed.push(...own);
    tabBeams.push(...built.tabBeams);
    staves.forEach((stave, k) => items.push(...signItems(stave, index, k, system.staffTops[k], heightOf(score.staves[k]))));
    items.push(...own.flatMap((g) => (score.staves[g.staff].tab === null ? noteItems(g) : fretItems(raw, g, system.staffTops[g.staff], score.staves[g.staff].isAlone))));
    bars.push({ bar: index, x, width, noteStartX, noteEndX, anchors: anchorsOf(own) });
    x += width;
  }
  drawTabs(raw, score, system, placed, tabBeams, bars, ink);
  ties(context, placed.filter((p) => score.staves[p.staff].tab === null));
  slurs(raw, score, system, placed, bars);
  marks(raw, score, system, bars);
  return { bars, items, words: drawWords(raw, score, system, placed, bars) };
}

export const vexFlowEngraver: Engraver = { measure, engrave };
