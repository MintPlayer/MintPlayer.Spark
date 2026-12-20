import { signal } from '@angular/core';
import type { BlockInfo, FieldContext, TextStyleSpec } from '@mintplayer/mercator-snap';
import type { ReplacedFont } from '@mintplayer/mercator-text';
import { ReplacedFontsNotice, type ReplacedLine } from '../fonts/replaced-fonts';
import type { AnnotationAnswer, AnnotationFacts, AnnotationQuery, AnnotationRequest } from './annotation.protocol';

// The page's side of blocks, attributes, text styles and fonts (annotation PRD M2, M3, M6): what the worker last said of the drawing,
// the questions the dialogs ask it, and the members the commands read (`CommandHost.blocks`, `textStyles`, `fieldContext`, ...).

/** What the page gives the host: how to talk to the worker, and the drawing's own facts that only the page knows. */
export interface AnnotationHostOptions {
  send(request: AnnotationRequest): void;
  /** The scale n of 1:n; null while the drawing has none. */
  scale(): number | null;
  /** The drawing's name and coordinate system. */
  drawingName(): string | null;
  coordinateSystem(): string | null;
  /** The sheet's place and name; null for the model (the next round of the app gives sheets their own numbers). */
  sheet(): { readonly number: number | null; readonly name: string | null; readonly count: number | null } | null;
  /** Where a block is edited, if the page has such an editor; null otherwise. */
  blockOwner(): string | null;
  now(): Date;
  /** The board of a PCB design the page is about (multi-board PRD D2), for a question that is about one; undefined without one. */
  board(): number | undefined;
}

const EMPTY: AnnotationFacts = { blocks: [], textStyles: [], currentTextStyle: null };

export class AnnotationHost {
  readonly facts = signal<AnnotationFacts>(EMPTY);
  readonly notice = new ReplacedFontsNotice();
  /** The replaced fonts as the last message said, for the place where they can be read again. */
  readonly replaced = signal<readonly ReplacedLine[]>([]);
  private seq = 0;
  private readonly waiting = new Map<number, (answer: AnnotationAnswer) => void>();

  constructor(private readonly options: AnnotationHostOptions) {}

  /** A new drawing opens: nothing of the old one is true. */
  reset(): void {
    this.facts.set(EMPTY);
    this.notice.reset();
    this.replaced.set([]);
    for (const resolve of this.waiting.values()) resolve({ kind: 'sheetTexts', candidates: [] });
    this.waiting.clear();
  }

  factsArrived(facts: AnnotationFacts): void {
    this.facts.set(facts);
  }

  /** The worker's list of replaced fonts; true when it is the first that has something in it: the page then says it. */
  fontsArrived(replaced: readonly ReplacedFont[]): boolean {
    const first = this.notice.heard(replaced);
    this.replaced.set(this.notice.lines);
    return first;
  }

  answerArrived(seq: number, answer: AnnotationAnswer): void {
    this.waiting.get(seq)?.(answer);
    this.waiting.delete(seq);
  }

  /** Asks the worker; the answer comes in `answerArrived`. A question about a board is about the page's, unless another is named. */
  ask<K extends AnnotationAnswer['kind']>(query: AnnotationQuery & { readonly kind: K }, board = this.options.board()): Promise<Extract<AnnotationAnswer, { kind: K }>> {
    const seq = ++this.seq;
    return new Promise((resolve) => {
      this.waiting.set(seq, (answer) => resolve(answer as Extract<AnnotationAnswer, { kind: K }>));
      this.options.send({ type: 'annotation', seq, query, ...(board === undefined ? {} : { board }) });
    });
  }

  // The members of the command host.
  readonly blocks = (): readonly BlockInfo[] => this.facts().blocks;
  readonly textStyles = (): readonly TextStyleSpec[] => this.facts().textStyles;
  readonly currentTextStyle = (): string | null => this.facts().currentTextStyle;
  readonly drawingScale = (): number | null => this.options.scale();
  readonly blockOwner = (): string | null => this.options.blockOwner();

  /** What a sheet's fields fill themselves in with; null without a scale to fill (the commands then say so). */
  readonly fieldContext = (): FieldContext | null => {
    const scale = this.options.scale();
    if (scale === null) return null;
    const sheet = this.options.sheet();
    return {
      scale,
      date: this.options.now(),
      coordinateSystem: this.options.coordinateSystem(),
      sheetNumber: sheet?.number ?? null,
      sheetName: sheet?.name ?? null,
      drawingName: this.options.drawingName(),
      sheetCount: sheet?.count ?? null,
    };
  };

  /** The typeface the text editor starts with: the style's own, else the name of its font file. */
  typefaceOf(styleName: string | null): string | undefined {
    const name = styleName ?? this.currentTextStyle();
    const style = this.textStyles().find((candidate) => candidate.name.toUpperCase() === (name ?? '').toUpperCase());
    if (style === undefined) return undefined;
    return style.typeface ?? (style.font === '' ? undefined : style.font);
  }
}
