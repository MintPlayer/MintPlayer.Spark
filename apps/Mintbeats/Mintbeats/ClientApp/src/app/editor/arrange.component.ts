import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import type { Fraction, NewId, Op, Placed, PlacementRef, RollNote, Song } from '@mintplayer/music-model';
import {
  barAt, barLength, barStart, compare, findPlaced, joinClips, makeUnique, meterAt, moveClip, nearest, newClip, placedIn, removeClip, repeatClip, rollNotes,
  setClipLength, splitClip, subtract, toNumber, tracksOf, ZERO,
} from '@mintplayer/music-model';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import type { View } from './editor.service';
import { EditorService } from './editor.service';
import { PlayerService } from './player.service';
import { UndoButtonsComponent } from './undo-buttons.component';
import { fill } from './words';

/** A whole note at zoom 1. */
const WHOLE = 64;
const HEIGHT = 56;
const STILL = 5;

interface Drag {
  readonly ref: PlacementRef;
  readonly kind: 'move' | 'size';
  readonly pointer: number;
  readonly x: number;
  readonly by: number;
  readonly moved: boolean;
}

/** The notes of a clip, small: one path, whatever their number. */
function picture(notes: readonly RollNote[], start: number, scale: number): string {
  const keys = notes.map((n) => n.midi);
  const [low, high] = [Math.min(...keys), Math.max(...keys)];
  const room = HEIGHT - 26;
  return notes
    .map((n) => {
      const y = 18 + (high === low ? room / 2 : ((high - n.midi) / (high - low)) * room);
      return `M${((n.at - start) * scale).toFixed(1)} ${y.toFixed(1)}h${Math.max(1.5, n.length * scale - 0.5).toFixed(1)}`;
    })
    .join('');
}

/** The tracks over the bars, with their clips as blocks (docs/mintbeats_PRD.md D47-D49). */
@Component({
  selector: 'app-arrange',
  imports: [BsButtonGroupComponent, BsButtonTypeDirective, BsFormComponent, BsSelectComponent, SparkIconComponent, TranslateKeyPipe, UndoButtonsComponent],
  templateUrl: './arrange.component.html',
  styleUrl: './arrange.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ArrangeComponent {
  readonly zoom = input(1);

  protected readonly colors = Color;
  protected readonly rowHeight = HEIGHT;
  protected readonly store = inject(SongStore);
  protected readonly editor = inject(EditorService);
  private readonly player = inject(PlayerService);
  private readonly language = inject(SparkLanguageService);
  private readonly content = viewChild.required<ElementRef<HTMLElement>>('content');

  protected readonly times = signal('1');
  protected readonly timesChoices = ['1', '2', '3', '4', '7', '15'].map((value) => ({ value, label: `${value}×` }));
  private readonly picked = signal<PlacementRef | null>(null);
  protected readonly drag = signal<Drag | null>(null);
  protected readonly spoken = signal('');

  /** The clip the commands are for. Undo and other people take clips away. */
  protected readonly chosen = computed(() => {
    const ref = this.picked();
    return ref === null ? null : findPlaced(this.store.song(), ref);
  });
  private readonly caretTime = computed(() => this.editor.caret()?.time ?? ZERO);
  protected readonly maySplit = computed(() => {
    const [chosen, time] = [this.chosen(), this.caretTime()];
    return chosen !== null && compare(time, chosen.start) > 0 && compare(time, chosen.end) < 0;
  });
  protected readonly mayJoin = computed(() => {
    const chosen = this.chosen();
    return chosen !== null && chosen.clip.length !== null && placedIn(this.store.song(), chosen.track).some((p) => compare(p.start, chosen.end) === 0);
  });

  protected readonly scale = computed(() => WHOLE * this.zoom());
  protected readonly width = computed(() => Math.ceil(toNumber(barStart(this.store.song(), this.store.song().bars)) * this.scale()));
  protected readonly bars = computed(() => {
    const song = this.store.song();
    // Of many narrow bars only some have a number.
    const every = [1, 2, 4, 8, 16, 32].find((n) => n * toNumber(barLength(meterAt(song, 0))) * this.scale() >= 32) ?? 64;
    let at = 0;
    return Array.from({ length: song.bars }, (_, bar) => {
      const [x, w] = [at * this.scale(), toNumber(barLength(meterAt(song, bar))) * this.scale()];
      at += w / this.scale();
      return { bar, x, w, label: bar % every === 0 ? String(bar + 1) : '' };
    });
  });
  protected readonly caretX = computed(() => toNumber(this.caretTime()) * this.scale());
  protected readonly playheadX = computed(() => {
    const playhead = this.player.playhead();
    return playhead === null ? null : playhead * this.scale();
  });

  protected readonly tracks = computed(() => {
    const song = this.store.song();
    const scale = this.scale();
    return tracksOf(song).map((track) => {
      const notes = new Map<string, RollNote[]>();
      for (const note of rollNotes(song, track)) {
        const own = notes.get(note.placement);
        if (own === undefined) notes.set(note.placement, [note]);
        else own.push(note);
      }
      return {
        track,
        blocks: placedIn(song, track).map((placed) => {
          const start = toNumber(placed.start);
          const own = notes.get(placed.placement.id) ?? [];
          return {
            id: placed.placement.id,
            placed,
            x: start * scale,
            w: (toNumber(placed.end) - start) * scale,
            picture: own.length === 0 ? '' : picture(own, start, scale),
            label: this.labelOf(song, placed),
          };
        }),
      };
    });
  });

  private labelOf(song: Song, placed: Placed): string {
    const first = barAt(song, placed.start) + 1;
    const last = Math.max(first, Math.min(song.bars, barAt(song, subtract(placed.end, [1, 1024])) + 1));
    const text = fill(this.language.t(first === last ? 'app.arrange.clipOfBar' : 'app.arrange.clip'), { track: placed.track.name, from: first, to: last });
    return placed.uses < 2 ? text : `${text}, ${fill(this.language.t('app.arrange.linked'), { count: placed.uses })}`;
  }

  protected isChosen(track: string, placement: string): boolean {
    const picked = this.picked();
    return picked?.track === track && picked.placement === placement;
  }

  /** How far the block is dragged that is under the pointer. */
  protected shift(placement: string, kind: Drag['kind']): number {
    const drag = this.drag();
    return drag !== null && drag.moved && drag.kind === kind && drag.ref.placement === placement ? drag.by : 0;
  }

  protected choose(track: string, placement: string): void {
    this.store.activate(track);
    this.picked.set({ track, placement });
  }

  private run(label: string, make: (song: Song, ref: PlacementRef, newId: NewId) => readonly Op[]): void {
    const ref = this.picked();
    if (ref === null || !this.store.mayEdit()) return;
    void this.store.run(label, (song, newId) => make(song, ref, newId), () => {
      const chosen = this.chosen();
      this.spoken.set(chosen === null ? this.language.t('app.arrange.removed') : this.labelOf(this.store.song(), chosen));
    });
  }

  protected split(): void {
    this.run('splitClip', (song, ref, newId) => splitClip(song, ref, this.caretTime(), newId));
  }

  protected join(): void {
    this.run('joinClips', joinClips);
  }

  protected repeat(): void {
    this.run('repeatClip', (song, ref, newId) => repeatClip(song, ref, Number(this.times()), newId));
  }

  protected copyHere(): void {
    const time = barStart(this.store.song(), this.editor.bar());
    this.run('copyClip', (song, ref, newId) => moveClip(song, ref, time, newId, true));
  }

  protected unique(): void {
    this.run('makeUnique', makeUnique);
  }

  protected remove(): void {
    this.run('removeClip', removeClip);
  }

  /** An empty clip in the bar of the caret, for the track the user works in. */
  protected add(): void {
    const track = this.store.active();
    const bar = this.editor.bar();
    if (track === null) return;
    let made: string | null = null;
    void this.store.run(
      'newClip',
      (song, newId) => {
        const ops = newClip(song, track, barStart(song, bar), barLength(meterAt(song, bar)), newId);
        made = ops.find((op) => op.type === 'record' && op.kind === 'placement')?.id ?? null;
        return ops;
      },
      () => {
        if (made !== null) this.picked.set({ track, placement: made });
      },
    );
  }

  /** The same notes in another view. */
  protected show(view: View): void {
    const chosen = this.chosen();
    if (chosen !== null && (compare(this.caretTime(), chosen.start) < 0 || compare(this.caretTime(), chosen.end) >= 0)) this.editor.goTo(chosen.start);
    this.editor.view.set(view);
  }

  protected toBar(event: MouseEvent, track: string | null): void {
    if (track !== null) this.store.activate(track);
    const x = event.clientX - this.content().nativeElement.getBoundingClientRect().left;
    const bar = this.bars().findLast((b) => b.x <= x)?.bar ?? 0;
    const time = barStart(this.store.song(), bar);
    this.editor.goTo(time);
    if (track !== null) this.picked.set(null);
    if (this.player.isPlaying()) this.player.seek(toNumber(time));
  }

  /** The start of the bar that is nearest to a time. */
  private nearestBar(time: number): Fraction {
    const song = this.store.song();
    const at = Math.max(0, time);
    const bar = barAt(song, nearest(at, [1, 64]));
    const [before, after] = [barStart(song, bar), barStart(song, bar + 1)];
    return at - toNumber(before) <= toNumber(after) - at ? before : after;
  }

  private moveTo(to: Fraction, copy: boolean): void {
    this.run(copy ? 'copyClip' : 'moveClip', (song, ref, newId) => moveClip(song, ref, to, newId, copy));
  }

  private endAt(end: Fraction): void {
    const chosen = this.chosen();
    if (chosen !== null && compare(end, chosen.start) > 0) this.run('clipLength', (song, ref, newId) => setClipLength(song, ref, subtract(end, chosen.start), newId));
  }

  protected down(event: PointerEvent, track: string, placement: string): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const wasChosen = this.isChosen(track, placement);
    this.choose(track, placement);
    // A finger scrolls over a block until that is chosen.
    if (!this.store.mayEdit() || (event.pointerType !== 'mouse' && !wasChosen)) return;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const kind = (event.target as Element).closest('[data-clip-end]') === null ? 'move' : 'size';
    this.drag.set({ ref: { track, placement }, kind, pointer: event.pointerId, x: event.clientX, by: 0, moved: false });
  }

  protected move(event: PointerEvent): void {
    const drag = this.drag();
    if (drag === null || drag.pointer !== event.pointerId) return;
    const by = event.clientX - drag.x;
    this.drag.set({ ...drag, by, moved: drag.moved || Math.abs(by) > STILL });
  }

  protected up(event: PointerEvent): void {
    const drag = this.drag();
    if (drag === null || drag.pointer !== event.pointerId) return;
    this.drag.set(null);
    const chosen = this.chosen();
    if (!drag.moved || chosen === null) return;
    const by = drag.by / this.scale();
    if (drag.kind === 'move') this.moveTo(this.nearestBar(toNumber(chosen.start) + by), event.ctrlKey || event.metaKey);
    else this.endAt(this.nearestBar(toNumber(chosen.end) + by));
  }

  protected keydown(event: KeyboardEvent): void {
    const chosen = this.chosen();
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (chosen === null) return;
    if (event.key === 'Delete' || event.key === 'Backspace') this.remove();
    else if (direction !== 0) {
      const song = this.store.song();
      const from = event.shiftKey ? chosen.end : chosen.start;
      const bar = barAt(song, from);
      const isOnBar = compare(barStart(song, bar), from) === 0;
      const to = barStart(song, Math.max(0, direction === 1 ? bar + 1 : isOnBar ? bar - 1 : bar));
      if (event.shiftKey) this.endAt(to);
      else this.moveTo(to, false);
    } else return;
    event.preventDefault();
  }
}
