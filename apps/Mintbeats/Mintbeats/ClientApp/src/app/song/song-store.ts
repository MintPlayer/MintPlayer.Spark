import { HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, effect, inject, Injectable, Injector, runInInjectionContext, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import type { NewId, Op, Song } from '@mintplayer/music-model';
import { emptySong, partsOf, SONG_PART, tracksOf } from '@mintplayer/music-model';
import { SPARK_AUTH_CONFIG } from '@mintplayer/ng-spark/auth/models';
import type { CoEditSessionHost, PartsNews } from '@mintplayer/ng-spark/co-editing';
import type { SongRole } from './song-content';
import { SongDocument } from './song-document';
import { SongSession, type SongSave } from './song-session';

// The open song for the page: it loads it, makes the user's edits once the parts they are in are this tab's, saves, and shows the others' edits
// (docs/mintbeats_PRD.md D6, D7, D36-D39).

export type SongStatus = 'loading' | 'ready' | 'missing' | 'failed';

/** Why a command was not done: somebody else has this part, or the song could not be brought up to date in time. */
export interface Refusal {
  readonly part: string;
  readonly name: string | null;
}

interface Command {
  /** The edits, made on the song as it then is. */
  plan(document: SongDocument): readonly Op[] | null;
  make(document: SongDocument, ops: readonly Op[]): void;
}

/** A track that was not edited for this long is free for somebody else. */
const IDLE_MS = 60_000;
const REACH_MS = 10_000;
/** What is unsaved when the page is left is tried this many times more, 5 s apart, not counting the time at the sign-in page. */
const LAST_TRIES = 12;

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** A name for a new record: 60 random bits, which is plenty within one song. */
export const newId: NewId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => ALPHABET[byte % 32]).join('');

@Injectable()
export class SongStore {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly signInUrl = inject(SPARK_AUTH_CONFIG).loginUrl;

  readonly status = signal<SongStatus>('loading');
  readonly title = signal('');
  readonly role = signal<SongRole>('Viewer');
  readonly song = signal<Song>(emptySong());
  /** The track the user works in. */
  readonly active = signal<string | null>(null);
  readonly undoLabel = signal<string | null>(null);
  readonly redoLabel = signal<string | null>(null);
  readonly refusal = signal<Refusal | null>(null);
  /** Nobody saved anything in it yet. */
  readonly isNew = signal(false);
  private readonly session = signal<SongSession | null>(null);

  readonly mayEdit = computed(() => this.status() === 'ready' && this.role() !== 'Viewer');
  readonly isOwner = computed(() => this.role() === 'Owner');
  readonly save = computed(() => this.session()?.save() ?? 'saved');
  readonly isOutdated = computed(() => this.session()?.isOutdated() ?? false);
  readonly hears = computed(() => this.session()?.hears() ?? true);
  /** Whether the active track is this tab's, somebody else's, or asked of them. */
  readonly lease = computed(() => this.session()?.lease() ?? 'pending');
  /** Who else edits which track. */
  readonly elsewhere = computed<ReadonlyMap<string, string>>(() => {
    const session = this.session();
    return new Map([...(session?.elsewhere() ?? [])].map((part) => [part, session?.holders().get(part) ?? '']));
  });
  /** Somebody asks for the track this user works in. */
  readonly handOverRequest = computed(() => this.session()?.handOverRequest() ?? null);

  private document: SongDocument | null = null;
  private key = '';
  /** Counts the songs that were opened, so that what belongs to an earlier one stops. */
  private opened = 0;
  private readonly held = new Set<string>();
  /** The version from which the parts this tab got may be edited. */
  private needed = 0;
  private borrowed: readonly string[] = [];
  private commands: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private readonly beforeUnload = (event: BeforeUnloadEvent): void => {
    if (this.save() !== 'saved') event.preventDefault();
  };

  constructor() {
    // Another tab's save can't be told any more, and there is nothing here to lose.
    effect(() => {
      if ((this.session()?.restored() ?? 0) > 0) untracked(() => void this.open(this.key));
    });
    addEventListener('beforeunload', this.beforeUnload);
    inject(DestroyRef).onDestroy(() => {
      removeEventListener('beforeunload', this.beforeUnload);
      this.close();
    });
  }

  /** Opens a song, also the one that is open: then what is unsaved is given up. */
  async open(key: string): Promise<void> {
    this.close(key === this.key);
    const opened = this.opened;
    this.key = key;
    // The page stays as it is while the same song is loaded again.
    if (this.document === null) this.status.set('loading');
    const probe = this.makeSession(key, false);
    try {
      const content = await probe.load();
      if (opened !== this.opened) return;
      const document = new SongDocument(content);
      this.document = document;
      this.title.set(content.title);
      this.isNew.set(content.version === 0);
      this.role.set(content.role);
      const session = this.makeSession(key, content.role !== 'Viewer');
      this.refusal.set(null);
      this.show();
      session.start({ version: document.version, parts: document.parts, inView: this.active() ?? SONG_PART }, this.hostOf(session, document));
      this.session.set(session);
      this.status.set('ready');
    } catch (error) {
      if (opened !== this.opened) return;
      this.document = null;
      const isMissing = error instanceof HttpErrorResponse && [401, 403, 404].includes(error.status);
      if (!isMissing) console.error('The song could not be opened:', error);
      this.status.set(isMissing ? 'missing' : 'failed');
    }
  }

  private makeSession(key: string, mayHold: boolean): SongSession {
    return runInInjectionContext(this.injector, () => new SongSession(key, mayHold));
  }

  /** `keep` leaves what is on the page there. */
  private close(keep = false): void {
    this.opened++;
    const session = this.session();
    this.session.set(null);
    for (const timer of this.idle.values()) clearTimeout(timer);
    this.idle.clear();
    this.held.clear();
    this.needed = 0;
    this.notify();
    if (session === null) return;
    // To the same song anew: its edits can't be saved any more. Else the last ones are, after the page has gone.
    if (keep) session.stop();
    else void finish(session, () => this.router.url.startsWith(this.signInUrl));
    if (!keep) this.document = null;
  }

  private hostOf(session: SongSession, document: SongDocument): CoEditSessionHost<SongSave> {
    return {
      takeSave: () => void session.send(document.take(), document.isUnsaved),
      saved: (version) => {
        document.saved(version);
        this.notify();
      },
      saveFailed: () => document.saveFailed(),
      remote: ({ version, changes }) => {
        try {
          if (!document.remote(version, changes)) session.conflict();
        } catch (error) {
          console.error('Somebody else\'s save could not be shown:', error);
          void session.behind();
        }
        this.changed(session, document);
      },
      parts: (news) => this.partsChanged(news),
      borrowed: ({ held }) => (this.borrowed = held),
      rebase: async () => {
        const kept = document.reload(await session.load());
        this.changed(session, document);
        return kept ? document.version : null;
      },
      // As a viewer, or not at all.
      accessLost: () => {
        if (this.document === document) void this.open(this.key);
      },
    };
  }

  private partsChanged({ held, lost, version }: PartsNews): void {
    for (const part of lost) this.held.delete(part);
    for (const part of held) {
      if (this.held.has(part)) continue;
      this.held.add(part);
      this.touch(part);
    }
    this.needed = Math.max(this.needed, version ?? 0);
    this.notify();
  }

  /** The song is not what it was. */
  private changed(session: SongSession, document: SongDocument): void {
    if (this.document !== document) return;
    session.partsAre(document.parts);
    for (const part of this.held) if (!document.parts.includes(part)) this.held.delete(part);
    this.show();
    this.notify();
  }

  private show(): void {
    const document = this.document;
    if (document === null) return;
    this.song.set(document.song);
    this.undoLabel.set(document.history.undoLabel);
    this.redoLabel.set(document.history.redoLabel);
    const active = this.active();
    if (active === null || !Object.hasOwn(document.song.tracks, active)) this.activate(tracksOf(document.song)[0]?.id ?? null);
  }

  activate(track: string | null): void {
    if (this.active() === track) return;
    this.active.set(track);
    this.refusal.set(null);
    this.session()?.show(track ?? SONG_PART, [track ?? SONG_PART]);
  }

  /** Does something to the song, once its parts are this tab's. False: it changed nothing, or was refused. `done` is called as soon as it is made. */
  run(label: string, make: (song: Song, newId: NewId) => readonly Op[], done?: () => void): Promise<boolean> {
    return this.command({
      plan: (document) => make(document.song, newId),
      make: (document, ops) => {
        document.edit(label, ops);
        done?.();
      },
    });
  }

  undo(): Promise<boolean> {
    return this.command({ plan: (document) => document.history.undo, make: (document) => document.undo() });
  }

  redo(): Promise<boolean> {
    return this.command({ plan: (document) => document.history.redo, make: (document) => document.redo() });
  }

  private command(command: Command): Promise<boolean> {
    const session = this.session();
    const document = this.document;
    if (session === null || document === null || !this.mayEdit()) return Promise.resolve(false);
    if (this.queued === 0 && document.version >= this.needed) {
      const ops = command.plan(document);
      if (ops === null || ops.length === 0) return Promise.resolve(false);
      if (this.missing(document, ops).length === 0) {
        this.carryOut(session, document, command, ops);
        return Promise.resolve(true);
      }
    }
    // One after the other: a second note may need the track that the first one waits for.
    this.queued++;
    const done = this.commands
      .then(() => this.whenReady(session, document, command))
      .catch((error: unknown) => {
        console.error('A command failed:', error);
        return false;
      })
      .finally(() => this.queued--);
    this.commands = done;
    return done;
  }

  /** The parts these edits need that this tab doesn't hold. A track that they make is nobody's yet. */
  private missing(document: SongDocument, ops: readonly Op[]): readonly string[] {
    return [...partsOf(document.song, ops)].filter((part) => !this.held.has(part) && document.parts.includes(part));
  }

  private async whenReady(session: SongSession, document: SongDocument, command: Command): Promise<boolean> {
    let borrows = false;
    try {
      // What somebody else did meanwhile may make it need another part.
      for (let tries = 0; tries < 4; tries++) {
        if (!(await this.reached(document))) return this.refuse(this.active() ?? SONG_PART);
        const ops = command.plan(document);
        if (ops === null || ops.length === 0) return false;
        const missing = this.missing(document, ops);
        if (missing.length === 0) {
          this.carryOut(session, document, command, ops);
          return true;
        }
        const parts = [...partsOf(document.song, ops)].filter((part) => document.parts.includes(part));
        if (parts.includes(SONG_PART)) {
          // What all tracks share is nobody's for long: whoever holds a part lends it for this command, without being asked.
          borrows = true;
          this.borrowed = [];
          await session.borrow(parts);
          if (this.document !== document) return false;
          if (this.borrowed.length === 0) return this.refuse(missing.find((part) => this.elsewhere().has(part)) ?? missing[0]);
        } else {
          for (const part of missing) {
            const has = await session.claim(part);
            if (this.document !== document) return false;
            if (!has) return this.refuse(part);
          }
        }
      }
      return this.refuse(SONG_PART);
    } finally {
      if (borrows) session.commandDone();
    }
  }

  private carryOut(session: SongSession, document: SongDocument, command: Command, ops: readonly Op[]): void {
    const before = new Set(document.parts);
    const parts = partsOf(document.song, ops);
    command.make(document, ops);
    const made = document.parts.filter((part) => !before.has(part));
    for (const part of made) this.held.add(part);
    if (made.length > 0) session.made(made);
    this.refusal.set(null);
    this.changed(session, document);
    for (const part of parts) this.touch(part);
    session.edited(document.isUnsaved);
  }

  private refuse(part: string): false {
    this.refusal.set({ part, name: this.elsewhere().get(part) || null });
    return false;
  }

  /** Waits until everything that was saved in the parts this tab got is here. */
  private async reached(document: SongDocument): Promise<boolean> {
    const until = Date.now() + REACH_MS;
    while (this.document === document && document.version < this.needed) {
      const left = until - Date.now();
      if (left <= 0) return false;
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          this.listeners.delete(done);
          resolve();
        };
        const timer = setTimeout(done, left);
        this.listeners.add(done);
      });
    }
    return this.document === document;
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** The user edited this part: it stays this tab's for a while. */
  private touch(part: string): void {
    clearTimeout(this.idle.get(part));
    if (part === SONG_PART) return;
    this.idle.set(
      part,
      setTimeout(() => {
        this.idle.delete(part);
        if (this.held.has(part)) void this.session()?.release([part]);
      }, IDLE_MS),
    );
  }

  /** Asks whoever has the active track for it. The owner of the song may take it. */
  ask(force = false): void {
    this.refusal.set(null);
    this.session()?.askToEdit({ force });
  }

  handOver(): void {
    this.session()?.handOver();
  }

  keepEditing(): void {
    this.session()?.keepEditing();
  }

  saveNow(): void {
    this.session()?.saveNow();
  }

  /** Whether all edits are stored, after trying to: before something that works with what the server has. */
  whenSaved(): Promise<boolean> {
    return this.session()?.whenSaved() ?? Promise.resolve(true);
  }
}

/**
 * Saves what is left of a song whose page has gone, and lets it go. When the sign-in ended, the page went to the sign-in page by itself:
 * the last edits wait there as long as the user does (docs/sign_in_sessions_PRD.md D9, S4).
 */
async function finish(session: SongSession, signingIn: () => boolean): Promise<void> {
  for (let tries = 0; tries < LAST_TRIES; tries += signingIn() ? 0 : 1) {
    if ((await session.whenSaved()) || session.save() === 'conflict' || session.accessLost()) break;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  session.stop();
}
