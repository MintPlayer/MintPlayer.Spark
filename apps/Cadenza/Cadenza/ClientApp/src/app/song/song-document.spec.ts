import type { NewId, Op, Song, VoiceRef } from '@mintplayer/music-model';
import {
  addTrack, barStart, deleteBars, enterNote, fraction, insertBars, moveSteps, partsOf, removeNotes, removeTrack, setKey, setTempo, SONG_PART, tracksOf,
} from '@mintplayer/music-model';
import { counter, random } from '@mintplayer/music-model/src/testing';
import { describe, expect, it } from 'vitest';
import type { RecordChange, SongChanges, SongContent, StoredTrack } from './song-content';
import { isSame, songOf } from './song-content';
import { SongDocument } from './song-document';

/** What the server does with content: it applies a save without reading the music (SongContentService). */
class Server {
  version = 0;
  head: unknown = null;
  readonly tracks = new Map<string, { track: unknown; records: Map<string, Omit<RecordChange, 'track'>> }>();
  readonly saves: SongChanges[] = [];

  content(): SongContent {
    const tracks: StoredTrack[] = [...this.tracks].map(([id, { track, records }]) => ({ id, track, records: [...records.values()] }));
    // What travels is JSON: nothing is shared.
    return structuredClone({ version: this.version, title: 'A song', role: 'Owner', head: this.head, tracks });
  }

  save(version: number, sent: SongChanges): number | null {
    if (version !== this.version) return null;
    const changes = structuredClone(sent);
    if (changes.head !== undefined) this.head = changes.head;
    for (const { id, value } of changes.tracks ?? []) {
      if (value === null) this.tracks.delete(id);
      else if (this.tracks.has(id)) this.tracks.get(id)!.track = value;
      else this.tracks.set(id, { track: value, records: new Map() });
    }
    for (const { track, ...record } of changes.records ?? []) {
      const owner = this.tracks.get(track);
      if (owner === undefined) continue;
      const key = `${record.kind}/${record.clip ?? ''}/${record.id}`;
      if (record.value === null) owner.records.delete(key);
      else owner.records.set(key, record);
    }
    this.saves.push(changes);
    return ++this.version;
  }
}

const PIANO = { name: 'Piano', instrument: 'gm:0', clefs: ['treble', 'bass'], transpose: 0, volume: 0.8, pan: 0, mute: false, solo: false } as const;

const voiceOf = (song: Song, track: string): VoiceRef => ({ track, clip: Object.keys(song.tracks[track].clips)[0], staff: 0, voice: 0 });

const note = (song: Song, track: string, at: number, newId: NewId, step = 0): readonly Op[] =>
  enterNote(song, voiceOf(song, track), { at: fraction(at, 4), length: fraction(1, 4), pitches: [{ step, alter: 0, octave: 4 }] }, newId);

/** Saves all that waits. */
function saveAll(server: Server, document: SongDocument): void {
  for (let batch = document.take(); batch !== null; batch = document.take()) {
    const version = server.save(batch.version, batch.changes);
    if (version === null) return document.saveFailed();
    document.saved(version);
  }
}

const catchUp = (server: Server, document: SongDocument): boolean => {
  while (document.version < server.version) if (!document.remote(document.version + 1, structuredClone(server.saves[document.version]))) return false;
  return true;
};

function openSong(tracks = 1): { readonly server: Server; readonly ann: SongDocument; readonly bob: SongDocument; readonly ids: readonly string[] } {
  const server = new Server();
  const ann = new SongDocument(server.content());
  const newId = counter('t');
  for (let i = 0; i < tracks; i++) ann.edit('addTrack', addTrack(ann.song, PIANO, newId));
  saveAll(server, ann);
  return { server, ann, bob: new SongDocument(server.content()), ids: tracksOf(ann.song).map((t) => t.id) };
}

describe('SongDocument', () => {
  it('stores what was made, so that somebody else opens the same song', () => {
    const { server, ann, ids } = openSong();
    ann.edit('note', note(ann.song, ids[0], 1, counter()));
    ann.edit('tempo', setTempo(ann.song, [0, 1], 72));
    saveAll(server, ann);

    expect(isSame(songOf(server.content()), ann.song)).toBe(true);
    expect(ann.isUnsaved).toBe(false);
  });

  it('saves nothing for what was undone', () => {
    const { server, ann, ids } = openSong();
    ann.edit('note', note(ann.song, ids[0], 1, counter()));
    ann.undo();

    expect(ann.take()).toBeNull();
    expect(server.version).toBe(1);
    expect(ann.isUnsaved).toBe(false);
  });

  it('says only what changed', () => {
    const { server, ann, ids } = openSong(2);
    ann.edit('note', note(ann.song, ids[0], 1, counter()));
    saveAll(server, ann);
    ann.edit('note', note(ann.song, ids[0], 2, counter('m')));

    const batch = ann.take()!;

    expect(batch.changes.records).toHaveLength(1);
    expect(Object.keys(batch.changes)).toEqual(['records']);
    expect(batch.parts).toEqual([ids[0]]);
  });

  it('inserting bars is a save of its own, and moves what somebody else has not saved yet', () => {
    const { server, ann, bob, ids } = openSong(2);
    ann.edit('note', note(ann.song, ids[0], 0, counter()));
    ann.edit('bars', insertBars(ann.song, 1, 1, counter('b')));
    bob.edit('note', note(bob.song, ids[1], 4, counter('b')));
    saveAll(server, ann);

    expect(server.saves.map((s) => s.bars !== undefined)).toEqual([false, false, true]);
    expect(catchUp(server, bob)).toBe(true);
    saveAll(server, bob);
    catchUp(server, ann);

    const events = Object.values(Object.values(ann.song.tracks[ids[1]].clips)[0].events);
    expect(events.map((e) => e.at)).toEqual([[2, 1]]);
    expect(isSame(ann.song, bob.song)).toBe(true);
  });

  it('does not undo bars in which somebody else wrote', () => {
    const { server, ann, bob, ids } = openSong(2);
    ann.edit('bars', insertBars(ann.song, 1, 1, counter('b')));
    saveAll(server, ann);
    catchUp(server, bob);
    bob.edit('note', note(bob.song, ids[1], 5, counter('b')));
    saveAll(server, bob);
    expect(ann.history.undoLabel).toBe('bars');

    catchUp(server, ann);

    expect(ann.history.undoLabel).toBe('addTrack');
    expect(isSame(ann.song, bob.song)).toBe(true);
  });

  it('undoes its own step after somebody inserted bars before it', () => {
    const { server, ann, bob, ids } = openSong(2);
    bob.edit('note', note(bob.song, ids[1], 4, counter('b')));
    saveAll(server, bob);
    catchUp(server, ann);
    ann.edit('bars', insertBars(ann.song, 0, 2, counter('b')));
    saveAll(server, ann);
    catchUp(server, bob);
    bob.undo();
    saveAll(server, bob);
    catchUp(server, ann);

    expect(Object.values(Object.values(ann.song.tracks[ids[1]].clips)[0].events)).toEqual([]);
    expect(isSame(songOf(server.content()), ann.song)).toBe(true);
  });

  it("takes a save as stored when somebody else's was made on it", () => {
    const { server, ann, bob, ids } = openSong(2);
    ann.edit('note', note(ann.song, ids[0], 0, counter()));
    const lost = ann.take()!;
    server.save(lost.version, lost.changes);
    catchUp(server, bob);
    bob.edit('note', note(bob.song, ids[1], 0, counter('b')));
    saveAll(server, bob);

    expect(ann.remote(3, server.saves[2])).toBe(true);

    expect(ann.version).toBe(3);
    expect(ann.isUnsaved).toBe(false);
    ann.saved(2);
    expect(isSame(ann.song, bob.song)).toBe(true);
  });

  it('refuses a save that can not go together with its own edits, and stays as it was', () => {
    const { server, ann, bob, ids } = openSong();
    ann.edit('remove', removeTrack(ann.song, ids[0]));
    saveAll(server, ann);
    bob.edit('note', note(bob.song, ids[0], 0, counter('b')));
    const before = bob.song;

    expect(bob.remote(2, server.saves[1])).toBe(false);
    expect(bob.song).toBe(before);
    expect(bob.version).toBe(1);
  });

  it('keeps unsaved edits over a load when nobody touched their part', () => {
    const { server, ann, bob, ids } = openSong(2);
    bob.edit('note', note(bob.song, ids[1], 0, counter('b')));
    ann.edit('note', note(ann.song, ids[0], 0, counter()));
    saveAll(server, ann);

    expect(bob.reload(server.content())).toBe(true);
    saveAll(server, bob);
    catchUp(server, ann);
    expect(isSame(ann.song, bob.song)).toBe(true);

    ann.edit('note', note(ann.song, ids[1], 1, counter('c')));
    saveAll(server, ann);
    bob.edit('note', note(bob.song, ids[1], 2, counter('d')));
    expect(bob.reload(server.content())).toBe(false);
  });

  it('refuses a save that is not music', () => {
    const { ann, ids } = openSong();

    expect(() => ann.remote(2, { records: [{ kind: 'event', track: ids[0], clip: 'x', id: 'e', value: { id: 'e', at: 'now' } }] })).toThrow();
    expect(ann.version).toBe(1);
  });

  // PRD S3: people who each edit their own parts, in any order of edits, saves, lost answers, news and undo.
  it.each(Array.from({ length: 40 }, (_, seed) => seed))('ends with the same song for everybody (seed %i)', (seed) => {
    const next = random(seed);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
    const { server, ann, bob } = openSong(4);
    const people = [ann, bob, new SongDocument(server.content())].map((document, i) => ({ document, newId: counter(`p${i}n`) }));
    const lost = new Set<SongDocument>();
    /** Who holds which part, as the server's leases: a part changes hands only with everything in it saved and known to the next one. */
    const holders = new Map<string, SongDocument>();

    const save = (document: SongDocument): void => {
      if (lost.has(document)) return;
      for (;;) {
        catchUp(server, document);
        const batch = document.take();
        if (batch === null) return;
        const version = server.save(batch.version, batch.changes)!;
        if (next() < 0.1) {
          // The answer got lost: the news says it.
          lost.add(document);
          return;
        }
        document.saved(version);
      }
    };
    const settle = (document: SongDocument): void => {
      // `findOut` of the session: its own save is among those after its version.
      if (lost.delete(document)) document.saved(document.version + 1);
      save(document);
      if (lost.has(document)) settle(document);
    };
    const hold = (document: SongDocument, parts: Iterable<string>): void => {
      for (const part of parts) {
        const holder = holders.get(part);
        if (holder !== undefined && holder !== document) settle(holder);
        holders.set(part, document);
      }
      settle(document);
      expect(catchUp(server, document)).toBe(true);
    };

    const commands: ((song: Song, newId: NewId) => readonly Op[])[] = [
      (song, newId) => note(song, pick(tracksOf(song)).id, Math.floor(next() * song.bars * 4), newId, Math.floor(next() * 7)),
      (song, newId) => note(song, pick(tracksOf(song)).id, Math.floor(next() * song.bars * 4), newId, Math.floor(next() * 7)),
      (song) => {
        const ref = voiceOf(song, pick(tracksOf(song)).id);
        const events = Object.keys(song.tracks[ref.track].clips[ref.clip].events).filter(() => next() < 0.5);
        const selection = { ...ref, events: new Set(events) };
        return next() < 0.5 ? removeNotes(song, selection) : moveSteps(song, selection, 1);
      },
      (song, newId) => insertBars(song, Math.floor(next() * song.bars), 1, newId),
      (song, newId) => (song.bars > 3 ? deleteBars(song, Math.floor(next() * (song.bars - 1)), 1, newId) : []),
      (song) => setTempo(song, barStart(song, Math.floor(next() * song.bars)), 60 + Math.floor(next() * 100)),
      (song) => setKey(song, { bar: Math.floor(next() * song.bars), fifths: Math.floor(next() * 5) - 2, mode: 'major' }),
      (song, newId) => (tracksOf(song).length < 6 ? addTrack(song, PIANO, newId) : []),
      (song) => (tracksOf(song).length > 2 ? removeTrack(song, pick(tracksOf(song)).id) : []),
    ];

    for (let i = 0; i < 80; i++) {
      const { document, newId } = pick(people);
      const what = next();
      if (what < 0.55) {
        const command = pick(commands);
        // Taking parts brings this person up to date, so the command is made on what they then see.
        const before = command(document.song, newId);
        hold(document, new Set([...partsOf(document.song, before), SONG_PART, ...Object.keys(document.song.tracks)]));
        document.edit('edit', command(document.song, newId));
      } else if (what < 0.7) {
        hold(document, [SONG_PART, ...Object.keys(document.song.tracks)]);
        if (next() < 0.7) document.undo();
        else document.redo();
      } else if (what < 0.9) save(document);
      else if (!lost.has(document)) expect(catchUp(server, document)).toBe(true);
    }
    for (const { document } of people) settle(document);
    for (const { document } of people) catchUp(server, document);

    const stored = songOf(server.content());
    for (const { document } of people) {
      expect(document.isUnsaved).toBe(false);
      expect(isSame(document.song, stored)).toBe(true);
    }
  });

  it.each(Array.from({ length: 40 }, (_, seed) => seed))('goes on with own tracks while the others save (seed %i)', (seed) => {
    const next = random(1000 + seed);
    const { server, bob, ids } = openSong(2);
    // Not the one who made the tracks: undoing that takes the other's track, for which the server asks its lease.
    const ann = new SongDocument(server.content());
    const people = [ann, bob].map((document, i) => ({ document, track: ids[i], newId: counter(`p${i}n`) }));

    for (let i = 0; i < 60; i++) {
      const { document, track, newId } = people[Math.floor(next() * 2)];
      const what = next();
      if (what < 0.6) document.edit('note', note(document.song, track, Math.floor(next() * 60), newId, Math.floor(next() * 7)));
      else if (what < 0.7) document.undo();
      else {
        // No turns here: the news comes while edits wait.
        expect(catchUp(server, document)).toBe(true);
        if (what < 0.9) saveAll(server, document);
      }
    }
    for (const { document } of [...people, ...people]) {
      expect(catchUp(server, document)).toBe(true);
      saveAll(server, document);
    }
    for (const { document } of people) catchUp(server, document);

    expect(isSame(ann.song, bob.song)).toBe(true);
    expect(isSame(songOf(server.content()), ann.song)).toBe(true);
  });
});
