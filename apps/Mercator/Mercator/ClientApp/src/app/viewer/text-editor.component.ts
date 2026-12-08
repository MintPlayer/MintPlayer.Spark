import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, input, output, signal, untracked, viewChild } from '@angular/core';
import { buildMText, parseMText } from '@mintplayer/mercator-snap';
import { cssAt, type View } from '@mintplayer/mercator-render';
import type { Vec2 } from '@mintplayer/mercator-core';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { htmlToParagraphs, paragraphsToHtml, parseCssColor } from './text-editor-model';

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

/**
 * The in-place text editor (styles PRD D39, S6): a DOM overlay over the canvas, placed and turned at the text, which a
 * TEXT command or a double-click opens. TEXT is an `<input>` (IME and a phone's keyboard work on it as on any field); MTEXT is
 * a contenteditable with bold, italic, underline, height and colour per run, which `mtext-codes` turns into MTEXT codes.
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
  readonly target = input<TextEditorTarget | null>(null);
  /** The view the overlay follows: the page gives the new one at every frame. */
  readonly view = input<View | null>(null);
  readonly canvas = input<EditorCanvas | null>(null);
  /** What the text was written as: the value (TEXT) or the MTEXT codes. */
  readonly committed = output<string>();
  readonly cancelled = output<void>();

  private readonly lineField = viewChild<ElementRef<HTMLInputElement>>('line');
  private readonly field = viewChild<ElementRef<HTMLElement>>('field');
  protected readonly bar = signal(false);
  /** The height typed in the bar, in drawing units. */
  protected readonly heightText = signal('');
  private saved: Range | null = null;
  private done = false;

  /** Where and how the overlay stands: CSS pixels from the canvas's top left, the turn on screen, the font size and the box's width. */
  protected readonly placement = computed(() => {
    const target = this.target();
    const view = this.view();
    const canvas = this.canvas();
    if (target === null || view === null || canvas === null) return null;
    const at = this.css(view, canvas, target.at);
    const along = this.css(view, canvas, [target.at[0] + Math.cos(target.rotation) * target.height, target.at[1] + Math.sin(target.rotation) * target.height]);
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
        queueMicrotask(() => {
          if (target.kind === 'text' && line !== undefined) {
            line.nativeElement.value = target.value;
            line.nativeElement.focus();
            line.nativeElement.select();
          } else if (target.kind === 'mtext' && field !== undefined) {
            const cssPerUnit = this.placement()?.cssPerUnit ?? 1;
            field.nativeElement.innerHTML = paragraphsToHtml(parseMText(target.value), cssPerUnit);
            field.nativeElement.focus();
            const range = document.createRange();
            range.selectNodeContents(field.nativeElement);
            range.collapse(false);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
          }
        });
      });
    });
  }

  private css(view: View, canvas: EditorCanvas, world: Vec2): Vec2 {
    return cssAt(view, { width: canvas.width, height: canvas.height }, world);
  }

  protected commit(): void {
    if (this.done) return;
    const target = this.target();
    if (target === null) return;
    this.done = true;
    if (target.kind === 'text') this.committed.emit(this.lineField()?.nativeElement.value ?? '');
    else {
      const field = this.field()?.nativeElement;
      this.committed.emit(field === undefined ? '' : buildMText(htmlToParagraphs(field)));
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

  /** Where the focus left to: the editor's own bar is no leaving; anywhere else commits (a phone's keyboard closing too). */
  protected leaving(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (next instanceof Node && (event.currentTarget as HTMLElement).closest('[data-text-editor]')?.contains(next) === true) return;
    this.commit();
  }

  /** The selection the field last held, kept for the bar's colour field, which takes the focus while it is chosen. */
  protected remember(): void {
    const selection = window.getSelection();
    const field = this.field()?.nativeElement;
    if (selection === null || selection.rangeCount === 0 || field === undefined) return;
    const range = selection.getRangeAt(0);
    if (field.contains(range.commonAncestorContainer)) this.saved = range.cloneRange();
  }

  private restore(): void {
    this.field()?.nativeElement.focus();
    if (this.saved === null) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(this.saved);
  }

  /** Bold, italic or underline on the selection. */
  protected toggle(command: 'bold' | 'italic' | 'underline'): void {
    this.restore();
    document.execCommand(command);
    this.remember();
  }

  /** A colour on the selection, as the colour field gave it (`#rrggbb`). */
  protected colour(value: string): void {
    if (parseCssColor(value) === null) return;
    this.restore();
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand('foreColor', false, value);
    this.remember();
  }

  /** A height, in drawing units, on the selection: marked with the browser's own largest size, then made a span of its own. */
  protected applyHeight(): void {
    const height = Number(this.heightText());
    const field = this.field()?.nativeElement;
    const cssPerUnit = this.placement()?.cssPerUnit;
    if (field === undefined || cssPerUnit === undefined || !(height > 0)) return;
    this.restore();
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand('fontSize', false, '7');
    for (const marked of Array.from(field.querySelectorAll('font[size="7"]'))) {
      const span = document.createElement('span');
      span.dataset['h'] = String(height);
      span.style.fontSize = `${(height * cssPerUnit).toFixed(2)}px`;
      while (marked.firstChild !== null) span.appendChild(marked.firstChild);
      marked.replaceWith(span);
    }
    this.remember();
  }
}
