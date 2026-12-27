import { Annotation } from 'vexflow/core';
import type { BarGeometry, SystemLayout, WordBox } from '../geometry';
import { SPACE, WORD_FAMILY, WORD_LINE, WORD_SIZE } from '../geometry';
import type { Glyph, Score } from '../score';
import type { BuiltGlyph } from './bar';

// The words under a staff: the room they take between the notes, and drawing them with their hyphens and lines (docs/mintbeats_PRD.md D72).

/** Between two words, and more between two syllables, where a hyphen goes. */
const BETWEEN_WORDS = 0.5 * SPACE;
const BETWEEN_SYLLABLES = 1.2 * SPACE;
/** One hyphen for so much room. */
const PER_HYPHEN = 9 * SPACE;
/** From the bottom of a line of words up to where its letters stand. */
const DESCENT = 0.5 * SPACE;

/** Keeps room beside a note, for a syllable or a sign. VexFlow places it as a text of its own, but draws nothing. */
export class Room extends Annotation {
  constructor(text: string, extra: number, isHeld: boolean) {
    super(text);
    this.setFont(WORD_FAMILY, `${WORD_SIZE}px`);
    this.setWidth(this.getWidth() + extra);
    if (isHeld) this.setJustification(Annotation.HorizontalJustify.LEFT);
  }

  override draw(): void {
    this.setRendered();
  }
}

/** The room for the words of a note, to be attached to it: that of the widest syllable in the middle, and of the widest one that begins at the note. */
export function roomsFor(glyph: Glyph): readonly Annotation[] {
  return [false, true].flatMap((isHeld) => {
    const rooms = glyph.syllables.filter((s) => s.extend === isHeld).map((s) => new Room(s.text, s.hyphen ? BETWEEN_SYLLABLES : BETWEEN_WORDS, isHeld));
    return rooms.length === 0 ? [] : [rooms.reduce((widest, room) => (room.getWidth() > widest.getWidth() ? room : widest))];
  });
}

interface Drawn extends BuiltGlyph {
  readonly bar: number;
}

interface Written {
  readonly box: WordBox;
  readonly hyphen: boolean;
  readonly extend: boolean;
  /** Where the last note ends on which it is held. */
  held: number;
}

/** Draws the words of one line of music. Returns where each syllable came to stand. */
export function drawWords(raw: CanvasRenderingContext2D, score: Score, system: SystemLayout, placed: readonly Drawn[], bars: readonly BarGeometry[]): readonly WordBox[] {
  const boxes: WordBox[] = [];
  const left = bars[0].noteStartX;
  const right = bars[bars.length - 1].noteEndX;
  raw.save();
  raw.font = `${WORD_SIZE}px ${WORD_FAMILY}`;
  raw.lineWidth = 1;
  const dash = raw.measureText('-').width;
  const stroke = (from: number, to: number, y: number): void => {
    if (to - from < 0.8 * SPACE) return;
    raw.beginPath();
    raw.moveTo(from, y);
    raw.lineTo(to, y);
    raw.stroke();
  };
  const hyphens = (from: number, to: number, y: number): void => {
    const count = Math.max(1, Math.floor((to - from) / PER_HYPHEN));
    for (let i = 0; i < count; i++) raw.fillText('-', from + ((i + 0.5) * (to - from)) / count - dash / 2, y);
  };

  score.staves.forEach((_, staff) => {
    const first = score.bars[system.first].staves[staff].words;
    const last = score.bars[system.end - 1].staves[staff].words;
    const lines = first.into.length;
    for (let line = 0; line < lines; line++) {
      const y = system.wordTops[staff] + (line + 1) * WORD_LINE - DESCENT;
      const written: Written[] = [];
      /** How far a syllable of the line before is held here. */
      let heldFromBefore = first.into[line] === 'extend' ? left : null;
      let isHeld = heldFromBefore !== null;
      for (const note of placed) {
        if (note.staff !== staff || note.voice !== first.voices[line]) continue;
        if (note.glyph.heads.length === 0) {
          isHeld = false;
          continue;
        }
        const end = note.note.getNoteHeadEndX();
        const syllable = note.glyph.syllables.find((s) => s.line === line);
        if (syllable === undefined) {
          const before = written.at(-1);
          if (isHeld && before !== undefined) before.held = end;
          else if (isHeld) heldFromBefore = end;
          continue;
        }
        isHeld = syllable.extend;
        const width = raw.measureText(syllable.text).width;
        const start = note.note.getNoteHeadBeginX();
        const x = syllable.extend ? start : (start + end) / 2 - width / 2;
        raw.fillText(syllable.text, x, y);
        const box: WordBox = {
          event: note.glyph.event as string, bar: note.bar, staff, line, verse: syllable.verse, text: syllable.text, x, y: y - 0.8 * WORD_SIZE, w: width, h: WORD_SIZE,
        };
        boxes.push(box);
        written.push({ box, hyphen: syllable.hyphen, extend: syllable.extend, held: end });
      }

      const start = written[0]?.box.x ?? right;
      if (first.into[line] === 'hyphen' && start - left > 3 * SPACE) hyphens(left, start, y);
      if (heldFromBefore !== null) stroke(left, written.length === 0 && last.out[line] === 'extend' ? right : heldFromBefore, y);
      written.forEach(({ box, hyphen, extend, held }, i) => {
        const from = box.x + box.w;
        const next = written[i + 1];
        const goesOn = next === undefined ? last.out[line] : null;
        if (hyphen && next !== undefined) hyphens(from, next.box.x, y);
        else if (hyphen && goesOn === 'hyphen' && right - from > 2 * SPACE) hyphens(from, right, y);
        else if (hyphen) raw.fillText('-', from + 1, y);
        else if (extend) stroke(from + 0.2 * SPACE, goesOn === 'extend' ? right : Math.min(held, (next?.box.x ?? Infinity) - 0.3 * SPACE), y);
      });
    }
  });
  raw.restore();
  return boxes;
}
