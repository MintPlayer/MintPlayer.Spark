import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { Song } from '@mintplayer/music-model';
import { emptySong, NO_AUTOMATION, NO_EFFECTS } from '@mintplayer/music-model';
import { BehaviorSubject } from 'rxjs';
import { ScoreComponent } from '../../score/score.component';
import { barOf, SongPlayerComponent, withListening } from '../../player/song-player.component';
import PlayComponent, { songKey } from './play.component';

/** The staff draws with a music font and a canvas, which this environment has not. */
@Component({ selector: 'app-score', template: '' })
class ScoreStub {
  readonly song = input.required<Song>();
  readonly playhead = input<number | null>(null);
  readonly sounding = input<ReadonlySet<string>>(new Set());
  readonly sung = input<ReadonlySet<string>>(new Set());
  readonly zoom = input(1);
  readonly barsPerLine = input<number | null>(null);
  readonly tapped = output<unknown>();
}

const track = {
  id: 't1', order: 0, name: 'Tune', instrument: 'gm:73', clefs: ['treble'], transpose: 0, volume: 0.8, pan: 0, effects: NO_EFFECTS, automation: NO_AUTOMATION, synth: null, tab: null, mute: false, solo: false,
} as const;

describe('songKey', () => {
  it('takes the key out of the id a link carries', () => {
    expect(songKey('songs/abc-1')).toBe('abc-1');
    expect(songKey('Songs/abc-1')).toBe('abc-1');
    expect(songKey('abc-1')).toBe('abc-1');
    expect(songKey(null)).toBeNull();
  });
});

describe('withListening', () => {
  const song: Song = { ...emptySong(4), tracks: { t1: { ...track, clips: {}, placements: {} } } };

  it('changes what the listener hears and leaves the song as it is', () => {
    const heard = withListening(song, new Map([['t1', { mute: true, volume: 0.25 }]]));
    expect(heard.tracks['t1']).toMatchObject({ mute: true, solo: false, volume: 0.25 });
    expect(song.tracks['t1'].mute).toBe(false);
  });

  it('is the song itself when nothing was changed', () => {
    expect(withListening(song, new Map())).toBe(song);
  });
});

describe('barOf', () => {
  it('counts bars of the song and stops at the last one', () => {
    const song = emptySong(3);
    expect(barOf(song, 0)).toBe(0);
    expect(barOf(song, 0.99)).toBe(0);
    expect(barOf(song, 1)).toBe(1);
    expect(barOf(song, 9)).toBe(2);
  });
});

describe('PlayComponent', () => {
  function create() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: new BehaviorSubject(convertToParamMap({ type: 'song', token: 'tok' })),
            queryParamMap: new BehaviorSubject(convertToParamMap({ id: 'songs/abc' })),
          },
        },
      ],
    });
    TestBed.overrideComponent(SongPlayerComponent, { remove: { imports: [ScoreComponent] }, add: { imports: [ScoreStub] } });
    const fixture = TestBed.createComponent(PlayComponent);
    const http = TestBed.inject(HttpTestingController);
    TestBed.tick();
    // The language service's own requests: a request that waits keeps the page from being stable.
    for (const request of http.match((r) => r.url.startsWith('/spark/'))) {
      request.flush(request.request.url.endsWith('/culture') ? { languages: {}, defaultLanguage: 'en' } : {});
    }
    return { fixture, http };
  }

  const answer = {
    title: 'Scale exercise',
    composer: 'A composer',
    arranger: null,
    originSource: null,
    originUrl: 'javascript:alert(1)',
    originLicence: null,
    head: null,
    tracks: [{ id: 't1', track, records: [] }],
  };

  it('shows the song behind the link and never links to an address that is not on the web', async () => {
    const { fixture, http } = create();
    http.expectOne('/api/play/abc/tok').flush(answer);
    await fixture.whenStable();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('h1')?.textContent).toContain('Scale exercise');
    expect(page.querySelector('[data-play-start]')).not.toBeNull();
    expect(page.querySelector('a[href^="javascript"]')).toBeNull();
    expect(page.textContent).toContain('Tune');
  });

  it('says so when the link does not work', async () => {
    const { fixture, http } = create();
    http.expectOne('/api/play/abc/tok').flush(null, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.textContent).toContain('app.playNotFound');
    expect(page.querySelector('[data-play-start]')).toBeNull();
  });
});
