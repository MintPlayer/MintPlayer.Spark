import type { Song } from '@mintplayer/music-model';
import { heightOf, STAFF_HEIGHT, SPACE, type Box, type Engraver, type SystemGeometry, WORD_FAMILY, WORD_LINE, WORD_SIZE } from './geometry';
import { boxesOfEvent, boxOfBar, boxOfSystem, hitTest, selectRectangle, type Hit, type HitOptions, type Selected } from './hit';
import { ScoreLayout } from './layout';
import { LIGHT, overlayShapes, type Colors, type OverlayState, type Shape } from './overlay';
import { vexFlowEngraver } from './vexflow/engraver';

// The score on the page: one element per line of music, drawn only where it can be seen, with a layer of its own on top.

export type Backend = 'svg' | 'canvas';

export interface ViewOptions {
  readonly backend: Backend;
  /** CSS pixels per drawing unit: 1 gives a staff 40 pixels high. */
  readonly zoom: number;
  /** A fixed number of bars per line for phones (PRD D15); null fills the width. */
  readonly barsPerLine: number | null;
  readonly colors: Colors;
  readonly engraver: Engraver;
  /** For canvas; the screen's own by default. */
  readonly pixelRatio: number | null;
}

const FAMILIES = { music: 'Bravura', label: 'system-ui, sans-serif', word: WORD_FAMILY, fret: 'Arial, sans-serif' } as const;

interface Line {
  readonly element: HTMLDivElement;
  readonly overlay: SVGSVGElement;
  signature: string;
}

const SVG = 'http://www.w3.org/2000/svg';
/** Lines this far outside the view are kept drawn, so that scrolling doesn't show gaps. */
const MARGIN = 300;
/** How far beside a thing a finger may be, in CSS pixels, and a mouse. */
export const TOUCH_TOLERANCE = 14;
export const MOUSE_TOLERANCE = 3;

export class ScoreView {
  private options: ViewOptions;
  private readonly surface: HTMLDivElement;
  private readonly layout: ScoreLayout;
  private readonly lines = new Map<number, Line>();
  private song: Song | null = null;
  private state: OverlayState = {};
  private readonly resize: ResizeObserver | null = null;
  private pending: number | null = null;
  private seenWidth = 0;
  private readonly onScroll = () => this.refresh();

  /** `host` is the element that scrolls; its width is the page's. Load the music font first. */
  constructor(
    private readonly host: HTMLElement,
    options: Partial<ViewOptions> = {},
  ) {
    this.options = { backend: 'canvas', zoom: 1, barsPerLine: null, colors: LIGHT, engraver: vexFlowEngraver, pixelRatio: null, ...options };
    this.surface = host.ownerDocument.createElement('div');
    this.surface.style.position = 'relative';
    // A canvas is a whole number of device pixels, so up to one wider than its line: that is no reason to scroll.
    this.surface.style.overflow = 'hidden';
    host.replaceChildren(this.surface);
    this.layout = new ScoreLayout(this.options.engraver, (system) => this.draw(system));
    host.addEventListener('scroll', this.onScroll, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(() => {
        // In the next frame: a new layout can bring the scroll bar or take it away, which is again a resize.
        this.pending ??= requestAnimationFrame(() => {
          this.pending = null;
          if (this.host.clientWidth !== this.seenWidth && this.song !== null) this.update(this.song);
        });
      });
      this.resize.observe(host);
    }
  }

  get score() {
    return this.layout.score;
  }

  /** How many bars the last update measured anew, and lines it has on the page. */
  get statistics(): { readonly measured: number; readonly systems: number; readonly drawn: number } {
    return { measured: this.layout.measured, systems: this.layout.systems.length, drawn: this.lines.size };
  }

  update(song: Song): void {
    this.song = song;
    this.seenWidth = this.host.clientWidth;
    const width = (this.seenWidth || 1000) / this.options.zoom;
    this.layout.update(song, { width, barsPerLine: this.options.barsPerLine });
    const widest = Math.max(0, ...this.layout.systems.map((s) => s.width));
    this.surface.style.width = `${widest * this.options.zoom}px`;
    this.surface.style.height = `${this.layout.height * this.options.zoom}px`;
    this.refresh();
  }

  /** Another zoom, colours, backend or bars per line. */
  configure(options: Partial<ViewOptions>): void {
    this.options = { ...this.options, ...options };
    this.clear();
    if (this.song !== null) this.update(this.song);
  }

  /** Measures everything again: call it when a font has arrived late. */
  invalidate(): void {
    this.layout.forget();
    this.configure({});
  }

  /** Selection, sounding notes, ghost note, playhead and the others. No layout. */
  overlay(state: OverlayState): void {
    this.state = state;
    this.paintOverlay();
  }

  /** Draws what has come into view. The view does this itself when the host scrolls. */
  refresh(): void {
    const { zoom } = this.options;
    const top = (this.host.scrollTop - MARGIN) / zoom;
    const bottom = (this.host.scrollTop + (this.host.clientHeight || 800) + MARGIN) / zoom;
    this.layout.systems.forEach((system, index) => {
      const visible = system.y + system.height > top && system.y < bottom;
      const line = this.lines.get(index);
      if (line !== undefined && (!visible || line.signature !== this.layout.signatures[index])) this.remove(index);
      if (!visible) return;
      const current = this.lines.get(index);
      if (current === undefined) this.draw(index);
      else current.element.style.top = `${system.y * zoom}px`;
    });
    for (const index of [...this.lines.keys()]) if (index >= this.layout.systems.length) this.remove(index);
    this.paintOverlay();
  }

  private remove(index: number): void {
    this.lines.get(index)?.element.remove();
    this.lines.delete(index);
  }

  private clear(): void {
    for (const index of [...this.lines.keys()]) this.remove(index);
  }

  private draw(index: number): SystemGeometry {
    this.remove(index);
    const { zoom, colors, backend, engraver } = this.options;
    const system = this.layout.systems[index];
    const document = this.host.ownerDocument;
    const element = document.createElement('div');
    element.style.cssText = `position:absolute;left:0;top:${system.y * zoom}px;width:${system.width * zoom}px;height:${system.height * zoom}px`;
    const drawing = document.createElement('div');
    element.appendChild(drawing);
    this.surface.appendChild(element);

    let geometry: SystemGeometry;
    if (backend === 'canvas') {
      const ratio = this.options.pixelRatio ?? document.defaultView?.devicePixelRatio ?? 1;
      const canvas = document.createElement('canvas');
      // Whole device pixels, shown at exactly that size, or the lines are smeared.
      canvas.width = Math.ceil(system.width * zoom * ratio);
      canvas.height = Math.ceil(system.height * zoom * ratio);
      canvas.style.width = `${canvas.width / ratio}px`;
      canvas.style.height = `${canvas.height / ratio}px`;
      drawing.appendChild(canvas);
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('This browser gives no canvas to draw on');
      context.scale(zoom * ratio, zoom * ratio);
      geometry = engraver.engrave(this.layout.score, system, context, colors);
    } else {
      geometry = engraver.engrave(this.layout.score, system, { element: drawing, width: system.width, height: system.height, zoom }, colors);
    }

    const overlay = document.createElementNS(SVG, 'svg');
    overlay.setAttribute('viewBox', `0 0 ${system.width} ${system.height}`);
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = `position:absolute;left:0;top:0;width:${system.width * zoom}px;height:${system.height * zoom}px;pointer-events:none;overflow:visible`;
    element.appendChild(overlay);
    this.lines.set(index, { element, overlay, signature: this.layout.signatures[index] });
    this.layout.record(index, geometry);
    return geometry;
  }

  private paintOverlay(): void {
    const shapes = overlayShapes(this.layout, this.state, this.options.colors, new Set(this.lines.keys()));
    for (const [index, line] of this.lines) {
      line.overlay.replaceChildren(...(shapes.get(index) ?? []).map((shape) => this.element(shape)));
    }
  }

  private element(shape: Shape): SVGElement {
    const element = this.host.ownerDocument.createElementNS(SVG, shape.kind);
    element.setAttribute('x', `${shape.x}`);
    element.setAttribute('y', `${shape.y}`);
    element.setAttribute('fill', shape.fill);
    if (shape.kind === 'rect') {
      element.setAttribute('width', `${shape.w}`);
      element.setAttribute('height', `${shape.h}`);
      if (shape.opacity !== undefined) element.setAttribute('fill-opacity', `${shape.opacity}`);
    } else {
      // VexFlow's 30 point, which is a staff of 40.
      element.setAttribute('font-family', FAMILIES[shape.font]);
      element.setAttribute('font-size', shape.font === 'music' ? `${STAFF_HEIGHT}px` : shape.font === 'word' ? `${WORD_SIZE}px` : shape.font === 'fret' ? '12px' : `${SPACE}px`);
      if (shape.font === 'fret') element.setAttribute('font-weight', 'bold');
      element.textContent = shape.text;
    }
    return element;
  }

  /** From a pointer event's clientX and clientY to drawing units. */
  point(clientX: number, clientY: number): { readonly x: number; readonly y: number } {
    const box = this.surface.getBoundingClientRect();
    return { x: (clientX - box.left) / this.options.zoom, y: (clientY - box.top) / this.options.zoom };
  }

  hit(clientX: number, clientY: number, options: Omit<HitOptions, 'tolerance'> & { readonly touch?: boolean }): Hit | null {
    const { x, y } = this.point(clientX, clientY);
    const tolerance = (options.touch ? TOUCH_TOLERANCE : MOUSE_TOLERANCE) / this.options.zoom;
    return hitTest(this.layout, x, y, { ...options, tolerance });
  }

  /** The notes in a rectangle between two pointer positions. */
  select(from: { readonly clientX: number; readonly clientY: number }, to: { readonly clientX: number; readonly clientY: number }): readonly Selected[] {
    const a = this.point(from.clientX, from.clientY);
    const b = this.point(to.clientX, to.clientY);
    return selectRectangle(this.layout, { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y });
  }

  /** Boxes in CSS pixels within the host's content, for scrolling and popups. */
  boxOfEvent(event: string): Box | null {
    const boxes = boxesOfEvent(this.layout, event);
    if (boxes.length === 0) return null;
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return this.scaled({ x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y });
  }

  boxOfBar(bar: number): Box | null {
    const box = boxOfBar(this.layout.systems, bar);
    return box === null ? null : this.scaled(box);
  }

  /** One staff in a bar, with the words under it and some room for what stands above. */
  boxOfStaff(bar: number, track: string, staff: number): Box | null {
    const box = boxOfBar(this.layout.systems, bar);
    const row = this.score.staves.findIndex((s) => s.track === track && s.staff === staff);
    // With the tab below it.
    const last = this.score.staves.findLastIndex((s) => s.track === track && s.staff === staff);
    const system = this.layout.systems.find((s) => bar >= s.first && bar < s.end);
    if (box === null || system === undefined || row < 0) return null;
    const top = Math.max(0, system.staffTops[row] - STAFF_HEIGHT);
    const bottom = Math.min(system.height, Math.max(system.wordTops[last] + 2 * WORD_LINE, system.staffTops[last] + heightOf(this.score.staves[last]) + STAFF_HEIGHT));
    return this.scaled({ ...box, y: box.y + top, h: bottom - top });
  }

  boxOfSystem(system: number): Box | null {
    const box = boxOfSystem(this.layout.systems, system);
    return box === null ? null : this.scaled(box);
  }

  private scaled({ x, y, w, h }: Box): Box {
    const { zoom } = this.options;
    return { x: x * zoom, y: y * zoom, w: w * zoom, h: h * zoom };
  }

  destroy(): void {
    this.host.removeEventListener('scroll', this.onScroll);
    this.resize?.disconnect();
    if (this.pending !== null) cancelAnimationFrame(this.pending);
    this.surface.remove();
    this.lines.clear();
  }
}
