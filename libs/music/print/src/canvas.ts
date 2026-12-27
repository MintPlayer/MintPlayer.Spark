import type { Canvas, Color, PdfFont } from '@mintplayer/mercator-pdf';
import { arcToBeziers } from '@mintplayer/mercator-pdf';

// A canvas that writes into a page of a PDF file, with the calls that the engraver makes and no others.

/** The music font and a face for each way that text is written. */
export interface Faces {
  readonly music: PdfFont;
  readonly regular: PdfFont;
  readonly bold: PdfFont;
  readonly italic: PdfFont;
}

type Point = readonly [number, number];
/** As in `DOMMatrix`: x' = a x + c y + e, y' = b x + d y + f. */
type Transform = readonly [number, number, number, number, number, number];

interface State {
  matrix: Transform;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  dash: readonly number[];
  font: string;
}

const NAMED: Readonly<Record<string, string>> = { black: '#000000', white: '#ffffff' };

export function colorOf(style: string): Color {
  const name = NAMED[style] ?? style;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(name);
  const hex = short === null ? name : `#${short.slice(1).map((c) => c + c).join('')}`;
  const parts = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (parts === null) throw new Error(`The colour ${style} can't be printed.`);
  const [r, g, b] = parts.slice(1).map((part) => Number.parseInt(part, 16));
  return r === g && g === b ? r : [r, g, b];
}

/** The size of a CSS font in pixels, and its style. */
export function fontOf(css: string): { readonly size: number; readonly bold: boolean; readonly italic: boolean } {
  const match = /([\d.]+)(px|pt)/.exec(css);
  if (match === null) throw new Error(`The font ${css} has no size in px or pt.`);
  const before = css.slice(0, match.index);
  return { size: Number(match[1]) * (match[2] === 'pt' ? 4 / 3 : 1), bold: /\b(bold|[6-9]00)\b/.test(before), italic: /\b(italic|oblique)\b/.test(before) };
}

/** The music glyphs lie in the private part of Unicode (SMuFL). */
const isMusic = (character: string): boolean => character >= '\ue000' && character <= '\uf8ff';

/** Text as pieces of one font each. A character that the font does not have becomes a question mark, and is counted. */
export function piecesOf(text: string, face: PdfFont, faces: Faces): { readonly pieces: readonly { readonly font: PdfFont; readonly text: string }[]; readonly missing: number } {
  const pieces: { font: PdfFont; text: string }[] = [];
  let missing = 0;
  for (let character of text) {
    const font = isMusic(character) ? faces.music : face;
    if (font.glyphForCodePoint(character.codePointAt(0) as number) === 0) {
      if (font === faces.music) throw new Error(`The music font has no glyph ${character.charCodeAt(0).toString(16)}.`);
      missing++;
      character = '?';
    }
    const last = pieces.at(-1);
    if (last?.font === font) last.text += character;
    else pieces.push({ font, text: character });
  }
  return { pieces, missing };
}

export class PageCanvas {
  /** The engraver asks how large the canvas is, and does nothing with it. */
  readonly canvas = { width: 0, height: 0 };
  /** Characters that no font had. */
  missing = 0;
  // Nothing on paper has a shadow.
  shadowColor = '';
  shadowBlur = 0;

  private state: State;
  private readonly saved: State[] = [];
  private path: { readonly to: 'move' | 'line' | 'curve' | 'close'; readonly points: readonly Point[] }[] = [];
  private at: Point = [0, 0];

  /** One unit of the drawing is `scale` points; its origin lies at (x, y) on the page, and its y goes down, as on a canvas. */
  constructor(
    private readonly page: Canvas,
    private readonly faces: Faces,
    x: number,
    y: number,
    scale: number,
  ) {
    this.state = { matrix: [scale, 0, 0, -scale, x, y], fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', dash: [], font: '10px serif' };
  }

  get fillStyle(): string { return this.state.fillStyle; }
  set fillStyle(value: string) { this.state.fillStyle = value; }
  get strokeStyle(): string { return this.state.strokeStyle; }
  set strokeStyle(value: string) { this.state.strokeStyle = value; }
  get lineWidth(): number { return this.state.lineWidth; }
  set lineWidth(value: number) { this.state.lineWidth = value; }
  get lineCap(): CanvasLineCap { return this.state.lineCap; }
  set lineCap(value: CanvasLineCap) { this.state.lineCap = value; }
  get lineJoin(): CanvasLineJoin { return this.state.lineJoin; }
  set lineJoin(value: CanvasLineJoin) { this.state.lineJoin = value; }
  get font(): string { return this.state.font; }
  set font(value: string) { this.state.font = value; }
  setLineDash(dash: readonly number[]): void { this.state.dash = [...dash]; }
  getLineDash(): number[] { return [...this.state.dash]; }

  save(): void {
    this.saved.push({ ...this.state });
  }

  restore(): void {
    this.state = this.saved.pop() ?? this.state;
  }

  getTransform(): { a: number; b: number; c: number; d: number; e: number; f: number } {
    const [a, b, c, d, e, f] = this.state.matrix;
    return { a, b, c, d, e, f };
  }

  setTransform({ a, b, c, d, e, f }: { a: number; b: number; c: number; d: number; e: number; f: number }): void {
    this.state.matrix = [a, b, c, d, e, f];
  }

  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }

  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }

  rotate(angle: number): void {
    this.transform(Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0);
  }

  private transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    const [ma, mb, mc, md] = this.state.matrix;
    const [x, y] = this.place(e, f);
    this.state.matrix = [ma * a + mc * b, mb * a + md * b, ma * c + mc * d, mb * c + md * d, x, y];
  }

  /** Where a point of the drawing lies on the page. */
  private place(x: number, y: number): Point {
    const [a, b, c, d, e, f] = this.state.matrix;
    return [a * x + c * y + e, b * x + d * y + f];
  }

  beginPath(): void {
    this.path = [];
  }

  moveTo(x: number, y: number): void {
    this.at = [x, y];
    this.path.push({ to: 'move', points: [this.place(x, y)] });
  }

  lineTo(x: number, y: number): void {
    this.at = [x, y];
    this.path.push({ to: this.path.length === 0 ? 'move' : 'line', points: [this.place(x, y)] });
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.at = [x, y];
    this.path.push({ to: 'curve', points: [this.place(x1, y1), this.place(x2, y2), this.place(x, y)] });
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    const [fromX, fromY] = this.at;
    const toward = (from: number, control: number): number => from + ((control - from) * 2) / 3;
    this.bezierCurveTo(toward(fromX, cx), toward(fromY, cy), toward(x, cx), toward(y, cy), x, y);
  }

  arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise = false): void {
    const turn = 2 * Math.PI;
    let sweep = end - start;
    if (Math.abs(sweep) >= turn) sweep = counterclockwise ? -turn : turn;
    else if (counterclockwise && sweep > 0) sweep -= turn;
    else if (!counterclockwise && sweep < 0) sweep += turn;
    const { startX, startY, curves } = arcToBeziers(x, y, radius, radius, 0, start, sweep, 0.02);
    this.lineTo(startX, startY);
    for (let i = 0; i < curves.length; i += 6) this.bezierCurveTo(curves[i], curves[i + 1], curves[i + 2], curves[i + 3], curves[i + 4], curves[i + 5]);
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.moveTo(x, y);
    this.lineTo(x + width, y);
    this.lineTo(x + width, y + height);
    this.lineTo(x, y + height);
    this.closePath();
  }

  closePath(): void {
    this.path.push({ to: 'close', points: [] });
  }

  /** A path stays after it is painted, as on a canvas, so it is written again for each time. */
  private trace(): void {
    for (const { to, points } of this.path) {
      if (to === 'move') this.page.moveTo(points[0][0], points[0][1]);
      else if (to === 'line') this.page.lineTo(points[0][0], points[0][1]);
      else if (to === 'curve') this.page.curveTo(points[0][0], points[0][1], points[1][0], points[1][1], points[2][0], points[2][1]);
      else this.page.closePath();
    }
  }

  fill(): void {
    if (this.path.length === 0) return;
    this.page.setFillColor(colorOf(this.state.fillStyle));
    this.trace();
    this.page.fill();
  }

  stroke(): void {
    if (this.path.length === 0) return;
    const [a, b] = this.state.matrix;
    const scale = Math.hypot(a, b);
    this.page.setStrokeColor(colorOf(this.state.strokeStyle));
    this.page.setLineWidth(this.state.lineWidth * scale);
    this.page.setLineCap(this.state.lineCap);
    this.page.setLineJoin(this.state.lineJoin);
    this.page.setDash(this.state.dash.map((length) => length * scale));
    this.trace();
    this.page.stroke();
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    const [path, at] = [this.path, this.at];
    this.path = [];
    this.rect(x, y, width, height);
    this.fill();
    [this.path, this.at] = [path, at];
  }

  clearRect(): void {
    // Paper is empty to begin with.
  }

  private setting(text: string) {
    const { size, bold, italic } = fontOf(this.state.font);
    const face = italic ? this.faces.italic : bold ? this.faces.bold : this.faces.regular;
    return { size, ...piecesOf(text, face, this.faces) };
  }

  fillText(text: string, x: number, y: number): void {
    const { size, pieces, missing } = this.setting(text);
    this.missing += missing;
    const [a, b, c, d] = this.state.matrix;
    this.page.setFillColor(colorOf(this.state.fillStyle));
    for (const piece of pieces) {
      const [px, py] = this.place(x, y);
      // Letters stand up where the drawing's y goes down.
      this.page.text(piece.font, size, piece.text, { matrix: [a, b, -c, -d, px, py] });
      x += piece.font.textWidth(piece.text, size);
    }
  }

  measureText(text: string): { width: number; actualBoundingBoxAscent: number; actualBoundingBoxDescent: number } {
    const { size, pieces } = this.setting(text);
    const width = pieces.reduce((sum, piece) => sum + piece.font.textWidth(piece.text, size), 0);
    return { width, actualBoundingBoxAscent: size * 0.75, actualBoundingBoxDescent: size * 0.25 };
  }
}
