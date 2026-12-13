import { signal } from '@angular/core';
import { transformDraft, translation, type Draft } from '@mintplayer/mercator-cad';
import type { Ucs, Vec2 } from '@mintplayer/mercator-core';
import { planOf, type PasteShape, type SelectedEntity } from '@mintplayer/mercator-snap';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import type { FitCandidates, PasteInfo } from './fit.protocol';

/** What the fit forms need of the viewer. */
export interface FitPage {
  send(request: ViewRequest): void;
  /** The outlines of a paste at a point came, or it has nothing to put down. */
  following(message: Extract<ViewResponse, { type: 'pastePreview' }>): void;
}

/**
 * The page's side of fitting onto points and of paste special (docs/mercator_surveying_PRD.md D21, D31): what the worker finds
 * for the form that is open. An answer to an older question is dropped.
 */
export class FitHost {
  /** The pairs the numbers give for the shapes of the open fit form; null until the worker answers. */
  readonly candidates = signal<FitCandidates | null>(null);
  /** What the clipboard holds for the open paste special form: undefined until the worker answers, null for an empty clipboard. */
  readonly clipboard = signal<PasteInfo | null | undefined>(undefined);
  /** The outlines of the paste that waits for its point, with their base point at (0, 0). */
  private outlines: readonly Draft[] = [];
  private asked = 0;

  constructor(private readonly page: FitPage) {}

  /** The form of FITPOINTS opened, or its shapes changed. */
  askCandidates(entities: readonly SelectedEntity[]): void {
    this.candidates.set(null);
    this.page.send({ type: 'fitCandidates', seq: ++this.asked, entities: [...entities] });
  }

  /** The form of paste special opened. */
  askClipboard(): void {
    this.clipboard.set(undefined);
    this.page.send({ type: 'pasteInfo', seq: ++this.asked });
  }

  /** A paste asks for its point: the shapes, as the changes leave them, are to hang on the cursor by their base point. */
  follow(owner: string, shape: PasteShape, ucs: Ucs): void {
    this.outlines = [];
    this.page.send({ type: 'pastePreview', seq: ++this.asked, owner, plan: { ...planOf(shape, ucs), at: { point: [0, 0], shape, ucs } } });
  }

  /** The shapes with their base point at the cursor; none until the worker has drawn them. */
  outlinesAt(cursor: Vec2): Draft[] {
    const move = translation(cursor[0], cursor[1]);
    return this.outlines.map((draft) => transformDraft(draft, move));
  }

  receive(message: Extract<ViewResponse, { type: 'fitCandidates' | 'pasteInfo' | 'pastePreview' }>): void {
    if (message.seq !== this.asked) return;
    if (message.type === 'fitCandidates') this.candidates.set(message.candidates);
    else if (message.type === 'pasteInfo') this.clipboard.set(message.info);
    else {
      this.outlines = message.drafts;
      this.page.following(message);
    }
  }
}
