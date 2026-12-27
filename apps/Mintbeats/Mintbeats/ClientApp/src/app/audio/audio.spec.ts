import { TestBed } from '@angular/core/testing';
import type { ClipAudio } from '@mintplayer/music-model';
import { apply, audioFiles, changeTrack, emptySong, placeAudio, sampleInstrument, sampleOf, tracksOf } from '@mintplayer/music-model';
import { counter, songWithTracks } from '@mintplayer/music-model/src/testing';
import { describe, expect, it, vi } from 'vitest';
import { planImport } from '../files/song-files';
import { changesBetween, songOf } from '../song/song-content';
import { placeIn } from './audio-dialog.component';
import { RecordingFiles } from './recording-files';

const audio: ClipAudio = { file: 'a'.repeat(64), name: 'Voice', seconds: 3, start: 0.5, volume: 1 };

describe('a recording in a song', () => {
  it('is in what is saved, and comes back', () => {
    const { song, voices } = songWithTracks(1, 4);
    const next = apply(song, placeAudio(song, voices[0].track, [1, 1], audio, counter('r')));

    const { head, tracks = [], records = [] } = changesBetween(emptySong(), next);
    const stored = tracks.map(({ id, value }) => ({ id, track: value, records: records.filter((r) => r.track === id) }));
    const back = songOf({ head: head ?? null, tracks: structuredClone(stored) });

    expect(back).toEqual(next);
    expect(changesBetween(next, back)).toEqual({});
  });

  it('comes along when a song is imported', () => {
    const { song, voices } = songWithTracks(1, 4);
    const imported = apply(song, placeAudio(song, voices[0].track, [1, 1], audio, counter('r')));
    const plan = planImport(emptySong(), imported, counter('n'));
    const made = 'ops' in plan ? apply(emptySong(), plan.ops) : emptySong();

    expect(tracksOf(made).flatMap((t) => Object.values(t.clips)).filter((c) => c.audio !== undefined).map((c) => c.audio)).toEqual([audio]);
  });

  it('gets a track of its own, with nothing else in it', () => {
    const { song } = songWithTracks(1, 4);
    const next = apply(song, placeIn(song, '', audio, 2, counter('r')));
    const track = tracksOf(next)[1];

    expect(track.name).toBe('Voice');
    expect(Object.values(track.clips).map((c) => c.audio)).toEqual([audio]);
    expect(Object.values(track.placements).map((p) => p.at)).toEqual([[2, 1]]);
    expect(tracksOf(next)[0]).toBe(tracksOf(song)[0]);
  });
});

describe('a recording as an instrument', () => {
  it('is a file of the song, and comes back from the server', () => {
    const { song, voices } = songWithTracks(1, 4);
    const next = apply(song, changeTrack(song, voices[0].track, { instrument: sampleInstrument(audio.file, 60) }));

    expect([...audioFiles(next)]).toEqual([audio.file]);
    const { head, tracks = [], records = [] } = changesBetween(emptySong(), next);
    expect(songOf({ head: head ?? null, tracks: tracks.map(({ id, value }) => ({ id, track: value, records })) })).toEqual(next);
  });

  it('is told from the instruments of the bank', () => {
    expect(sampleOf(sampleInstrument(audio.file, 48))).toEqual({ file: audio.file, key: 48 });
    expect(sampleOf('gm:0')).toBeNull();
    expect(sampleOf(`sample:${audio.file}:128`)).toBeNull();
    expect(sampleOf('sample:../../etc:60')).toBeNull();
  });
});

describe('RecordingFiles', () => {
  it('asks under the address of the song, and again after a failure', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));
    try {
      const files = TestBed.configureTestingModule({ providers: [RecordingFiles] }).inject(RecordingFiles);
      await expect(files.load(audio.file, 48_000)).rejects.toThrow();
      expect(fetched).not.toHaveBeenCalled();
      files.setAddress('/api/songs/abc');
      await expect(files.load(audio.file, 48_000)).rejects.toThrow('404');
      await expect(files.load(audio.file, 48_000)).rejects.toThrow('404');
      expect(fetched.mock.calls.map(([url]) => url)).toEqual(Array(2).fill(`/api/songs/abc/audio/${audio.file}`));
    } finally {
      fetched.mockRestore();
    }
  });
});
