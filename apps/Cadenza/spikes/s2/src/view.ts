// The editor's drawing: cached bar measurements, one SVG or canvas per system, optionally only the visible ones.
import { Curve, Renderer, Stave, StaveConnector, StaveTie, type RenderContext } from 'vexflow/bravura';
import {
  addBarModifiers, buildBar, contexts, formatter, measureBar, newStave,
  type BuiltNote, type Context, type Measurement,
} from './engrave';
import { breakLines, systemsFor, type LayoutOptions, type System } from './layout';
import { staffList, num, type Clef, type Note, type Song } from './model';
import { record, type Glyph } from './overlap';

export interface NoteBox {
  id: string;
  head: number;
  rest: boolean;
  bar: number;
  staff: number;
  voice: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface BarGeometry {
  bar: number;
  x: number;
  width: number;
  noteStartX: number;
  noteEndX: number;
  /** Clef changes inside the bar, per staff. */
  clefs: { clef: Clef; x: number }[][];
  /** x of every moment something starts, as a share of a whole note. */
  anchors: { pos: number; x: number }[];
}
export interface SystemGeometry {
  staffTops: number[];
  bars: BarGeometry[];
  notes: NoteBox[];
}

interface Drawn { element: HTMLDivElement; signature: string; geometry: SystemGeometry; glyphs: Glyph[] }

export interface ViewOptions extends LayoutOptions {
  backend: 'svg' | 'canvas';
  visibleOnly: boolean;
  /** Collect glyph boxes for the overlap check. */
  recordGlyphs?: boolean;
  /** Supplies the drawing context itself. The Node check uses it to draw on a Skia canvas. */
  createContext?: (element: HTMLDivElement, width: number, height: number) => RenderContext;
}

export interface UpdateStats { measured: number; drawn: number; systems: number; layoutMs: number; drawMs: number }

export class ScoreView {
  systems: System[] = [];
  private measurements: { key: string; value: Measurement }[] = [];
  private context: Context[] = [];
  private starts: number[] = [];
  private drawn: (Drawn | undefined)[] = [];
  private readonly surface: HTMLDivElement;
  readonly options: ViewOptions;

  constructor(
    private readonly scroller: HTMLElement,
    private readonly song: Song,
    options: Partial<ViewOptions> = {},
  ) {
    this.options = { width: 1200, left: 30, fill: 0.85, keepAbove: 0.6, backend: 'svg', visibleOnly: false, ...options };
    this.surface = scroller.ownerDocument.createElement('div');
    this.surface.style.position = 'relative';
    scroller.replaceChildren(this.surface);
  }

  /** Re-lays out what changed and draws the systems that changed. `full` forgets every cache first. */
  update(full = false): UpdateStats {
    if (full) {
      this.measurements = [];
      this.starts = [];
      this.drawn.forEach((d) => d?.element.remove());
      this.drawn = [];
    }
    const stats: UpdateStats = { measured: 0, drawn: 0, systems: 0, layoutMs: 0, drawMs: 0 };
    const started = performance.now();
    this.context = contexts(this.song);
    const staves = staffList(this.song);
    const measurements = this.context.map((c, i) => {
      const key = `${staves.map((s) => s.staff.bars[i].rev).join()}|${c.clefs.join()}|${c.previousClefs.join()}|${c.key}|${c.previousKey}|${c.time}|${c.timeChanged}`;
      let entry = this.measurements[i];
      if (entry?.key !== key) {
        entry = this.measurements[i] = { key, value: measureBar(this.song, c, i) };
        stats.measured++;
      }
      return entry.value;
    });
    this.starts = breakLines(measurements, this.options, this.starts);
    this.systems = systemsFor(measurements, this.starts, this.options);
    stats.systems = this.systems.length;
    while (this.drawn.length > this.systems.length) this.drawn.pop()?.element.remove();
    const last = this.systems[this.systems.length - 1];
    this.surface.style.height = `${last.y + last.height}px`;
    this.surface.style.width = `${this.options.width}px`;
    const laidOut = performance.now();
    stats.drawn = this.refresh();
    stats.layoutMs = laidOut - started;
    stats.drawMs = performance.now() - laidOut;
    return stats;
  }

  /** Draws or moves systems. Call it on scroll when only visible systems are drawn. */
  refresh(): number {
    let count = 0;
    const margin = 200;
    const top = this.scroller.scrollTop - margin;
    const bottom = this.scroller.scrollTop + (this.scroller.clientHeight || 800) + margin;
    this.systems.forEach((system, s) => {
      const signature = this.signature(system);
      const current = this.drawn[s];
      const visible = !this.options.visibleOnly || (system.y + system.height > top && system.y < bottom);
      if (current?.signature === signature) {
        current.element.style.top = `${system.y}px`;
        return;
      }
      current?.element.remove();
      this.drawn[s] = undefined;
      if (!visible) return;
      this.drawn[s] = this.draw(system, signature);
      count++;
    });
    return count;
  }

  private signature(system: System): string {
    let key = `${system.first}-${system.end}|${system.staffTops.join()}|${system.widths.map((w) => w.toFixed(1)).join()}`;
    for (let i = system.first; i < system.end; i++) key += `|${this.measurements[i].key}`;
    return `${key}|${this.crossing(system.first)}|${this.crossing(system.end)}`;
  }

  /**
   * What a half tie at a line break takes from the other side: only the number of tied heads. So an edit next
   * to a break redraws one system, not two.
   */
  private crossing(bar: number): string {
    if (bar <= 0 || bar >= this.song.measures.length) return '';
    return staffList(this.song).map(({ staff }) => staff.bars[bar - 1].voices.map((voice, v) => {
      const last = voice[voice.length - 1];
      const next = staff.bars[bar].voices[v]?.[0];
      return last?.tie && next ? Math.min(last.pitches.length, next.pitches.length) : 0;
    }).join('')).join();
  }

  private draw(system: System, signature: string): Drawn {
    const document = this.scroller.ownerDocument;
    const element = document.createElement('div');
    element.style.cssText = `position:absolute;left:0;top:${system.y}px;width:${this.options.width}px;height:${system.height}px`;
    this.surface.appendChild(element);
    const context = this.options.createContext?.(element, this.options.width, system.height)
      ?? this.newContext(element, system.height);
    const glyphs: Glyph[] = [];
    if (this.options.recordGlyphs) record(context, glyphs);
    const geometry = this.engrave(system, context);
    return { element, signature, geometry, glyphs };
  }

  private newContext(element: HTMLDivElement, height: number): RenderContext {
    let renderer: Renderer;
    if (this.options.backend === 'canvas') {
      const canvas = element.ownerDocument.createElement('canvas');
      element.appendChild(canvas);
      renderer = new Renderer(canvas, Renderer.Backends.CANVAS);
    } else {
      renderer = new Renderer(element, Renderer.Backends.SVG);
    }
    renderer.resize(this.options.width, height);
    return renderer.getContext();
  }

  private engrave(system: System, context: RenderContext): SystemGeometry {
    const song = this.song;
    const list = staffList(song);
    const geometry: SystemGeometry = { staffTops: system.staffTops, bars: [], notes: [] };
    const notes: BuiltNote[] = [];
    let x = this.options.left;
    for (let i = system.first; i < system.end; i++) {
      const start = i === system.first;
      const width = system.widths[i - system.first];
      const bar = this.context[i];
      const staves = list.map((_, k) => {
        const stave = newStave(x, system.staffTops[k], width, start);
        addBarModifiers(stave, bar, k, start);
        return stave;
      });
      Stave.formatBegModifiers(staves);
      const noteStartX = Math.max(...staves.map((s) => s.getNoteStartX()));
      staves.forEach((s) => s.setNoteStartX(noteStartX));
      const built = buildBar(song, bar, i, staves);
      const room = staves[0].getNoteEndX() - noteStartX - Stave.defaultPadding;
      formatter(built).format(built.voices, Math.max(room, 10), { context });
      for (const stave of staves) stave.setContext(context).draw();
      built.perStaff.forEach((voices, k) => voices.forEach((v) => v.draw(context, staves[k])));
      for (const beam of built.beams) beam.setContext(context).drawWithStyle();
      for (const tuplet of built.tuplets) tuplet.setContext(context).drawWithStyle();
      this.connect(context, staves, start);

      const anchors = new Map<number, number>();
      for (const item of built.notes) {
        const { note, vex } = item;
        const rest = note.pitches.length === 0;
        const at = vex.getNoteHeadBeginX();
        if (!(rest && note.base === 'w')) anchors.set(num(note.pos), (at + vex.getNoteHeadEndX()) / 2);
        const heads = vex.getHeadInk(); // same order as our pitches, which are sorted low to high
        heads.forEach((box, head) =>
          geometry.notes.push({
            id: note.id, head, rest, bar: i, staff: item.staff, voice: item.voice,
            x: box.x, y: box.y, w: box.w, h: box.h,
          }));
      }
      geometry.bars.push({
        bar: i,
        x,
        width,
        noteStartX,
        noteEndX: staves[0].getNoteEndX(),
        clefs: list.map((_, k) => built.notes
          .filter((n) => n.staff === k && n.voice === 0 && n.note.clef)
          .map((n) => ({ clef: n.note.clef!, x: n.vex.getAbsoluteX() - 25 }))),
        anchors: [...anchors].map(([pos, ax]) => ({ pos, x: ax })).sort((a, b) => a.pos - b.pos),
      });
      notes.push(...built.notes);
      x += width;
    }
    this.spans(context, system, notes);
    return geometry;
  }

  private connect(context: RenderContext, staves: Stave[], start: boolean) {
    const list = staffList(this.song);
    const draw = (top: number, bottom: number, type: (typeof StaveConnector.type)[keyof typeof StaveConnector.type]) =>
      new StaveConnector(staves[top], staves[bottom]).setType(type).setContext(context).draw();
    if (start && staves.length > 1) draw(0, staves.length - 1, StaveConnector.type.SINGLE_LEFT);
    list.forEach(({ track, s }, k) => {
      if (s !== 0 || track.staves.length < 2) return;
      const bottom = k + track.staves.length - 1;
      if (start) draw(k, bottom, StaveConnector.type.BRACE);
      draw(k, bottom, StaveConnector.type.SINGLE_RIGHT);
    });
  }

  /** Ties and slurs, split in two halves where the line breaks. */
  private spans(context: RenderContext, system: System, notes: BuiltNote[]) {
    const byId = new Map(notes.map((n) => [n.note.id, n]));
    const list = staffList(this.song);
    const from = Math.max(0, system.first - 1);
    const to = Math.min(this.song.measures.length, system.end + 1);
    list.forEach(({ staff }) => {
      const voiceCount = Math.max(...staff.bars.slice(from, to).map((b) => b.voices.length));
      for (let v = 0; v < voiceCount; v++) {
        const line: Note[] = [];
        for (let i = from; i < to; i++) line.push(...(staff.bars[i].voices[v] ?? []));
        line.forEach((note, i) => {
          const next = line[i + 1];
          if (!note.tie || !next || !note.pitches.length) return;
          const a = byId.get(note.id);
          const b = byId.get(next.id);
          if (!a && !b) return;
          const indexes = note.pitches.map((_, p) => p).filter((p) => p < next.pitches.length);
          if (!indexes.length) return;
          new StaveTie({ firstNote: a?.vex, lastNote: b?.vex, firstIndexes: indexes, lastIndexes: indexes })
            .setContext(context).draw();
        });
      }
    });
    for (const slur of this.song.slurs) {
      const a = byId.get(slur.from);
      const b = byId.get(slur.to);
      if (!a && !b) continue; // a slur that only passes through a system is not handled by the spike
      new Curve(a?.vex, b?.vex, {}).setContext(context).draw();
    }
  }

  geometry(s: number): SystemGeometry | undefined {
    return this.drawn[s]?.geometry;
  }

  glyphs(): Glyph[] {
    return this.drawn.flatMap((d, s) => d?.glyphs.map((g) => ({ ...g, y: g.y + this.systems[s].y })) ?? []);
  }

  systemOfBar(bar: number): number {
    return this.systems.findIndex((s) => bar >= s.first && bar < s.end);
  }

  elementOfSystem(s: number): HTMLElement | undefined {
    return this.drawn[s]?.element;
  }
}
