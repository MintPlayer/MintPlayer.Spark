import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import type { NoteEvent, Song, Sung } from '@mintplayer/music-model';
import { MAX_VERSES, setPlacedVerse, setSyllable, sungNotes, syllableOf, versesOf, writeWords } from '@mintplayer/music-model';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { fill } from './words';

/** A note and the voice it is in, by name: the song can change under it. */
interface Place {
  readonly track: string;
  readonly staff: number;
  readonly voice: number;
  readonly clip: string;
  readonly event: string;
}

const ALL = 'all';

/**
 * Writing the words of a song under its notes (docs/mintbeats_PRD.md D72). It goes by what the field holds and not by keys, so that it works the same with a
 * phone's keyboard, with accents of two keys, and with a text that is pasted: a space ends a word, a hyphen a syllable, and `_` holds one.
 */
@Component({
  selector: 'app-words-bar',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsSelectComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './words-bar.component.html',
  styleUrl: './words-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WordsBarComponent {
  protected readonly colors = Color;
  private readonly editor = inject(EditorService);
  private readonly store = inject(SongStore);
  private readonly language = inject(SparkLanguageService);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  protected readonly verse = this.editor.verse;
  /** The verses there are, and one more. */
  protected readonly verses = computed(() => {
    const last = Math.max(this.verse(), ...versesOf(this.store.song()));
    return Array.from({ length: Math.min(MAX_VERSES, last + 1) }, (_, i) => ({ value: `${i + 1}`, label: fill(this.language.t('app.words.verse'), { verse: i + 1 }) }));
  });
  protected readonly verseChosen = computed(() => `${this.verse()}`);
  /** For a clip that is played in more places: which verse is sung here. */
  protected readonly here = computed(() => {
    const linked = this.editor.linked();
    if (linked === null) return null;
    return `${this.store.song().tracks[linked.track]?.placements[linked.placement]?.verse ?? ALL}`;
  });
  protected readonly choices = computed(() => [{ value: ALL, label: this.language.t('app.words.all') }, ...this.verses()]);
  protected readonly left = signal(0);

  /** The one note that is selected. */
  private readonly place = computed<Place | null>(
    () => {
      const selection = this.editor.selection();
      if (selection === null || selection.events.size !== 1) return null;
      const [event] = selection.events;
      const note = this.store.song().tracks[selection.track]?.clips[selection.clip]?.events[event] as NoteEvent | undefined;
      return note === undefined ? null : { track: selection.track, staff: note.staff, voice: note.voice, clip: selection.clip, event };
    },
    { equal: (a, b) => a === b || (a !== null && b !== null && a.event === b.event && a.clip === b.clip && a.track === b.track) },
  );
  protected readonly hasPlace = computed(() => this.place() !== null);
  private readonly text = computed(() => {
    const place = this.place();
    const note = place === null ? undefined : (this.store.song().tracks[place.track]?.clips[place.clip]?.events[place.event] as NoteEvent | undefined);
    return note === undefined ? '' : (syllableOf(note, this.verse())?.text ?? '');
  });
  /** What the field held when it was last filled: only what the user changed is written. */
  private filled = '';
  private filledFor: Place | null = null;
  /** A hyphen or `_` has just led to this note, so a space right after it leads no further: as in a text that is pasted. */
  private hasGoneOn = false;

  constructor() {
    if (this.place() === null) this.editor.toSungNote();
    effect(() => {
      const place = this.place();
      const text = this.text();
      this.verse();
      const field = this.field().nativeElement;
      untracked(() => {
        // Somebody else's edit doesn't take away what is being typed here.
        if (this.filledFor === place && field.value !== this.filled) return;
        this.fillIn(text, place);
        if (place !== null) field.focus();
      });
    });
  }

  private fillIn(text: string, place: Place | null): void {
    const field = this.field().nativeElement;
    this.filled = text;
    this.filledFor = place;
    field.value = text;
    field.select();
  }

  private notesOf(song: Song, place: Place): { readonly notes: readonly Sung[]; readonly at: number } {
    const notes = sungNotes(song, place.track, place.staff, place.voice);
    return { notes, at: notes.findIndex((n) => n.event.id === place.event && n.clip === place.clip) };
  }

  /** To the note so many further on. False: there is none. */
  protected go(by: number): boolean {
    const place = this.place();
    if (place === null) return false;
    const { notes, at } = this.notesOf(this.store.song(), place);
    const next = notes[at + by] as Sung | undefined;
    if (at < 0 || next === undefined) return false;
    this.editor.goToNote(place.track, next);
    return true;
  }

  protected typed(event: Event): void {
    // A letter with an accent, or a word that a keyboard proposes, is not done yet.
    if ((event as InputEvent).isComposing) return;
    const place = this.place();
    const text = this.field().nativeElement.value;
    if (place === null) return;
    if (!/[\s\-_]/.test(text)) {
      this.hasGoneOn = false;
      return;
    }
    if (this.hasGoneOn && text.trim() === '') {
      this.hasGoneOn = false;
      this.fillIn(this.text(), place);
      return;
    }
    const verse = this.verse();
    const { notes, at } = this.notesOf(this.store.song(), place);
    if (at < 0) return;
    const { ops, next, left } = writeWords(this.store.song(), place.track, notes, at, verse, text);
    this.left.set(left);
    if (ops.length > 0) {
      void this.store.run('words', (song) => {
        const now = this.notesOf(song, place);
        return now.at < 0 ? [] : writeWords(song, place.track, now.notes, now.at, verse, text).ops;
      });
    }
    this.hasGoneOn = /[-_]$/.test(text);
    this.filled = text;
    // Only a space or a hyphen: past a note without words.
    if (!this.go(Math.max(1, next - at))) this.fillIn(this.text(), place);
  }

  /** Keeps what was typed; its word goes on as it did. */
  protected keep(): void {
    const place = this.filledFor;
    const text = this.field().nativeElement.value;
    if (place === null || text === this.filled) return;
    this.filled = text;
    const verse = this.verse();
    void this.store.run('words', (song) => setSyllable(song, place.track, place, verse, text));
  }

  protected pressed(event: KeyboardEvent): void {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const field = this.field().nativeElement;
    const isAll = field.selectionStart === 0 && field.selectionEnd === field.value.length;
    const at = field.selectionStart === field.selectionEnd ? field.selectionStart : null;
    const back = (event.key === 'ArrowLeft' && !event.shiftKey && (isAll || at === 0)) || (event.key === 'Backspace' && field.value === '');
    const on = (event.key === 'ArrowRight' && !event.shiftKey && (isAll || at === field.value.length)) || event.key === 'Enter';
    if (!back && !on) return;
    event.preventDefault();
    this.keep();
    this.go(back ? -1 : 1);
  }

  protected chooseVerse(verse: string | null): void {
    this.keep();
    this.verse.set(Number(verse ?? 1));
  }

  protected chooseHere(verse: string | null): void {
    const linked = this.editor.linked();
    if (linked !== null) void this.store.run('verse', (song) => setPlacedVerse(song, linked, verse === null || verse === ALL ? null : Number(verse)));
  }
}
