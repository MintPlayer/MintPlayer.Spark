import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { isOpaque, parseEditorMText, type EditorParagraph } from '@mintplayer/mercator-text';
import { cssAt, type View } from '@mintplayer/mercator-render';
import type { Vec2 } from '@mintplayer/mercator-core';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { loadShippedFonts, type EditorFontChoice, type EditorFontGroup } from './text-editor-fonts';
import {
  alignRange,
  alignments,
  committedCodes,
  editorSignature,
  formatRange,
  locate,
  opaquePiece,
  parseCssColor,
  rangeOffsets,
  readEditor,
  replaceRange,
  selectionFormat,
  sliceModel,
  stackCodeFor,
  writeEditor,
  type Alignment,
  type EditorLabels,
  type FormatPatch,
  type RenderOptions,
  type SelectionFormat,
} from './text-editor-model';
import { copiedData, MTEXT_MIME, pastedParagraphs } from './text-editor-paste';

/** What the editor opens on: a TEXT's start or an MTEXT's box in the drawing, its turn and size, and its current text. */
export interface TextEditorTarget {
  readonly kind: 'text' | 'mtext';
  /** The text's start point (TEXT), or the box's top-left corner as the rotation sees it (MTEXT). */
  readonly at: Vec2;
  /** Radians from world X. */
  readonly rotation: number;
  /** The text's height in drawing units. */
  readonly height: number;
  /** An MTEXT's box width in drawing units; none sizes the box to what it holds. */
  readonly width?: number;
  /** TEXT's plain value, MTEXT's codes. */
  readonly value: string;
  /** The typeface of the text's style, which bold and italic are asked of when a run has none of its own; Arial when absent. */
  readonly font?: string;
}

/** The canvas as the maths sees it: its drawing buffer's size in device pixels, and the ratio to CSS pixels. */
export interface EditorCanvas {
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
}

/** A glyph's ascent as a fraction of the font size: TEXT's baseline sits at its start point. */
const ASCENT = 0.85;
/** A text's cap height as a fraction of its font size, so the shown glyphs are as tall as the drawn ones. */
const CAP_HEIGHT = 0.72;
/** The smallest the editor shows its text at, in CSS pixels: a tiny text is edited at a size one can read. */
const MIN_FONT_PX = 14;

const SYMBOLS = { degree: '°', plusMinus: '±', diameter: '⌀', squared: '²', cubed: '³' } as const;

const GROUP_KEYS: Readonly<Record<EditorFontGroup, string>> = { shipped: 'app.textFontShipped', own: 'app.textFontOwn', drawing: 'app.textFontDrawing' };

/**
 * The in-place text editor (styles PRD D39, S6; annotation PRD D3, M3): a DOM overlay over the canvas, placed and turned at the
 * text, which a TEXT command or a double-click opens. TEXT is an `<input>` (IME and a phone's keyboard work on it as on any field);
 * MTEXT is a contenteditable that keeps everything its codes hold. Bold, italic, underline, overline, strikethrough, font, height
 * and colour per run, left, centre, right or justified per paragraph, and the symbols and fractions of drawing text are on its
 * bar. What it cannot show (a stacked fraction, a column break, a line break) stays in its place as a piece that is moved over,
 * copied and deleted as one. Opening a text and confirming it unchanged gives back the codes it started from.
 * Enter commits TEXT, Ctrl+Enter MTEXT (Enter is a paragraph); Escape cancels; so does the cross.
 */
@Component({
  selector: 'app-text-editor',
  imports: [SparkIconComponent, TranslateKeyPipe],
  templateUrl: './text-editor.component.html',
  styleUrl: './text-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TextEditorComponent {
  private readonly language = inject(SparkLanguageService);

  readonly target = input<TextEditorTarget | null>(null);
  /** The view the overlay follows: the page gives the new one at every frame. */
  readonly view = input<View | null>(null);
  readonly canvas = input<EditorCanvas | null>(null);
  /** The typefaces to choose from, in groups: the shipped ones, the user's own and the drawing's. */
  readonly fonts = input<readonly EditorFontChoice[]>([]);
  /** What the text was written as: the value (TEXT) or the MTEXT codes. */
  readonly committed = output<string>();
  readonly cancelled = output<void>();

  private readonly lineField = viewChild<ElementRef<HTMLInputElement>>('line');
  private readonly field = viewChild<ElementRef<HTMLElement>>('field');
  protected readonly bar = signal(false);
  /** The height typed in the bar, in drawing units. */
  protected readonly heightText = signal('');
  /** The selection the field last held, as offsets: the bar's own fields take the focus while one is chosen. */
  private readonly selection = signal<{ start: number; end: number }>({ start: 0, end: 0 });
  /** What the selected runs have in common, for the bar. */
  protected readonly current = signal<SelectionFormat | null>(null);
  protected readonly alignNow = signal<Alignment>('left');
  protected readonly canStack = signal(false);
  /** True when some text is selected: a format is put on a selection. */
  protected readonly selected = computed(() => {
    const { start, end } = this.selection();
    return start !== end && (this.current()?.runs ?? 0) > 0;
  });
  /** The font list as groups, the groups that have fonts only. */
  protected readonly fontGroups = computed(() =>
    (['shipped', 'own', 'drawing'] as const)
      .map((group) => ({ group, key: GROUP_KEYS[group], items: this.fonts().filter((font) => font.group === group) }))
      .filter((entry) => entry.items.length > 0),
  );
  private opened = '';
  private done = false;

  /** Where and how the overlay stands: CSS pixels from the canvas's top left, the turn on screen, the font size and the box's width. */
  protected readonly placement = computed(() => {
    const target = this.target();
    const view = this.view();
    const canvas = this.canvas();
    if (target === null || view === null || canvas === null) return null;
    const at = this.css(view, canvas, target.at);
    // On a drawing seen from behind the writing that reads runs the other way in it: a text of the board's bottom side is drawn mirrored (Q-D24).
    const ahead = view.mirror === true ? -target.height : target.height;
    const along = this.css(view, canvas, [target.at[0] + Math.cos(target.rotation) * ahead, target.at[1] + Math.sin(target.rotation) * ahead]);
    const degrees = (Math.atan2(along[1] - at[1], along[0] - at[0]) * 180) / Math.PI;
    const cssPerUnit = 1 / (view.pixel * canvas.ratio);
    const font = Math.max(MIN_FONT_PX, (target.height * cssPerUnit) / CAP_HEIGHT);
    return {
      x: at[0],
      y: at[1],
      degrees,
      font,
      cssPerUnit,
      width: target.width === undefined ? null : target.width * cssPerUnit,
      lift: target.kind === 'text' ? -ASCENT : 0,
    };
  });

  constructor() {
    // A new target opens the editor: its text in, focused, and the line selected so that typing replaces it.
    effect(() => {
      const target = this.target();
      const field = this.field();
      const line = this.lineField();
      untracked(() => {
        this.done = false;
        if (target === null) return;
        this.bar.set(target.kind === 'mtext');
        this.heightText.set(String(target.height));
        if (target.kind === 'mtext') void loadShippedFonts();
        queueMicrotask(() => {
          if (target.kind === 'text' && line !== undefined) {
            line.nativeElement.value = target.value;
            line.nativeElement.focus();
            line.nativeElement.select();
          } else if (target.kind === 'mtext' && field !== undefined) {
            const element = field.nativeElement;
            writeEditor(element, parseEditorMText(target.value), this.renderOptions(target));
            // What the editor holds as it opened: a text that is still this at the end is given back as it came.
            this.opened = editorSignature(readEditor(element));
            element.focus();
            const end = locate(element, Number.MAX_SAFE_INTEGER);
            this.select(element, end.node, end.offset, end.node, end.offset);
            this.remember();
          }
        });
      });
    });
    // A phone changes its selection with a long press and handles, which no key or mouse event tells.
    const onSelection = (): void => this.remember();
    document.addEventListener('selectionchange', onSelection);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('selectionchange', onSelection));
  }

  private css(view: View, canvas: EditorCanvas, world: Vec2): Vec2 {
    return cssAt(view, { width: canvas.width, height: canvas.height }, world);
  }

  private labels(): EditorLabels {
    const t = (key: string): string => this.language.t(key);
    return { stack: t('app.textPieceStack'), columnBreak: t('app.textPieceColumn'), lineBreak: t('app.textPieceLine'), paragraphSettings: t('app.textPieceParagraph'), otherCode: t('app.textPieceCode') };
  }

  private renderOptions(target: TextEditorTarget | null = this.target()): RenderOptions {
    return { baseHeight: target?.height ?? 1, labels: this.labels() };
  }

  protected commit(): void {
    if (this.done) return;
    const target = this.target();
    if (target === null) return;
    this.done = true;
    if (target.kind === 'text') this.committed.emit(this.lineField()?.nativeElement.value ?? '');
    else {
      const field = this.field()?.nativeElement;
      this.committed.emit(field === undefined ? target.value : committedCodes(target.value, this.opened, readEditor(field), target.font ?? 'Arial'));
    }
  }

  protected cancel(): void {
    if (this.done) return;
    this.done = true;
    this.cancelled.emit();
  }

  protected lineKey(event: KeyboardEvent): void {
    // An IME's Enter confirms its composition: it is not the line's.
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      this.commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
    }
    event.stopPropagation();
  }

  protected fieldKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      this.commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
    }
    // The page's own keys (a command's letters, the keymap) must not hear what is typed here.
    event.stopPropagation();
  }

  /** The bar's keys: Escape cancels from there too, and nothing reaches the page. */
  protected barKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
    }
    event.stopPropagation();
  }

  /** Where the focus left to: the editor's own bar is no leaving; anywhere else commits (a phone's keyboard closing too). */
  protected leaving(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (next instanceof Node && (event.currentTarget as HTMLElement).closest('[data-text-editor]')?.contains(next) === true) return;
    this.commit();
  }

  // ---------- the selection ----------

  /** Reads the field's selection and what is in it, for the bar: kept while the focus is elsewhere in the bar. */
  protected remember(): void {
    const field = this.field()?.nativeElement;
    const selection = window.getSelection();
    if (field === undefined || selection === null || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!field.contains(range.commonAncestorContainer)) return;
    const offsets = rangeOffsets(field, range);
    const paragraphs = readEditor(field);
    this.selection.set(offsets);
    this.current.set(selectionFormat(paragraphs, offsets.start, offsets.end));
    this.alignNow.set(alignments(paragraphs)[Math.max(0, sliceStartParagraph(paragraphs, offsets.start))] ?? 'left');
    const middle = sliceModel(paragraphs, Math.min(offsets.start, offsets.end), Math.max(offsets.start, offsets.end));
    this.canStack.set(offsets.start !== offsets.end && middle.length === 1 && middle[0].pieces.every((piece) => !isOpaque(piece)) && stackCodeFor(runText(middle[0])) !== null);
  }

  private select(field: HTMLElement, startNode: Node, startOffset: number, endNode: Node, endOffset: number): void {
    // Focus first: focusing a field that has no focus puts the caret at its start.
    field.focus({ preventScroll: true });
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  /** Changes the paragraphs and writes them back, with the selection where the change left it. */
  private edit(change: (paragraphs: EditorParagraph[], start: number, end: number) => { paragraphs: EditorParagraph[]; start: number; end: number }): void {
    const field = this.field()?.nativeElement;
    if (field === undefined) return;
    const { start, end } = this.selection();
    const result = change(readEditor(field), Math.min(start, end), Math.max(start, end));
    writeEditor(field, result.paragraphs, this.renderOptions());
    const from = locate(field, result.start);
    const to = locate(field, result.end);
    this.select(field, from.node, from.offset, to.node, to.offset);
    this.remember();
  }

  private format(patch: FormatPatch): void {
    this.edit((paragraphs, start, end) => ({ paragraphs: formatRange(paragraphs, start, end, patch), start, end }));
  }

  // ---------- the bar ----------

  protected toggle(flag: 'bold' | 'italic' | 'underline' | 'overline' | 'strike'): void {
    const current = this.current();
    if (current === null || !this.selected()) return;
    this.format({ [flag]: !current[flag] });
  }

  /** A typeface by name; empty is the style's own. */
  protected font(name: string): void {
    if (this.selected()) this.format({ font: name === '' ? null : name });
  }

  /** A colour on the selection, as the colour field gave it (`#rrggbb`). */
  protected colour(value: string): void {
    const color = parseCssColor(value);
    if (color !== null && this.selected()) this.format({ color });
  }

  /** A height, in drawing units, on the selection. */
  protected applyHeight(): void {
    const height = Number(this.heightText());
    if (this.selected() && height > 0) this.format({ height, heightScale: null });
  }

  protected align(align: Alignment): void {
    this.edit((paragraphs, start, end) => ({ paragraphs: alignRange(paragraphs, start, end, align), start, end }));
  }

  /** A symbol in place of the selection, in the format of the text around it (the browser's own insert does that). */
  protected symbol(kind: keyof typeof SYMBOLS): void {
    const field = this.field()?.nativeElement;
    if (field === undefined) return;
    field.focus({ preventScroll: true });
    const { start, end } = this.selection();
    const from = locate(field, Math.min(start, end));
    const to = locate(field, Math.max(start, end));
    this.select(field, from.node, from.offset, to.node, to.offset);
    document.execCommand('insertText', false, SYMBOLS[kind]);
    this.remember();
  }

  /** The selected `1/2` as a stacked fraction. */
  protected stack(): void {
    if (!this.canStack()) return;
    this.edit((paragraphs, start, end) => {
      const code = stackCodeFor(runText(sliceModel(paragraphs, start, end)[0]));
      if (code === null) return { paragraphs, start, end };
      const result = replaceRange(paragraphs, start, end, [{ prefix: '', pieces: [opaquePiece(code.raw, code.text)] }]);
      return { paragraphs: result.paragraphs, start: result.caret, end: result.caret };
    });
  }

  // ---------- the clipboard ----------

  /** A paste keeps what MTEXT can hold (D3): the editor's own codes whole, HTML as text with bold, italic, underline and strikethrough. */
  protected paste(event: ClipboardEvent): void {
    const data = event.clipboardData;
    if (data === null) return;
    event.preventDefault();
    const own = data.getData(MTEXT_MIME) !== '';
    const pasted = pastedParagraphs(data);
    this.edit((paragraphs, start, end) => {
      const result = replaceRange(paragraphs, start, end, own ? pasted : inheritFormat(pasted, paragraphs, start));
      return { paragraphs: result.paragraphs, start: result.caret, end: result.caret };
    });
  }

  protected copy(event: ClipboardEvent, cut: boolean): void {
    const field = this.field()?.nativeElement;
    const data = event.clipboardData;
    const { start, end } = this.selection();
    if (field === undefined || data === null || start === end) return;
    event.preventDefault();
    const paragraphs = readEditor(field);
    const copied = copiedData(sliceModel(paragraphs, Math.min(start, end), Math.max(start, end)), this.target()?.font ?? 'Arial');
    data.setData(MTEXT_MIME, copied.codes);
    data.setData('text/plain', copied.plain);
    if (cut) {
      this.edit((all, from, to) => {
        const result = replaceRange(all, from, to, []);
        return { paragraphs: result.paragraphs, start: result.caret, end: result.caret };
      });
    }
  }
}

/** The text of a paragraph's runs. */
const runText = (paragraph: EditorParagraph): string => paragraph.pieces.map((piece) => (isOpaque(piece) ? '' : piece.text)).join('');

/** The index of the paragraph that an offset is in. */
function sliceStartParagraph(paragraphs: readonly EditorParagraph[], offset: number): number {
  let position = 0;
  for (let i = 0; i < paragraphs.length; i++) {
    const length = paragraphs[i].pieces.reduce((sum, piece) => sum + (isOpaque(piece) ? 1 : piece.text.length), 0);
    if (offset <= position + length) return i;
    position += length + 1;
  }
  return paragraphs.length - 1;
}

/** Pasted text without formats of its own takes those of the text it is put into (the run before the offset). */
function inheritFormat(pasted: readonly EditorParagraph[], paragraphs: readonly EditorParagraph[], offset: number): EditorParagraph[] {
  const before = sliceModel(paragraphs, Math.max(0, offset - 1), offset)[0]?.pieces.find((piece) => !isOpaque(piece));
  if (before === undefined || isOpaque(before)) return [...pasted];
  const { text: _text, ...base } = before;
  return pasted.map((paragraph) => ({ prefix: paragraph.prefix, pieces: paragraph.pieces.map((piece) => (isOpaque(piece) ? piece : { ...base, ...piece })) }));
}
