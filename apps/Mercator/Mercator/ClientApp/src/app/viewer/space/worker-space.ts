import type { SpaceCell, SpaceContent, SpaceStore } from '@mintplayer/mercator-drawing3d';
import type { OpenedLayout, ViewRequest, ViewResponse } from '../view.protocol';

type SpaceRequest = Extract<ViewRequest, { type: 'space' | 'spaceEdits' }>;
type SpaceAnswer = Extract<ViewResponse, { type: 'space' }>;
type Waiting = { readonly resolve: (contents: readonly SpaceContent[]) => void; readonly reject: (error: Error) => void };

/** What changed: these cells, any of them, or the fonts of the texts. */
export type SpaceChange = readonly number[] | 'all' | 'letters';

/** A layout's cells in space, from the drawing's worker (docs/mercator_3d_views_PRD.md D24). */
export class WorkerSpace implements SpaceStore {
  readonly cells: readonly SpaceCell[];
  private readonly waiting = new Map<number, Waiting>();
  private readonly followers = new Set<(change: SpaceChange) => void>();
  private closed = false;
  /** Of all of them: an answer to the window of a drawing before this one is not for this one. */
  private static seq = 0;

  constructor(
    private readonly layout: Pick<OpenedLayout, 'owner' | 'firstCell' | 'cells'>,
    private readonly send: (request: SpaceRequest) => void,
  ) {
    this.cells = layout.cells.flatMap(({ box }, i) => (box !== null && box.every(Number.isFinite) ? [{ id: layout.firstCell + i, box }] : []));
  }

  read(cells: readonly number[]): Promise<readonly SpaceContent[]> {
    return this.ask((seq) => ({ type: 'space', seq, cells: [...cells] }));
  }

  /** What was edited since the drawing was opened; null when that draws nothing. */
  async edits(): Promise<SpaceContent | null> {
    const [content] = await this.ask((seq) => ({ type: 'spaceEdits', seq, owner: this.layout.owner }));
    return content.bounds === null ? null : content;
  }

  answered({ seq, contents, error }: SpaceAnswer): void {
    const waiting = this.waiting.get(seq);
    this.waiting.delete(seq);
    if (error === null) waiting?.resolve(contents);
    else waiting?.reject(new Error(error));
  }

  /** Told of every change; returns how to stop that. */
  follow(follower: (change: SpaceChange) => void): () => void {
    this.followers.add(follower);
    return () => this.followers.delete(follower);
  }

  changed(change: SpaceChange): void {
    for (const follower of [...this.followers]) follower(change);
  }

  /** The worker is gone, or has another drawing: whoever still waits is told. */
  close(): void {
    this.closed = true;
    this.followers.clear();
    for (const { reject } of this.waiting.values()) reject(new Error('The drawing was closed.'));
    this.waiting.clear();
  }

  private ask(request: (seq: number) => SpaceRequest): Promise<readonly SpaceContent[]> {
    if (this.closed) return Promise.reject(new Error('The drawing was closed.'));
    const seq = ++WorkerSpace.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(seq, { resolve, reject });
      this.send(request(seq));
    });
  }
}
