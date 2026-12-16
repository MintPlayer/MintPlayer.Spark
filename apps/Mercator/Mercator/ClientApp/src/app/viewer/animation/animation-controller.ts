import { computed, signal } from '@angular/core';
import type { ClipData, ClipRefusal } from './clip-edits';
import { changedClips } from './clip-edits';
import { copyKeys, snapToFrame, type CopiedKey } from './key-edits';
import type { AnimateEdit, AnimationAckResponse, AnimationFrameResponse, AnimationRequest, AnimationStateResponse, KeyChange, RowKey, TimelineRow } from './animation.protocol';

// The page's side of the animation (docs/mercator_image_icon_export_PRD.md D17, S9, M7): the clips, the open clip and its rows, the current
// time and the playing of it, the keys selected, and the Animate mode. The worker holds the truth; this asks and listens, as the
// coordinate systems' controller does.

/** The frames a second the Timeline snaps to and plays at; an export has its own rate (M8). */
export const TIMELINE_FPS = 30;

/** The renderer's tile set the open clip's frame is drawn from (S9). */
export const ANIMATION_SET = 'animation-frame';

/** A key of a row, as the selection names it: the row, the track in its animation and the key's time. */
export const keyName = (row: string, track: number, time: number): string => `${row}|${track}|${time.toFixed(4)}`;

export class AnimationController {
  readonly clips = signal<readonly ClipData[]>([]);
  /** The clip open in the editor, or null: the frame shows the drawing as drawn. */
  readonly clipId = signal<number | null>(null);
  readonly rows = signal<readonly TimelineRow[]>([]);
  /** The current time, in the clip's seconds. */
  readonly time = signal(0);
  readonly playing = signal(false);
  /** The Animate mode: an edit at the current time becomes a key (D17). */
  readonly animate = signal(false);
  /** The selected keys, by `keyName`. */
  readonly selection = signal<ReadonlySet<string>>(new Set());
  /** What was copied, for a paste. */
  readonly copied = signal<readonly CopiedKey[]>([]);
  /** The frame time of the last frame the worker made, for the figure the Timeline shows. */
  readonly frameMs = signal(0);

  readonly clip = computed(() => this.clips().find((clip) => clip.id === this.clipId()) ?? null);
  /** The end of the time line: the clip's length, or past it the last key (the clip is grown as keys are placed). */
  readonly duration = computed(() => this.clip()?.duration ?? 0);

  private seq = 0;
  private waiting = new Map<number, (ack: AnimationAckResponse) => void>();
  private inFlight = false;
  private wanted: number | null = null;
  private lastTick = 0;
  private frameHandle: number | null = null;

  /**
   * `post` sends a request to the worker; `say` puts a message on the command line; `editing` is whether this tab may change the drawing;
   * `name` is the history's name for a command of the Timeline; `ticks` calls back once per display frame (requestAnimationFrame).
   */
  constructor(
    private readonly post: (request: AnimationRequest) => void,
    private readonly say: (message: string) => void,
    private readonly editing: () => boolean,
    private readonly name: () => string,
    private readonly ticks: (callback: (now: number) => void) => number = (callback) => requestAnimationFrame(callback),
    private readonly cancel: (handle: number) => void = (handle) => cancelAnimationFrame(handle),
  ) {}

  // ---- What the worker says ----

  fromState(message: AnimationStateResponse): void {
    this.clips.set(message.clips);
    this.clipId.set(message.clip);
    this.rows.set(message.rows);
    if (message.clip === null) this.pause();
    // The selection keeps only the keys that are still there.
    const names = new Set(message.rows.flatMap((row) => row.tracks.flatMap((track) => track.keys.map((key) => keyName(row.id, track.index, key.time)))));
    const kept = [...this.selection()].filter((name) => names.has(name));
    if (kept.length !== this.selection().size) this.selection.set(new Set(kept));
    const duration = message.clips.find((clip) => clip.id === message.clip)?.duration ?? 0;
    if (this.time() > duration) this.time.set(duration);
  }

  fromFrame(message: AnimationFrameResponse): void {
    this.inFlight = false;
    this.frameMs.set(message.ms);
    // The time moved on while the worker drew: the newest wish goes out now.
    if (this.wanted !== null && this.wanted !== message.time) this.requestFrame(this.wanted);
  }

  fromAck(message: AnimationAckResponse): void {
    const done = this.waiting.get(message.seq);
    this.waiting.delete(message.seq);
    done?.(message);
  }

  // ---- The open clip and the time ----

  /** Opens a clip in the editor (its frame is shown), or closes it with null. */
  open(clip: number | null): void {
    this.pause();
    this.time.set(0);
    this.selection.set(new Set());
    this.send({ kind: 'open', clip });
    if (clip === null) this.animate.set(false);
  }

  /** Goes to a time, snapped to a frame and kept inside the clip. */
  seek(time: number): void {
    const clip = this.clip();
    if (clip === null) return;
    const snapped = Math.min(Math.max(snapToFrame(time, TIMELINE_FPS), 0), clip.duration);
    this.time.set(snapped);
    this.requestFrame(snapped);
  }

  private requestFrame(time: number): void {
    this.wanted = time;
    if (this.inFlight) return;
    this.inFlight = true;
    this.send({ kind: 'frame', time });
  }

  play(): void {
    const clip = this.clip();
    if (clip === null || this.playing()) return;
    // From the end, play begins again at the start.
    if (!clip.loops && this.time() >= clip.duration) this.time.set(0);
    this.playing.set(true);
    this.lastTick = 0;
    this.frameHandle = this.ticks((now) => this.tick(now));
  }

  pause(): void {
    this.playing.set(false);
    if (this.frameHandle !== null) this.cancel(this.frameHandle);
    this.frameHandle = null;
  }

  /** One display frame of playing: the time moves on by what passed, wraps in a loop and stops at the end of a clip that does not loop. */
  private tick(now: number): void {
    this.frameHandle = null;
    const clip = this.clip();
    if (!this.playing() || clip === null) return;
    const passed = this.lastTick === 0 ? 0 : (now - this.lastTick) / 1000;
    this.lastTick = now;
    const next = this.time() + passed;
    if (next >= clip.duration && !clip.loops) {
      this.time.set(clip.duration);
      this.requestFrame(clip.duration);
      this.pause();
      return;
    }
    const time = clip.duration > 0 ? next % clip.duration : 0;
    this.time.set(time);
    this.requestFrame(time);
    this.frameHandle = this.ticks((at) => this.tick(at));
  }

  // ---- Clips ----

  /** Makes a clip and opens it. Returns why it could not. */
  async newClip(name: string): Promise<ClipRefusal | null> {
    const trial = changedClips(this.clips(), { kind: 'new', name });
    if ('refused' in trial) return trial.refused;
    const ack = await this.ask({ kind: 'clip', change: { kind: 'new', name } });
    if (ack.refused === null && ack.clip !== null) this.open(ack.clip);
    return (ack.refused as ClipRefusal | null) ?? null;
  }

  async renameClip(id: number, name: string): Promise<ClipRefusal | null> {
    return ((await this.ask({ kind: 'clip', change: { kind: 'rename', id, name } })).refused as ClipRefusal | null) ?? null;
  }

  async deleteClip(id: number): Promise<void> {
    await this.ask({ kind: 'clip', change: { kind: 'delete', id } });
  }

  async setDuration(id: number, duration: number): Promise<ClipRefusal | null> {
    return ((await this.ask({ kind: 'clip', change: { kind: 'duration', id, duration } })).refused as ClipRefusal | null) ?? null;
  }

  async setLoops(id: number, loops: boolean): Promise<void> {
    await this.ask({ kind: 'clip', change: { kind: 'loops', id, loops } });
  }

  // ---- Keys ----

  /** Selects a key; with `add` it joins the selection (Shift), else it is the selection; a selected key chosen with `add` leaves it. */
  select(name: string, add: boolean): void {
    const next = new Set(add ? this.selection() : []);
    if (add && next.has(name)) next.delete(name);
    else next.add(name);
    this.selection.set(next);
  }

  clearSelection(): void {
    if (this.selection().size > 0) this.selection.set(new Set());
  }

  /** The selected keys as the worker names them: the row, the track and the key's place in it. */
  selectedKeys(): RowKey[] {
    const chosen = this.selection();
    const keys: RowKey[] = [];
    for (const row of this.rows()) {
      for (const track of row.tracks) {
        track.keys.forEach((key, i) => {
          if (chosen.has(keyName(row.id, track.index, key.time))) keys.push({ row: row.id, track: track.index, key: i });
        });
      }
    }
    return keys;
  }

  /** Moves the selected keys by `delta` seconds, snapped to frames, and the selection with them. */
  retime(delta: number): void {
    const keys = this.selectedKeys();
    if (keys.length === 0 || !this.editing()) return;
    const snapped = snapToFrame(delta, TIMELINE_FPS);
    if (snapped === 0) return;
    const times = this.selectedTimes();
    const allowed = Math.min(Math.max(snapped, -Math.min(...times.map(([, time]) => time))), Math.max(this.duration() - Math.max(...times.map(([, time]) => time)), 0));
    this.selection.set(new Set(times.map(([name]) => name.replace(/\|[^|]*$/, `|${(times.find(([n]) => n === name)![1] + allowed).toFixed(4)}`))));
    this.keyChange({ kind: 'retime', keys, delta: allowed });
  }

  private selectedTimes(): [string, number][] {
    return [...this.selection()].map((name) => [name, Number(name.slice(name.lastIndexOf('|') + 1))]);
  }

  setEasing(easing: number): void {
    const keys = this.selectedKeys();
    if (keys.length > 0 && this.editing()) this.keyChange({ kind: 'easing', keys, easing });
  }

  deleteSelected(): void {
    const keys = this.selectedKeys();
    if (keys.length === 0 || !this.editing()) return;
    this.selection.set(new Set());
    this.keyChange({ kind: 'delete', keys });
  }

  /** Copies the selected keys, to paste at the current time. */
  copySelected(): void {
    const shape = { tracks: this.rows().flatMap((row) => row.tracks.map((track) => ({ ...track, clip: 0, baseX: track.base[0], baseY: track.base[1], baseZ: track.base[2], keys: track.keys.map((key) => ({ ...key, values: [...key.values] })) }))) };
    // Copying works on the rows as shown, so the tracks are numbered by their place here.
    const chosen = this.selection();
    const refs: { track: number; key: number }[] = [];
    let place = 0;
    for (const row of this.rows()) {
      for (const track of row.tracks) {
        track.keys.forEach((key, i) => {
          if (chosen.has(keyName(row.id, track.index, key.time))) refs.push({ track: place, key: i });
        });
        place++;
      }
    }
    this.copied.set(copyKeys(shape, refs));
  }

  /** Pastes the copied keys into `row` (or the first row of a selected key), the earliest at the current time. */
  paste(row: string | null): void {
    const items = this.copied();
    const target = row ?? this.selectedKeys()[0]?.row ?? this.rows()[0]?.id;
    if (items.length === 0 || target === undefined || !this.editing()) return;
    this.keyChange({ kind: 'paste', row: target, items, time: this.time() });
  }

  private keyChange(change: KeyChange): void {
    void this.ask({ kind: 'keys', change });
  }

  // ---- Animate mode ----

  toggleAnimate(): void {
    if (this.clipId() === null) {
      this.say('animateNoClip');
      return;
    }
    this.animate.update((on) => !on);
  }

  /** What a modify command carries while the Animate mode is on and a clip is open: the clip and the time the edit is a key at. */
  animateEdit(): AnimateEdit | undefined {
    const clip = this.clipId();
    return this.animate() && clip !== null ? { clip, time: this.time() } : undefined;
  }

  // ---- Requests ----

  private send(op: AnimationRequest['op']): number {
    const seq = ++this.seq;
    this.post({ type: 'animation', seq, name: this.name(), op });
    return seq;
  }

  private ask(op: AnimationRequest['op']): Promise<AnimationAckResponse> {
    return new Promise((resolve) => {
      const seq = this.send(op);
      this.waiting.set(seq, resolve);
    });
  }
}
