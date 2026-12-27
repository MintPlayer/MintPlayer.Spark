import type { Op, Song } from '@mintplayer/music-model';
import { apply, History, partsOf, SONG_PART, transform } from '@mintplayer/music-model';
import type { SongChanges, SongContent } from './song-content';
import { changesBetween, isEmpty, isSame, opsOf, propsOf, songOf } from './song-content';

// An open song: what the server has, the user's edits that it doesn't have yet, and the others' saves (docs/mintbeats_PRD.md D6, D7). It knows no
// server and no page: song-store.ts brings them together.

/** A save to make. */
export interface SongBatch {
  /** The version it is made on. */
  readonly version: number;
  readonly changes: SongChanges;
  /** The parts it changes, and those of them that it removes. */
  readonly parts: readonly string[];
  readonly gone: readonly string[];
}

export class SongDocument {
  readonly history = new History();
  /** The song as the server has it at `version`. */
  private base: Song;
  /** The song with this user's edits. */
  private current: Song;
  /** Edits on their way to the server, and those that wait. */
  private sending: readonly Op[] | null = null;
  private pending: readonly Op[] = [];
  private storedVersion: number;
  /** A new song has no shared properties on the server until the first save says them. */
  private hasHead: boolean;

  constructor(content: SongContent) {
    this.base = songOf(content);
    this.current = this.base;
    this.storedVersion = content.version;
    this.hasHead = content.head !== null;
  }

  get song(): Song {
    return this.current;
  }

  /** The version up to which every save is in here. */
  get version(): number {
    return this.storedVersion;
  }

  /** Whether there are edits that the server does not have, or did not answer for yet. */
  get isUnsaved(): boolean {
    return this.pending.length > 0 || this.sending !== null;
  }

  /** The parts that the song has. */
  get parts(): readonly string[] {
    return [SONG_PART, ...Object.keys(this.current.tracks)];
  }

  /** The user did something. */
  edit(label: string, ops: readonly Op[]): void {
    this.make(ops);
    this.history.add({ label, ops });
  }

  undo(): void {
    const ops = this.history.undo;
    if (ops === null) return;
    this.make(ops);
    this.history.undid();
  }

  redo(): void {
    const ops = this.history.redo;
    if (ops === null) return;
    this.make(ops);
    this.history.redid();
  }

  private make(ops: readonly Op[]): void {
    if (ops.length === 0) return;
    this.current = apply(this.current, ops);
    this.pending = [...this.pending, ...ops];
  }

  /** The next save, or null when there is nothing to save or one is on its way. Bars that come in or go are a save of their own. */
  take(): SongBatch | null {
    while (this.sending === null && this.pending.length > 0) {
      const at = this.pending.findIndex((op) => op.type === 'bars');
      const count = at < 0 ? this.pending.length : Math.max(1, at);
      const ops = this.pending.slice(0, count);
      const next = apply(this.base, ops);
      const [first] = ops;
      const changes: SongChanges = {
        ...changesBetween(this.base, next),
        ...(this.hasHead ? {} : { head: propsOf(next) }),
        ...(first.type === 'bars' ? { bars: { bar: first.bar, count: first.count, at: first.at, length: first.length } } : {}),
      };
      this.pending = this.pending.slice(count);
      if (isEmpty(changes)) {
        // It was done and undone.
        this.base = next;
        continue;
      }
      this.sending = ops;
      const gone = Object.keys(this.base.tracks).filter((id) => !Object.hasOwn(next.tracks, id));
      return { version: this.storedVersion, changes, parts: [...partsOf(this.base, ops)], gone };
    }
    return null;
  }

  /** The save on its way is stored as `version`. */
  saved(version: number): void {
    if (this.sending === null || version <= this.storedVersion) return;
    this.base = apply(this.base, this.sending);
    this.sending = null;
    this.storedVersion = version;
    this.hasHead = true;
  }

  /** It is not stored: its edits wait again. */
  saveFailed(): void {
    if (this.sending === null) return;
    this.pending = [...this.sending, ...this.pending];
    this.sending = null;
  }

  /**
   * Somebody else's save. False: it can't be brought together with this user's unsaved edits, and nothing changed here. It throws when the save can't
   * be read.
   */
  remote(version: number, changes: SongChanges): boolean {
    // One was made on this user's save, of which no answer came yet: so that one is stored.
    if (this.sending !== null && version === this.storedVersion + 2) this.saved(this.storedVersion + 1);
    if (version !== this.storedVersion + 1) throw new Error(`Save ${version} is not the one after ${this.storedVersion}`);
    const ops = opsOf(this.base, changes, apply);
    const sending = this.sending ?? [];
    const moved = transform([...sending, ...this.pending], ops, this.base);
    if (moved === null) return false;
    const mine = moved.ops;
    const base = apply(this.base, ops);
    const current = apply(base, mine);
    this.history.others(moved.over, this.current);
    this.base = base;
    this.current = current;
    if (this.sending !== null) this.sending = mine.slice(0, sending.length);
    this.pending = mine.slice(sending.length);
    this.storedVersion = version;
    this.hasHead = true;
    return true;
  }

  /**
   * The song was loaded again, because the others' saves are not kept any more. This user's unsaved edits are kept when nobody changed the parts they
   * are in. False: somebody did, and nothing changed here.
   */
  reload(content: SongContent): boolean {
    const loaded = songOf(content);
    const mine = [...(this.sending ?? []), ...this.pending];
    const parts = [...partsOf(this.base, mine)];
    const isUntouched = (part: string): boolean =>
      part === SONG_PART ? isSame(propsOf(this.base), propsOf(loaded)) : isSame(this.base.tracks[part], loaded.tracks[part]);
    if (!parts.every(isUntouched)) return false;
    // What the others did is not known edit by edit, so the undo steps can't be moved along.
    if (!isSame(this.base, loaded)) this.history.clear();
    this.base = loaded;
    this.current = apply(loaded, mine);
    this.sending = null;
    this.pending = mine;
    this.storedVersion = content.version;
    this.hasHead = content.head !== null;
    return true;
  }
}
