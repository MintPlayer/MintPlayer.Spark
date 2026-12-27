import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { SampleSet } from '@mintplayer/music-bank';
import workletUrl from '@mintplayer/music-engine/worklet' with { loader: 'file' };
import type { LoadRecording } from '@mintplayer/music-engine';
import type { Grid, ReadResult, Report } from '@mintplayer/music-formats';
import type { Song } from '@mintplayer/music-model';
import { tracksOf } from '@mintplayer/music-model';
import type { PersistentObject } from '@mintplayer/ng-spark/models';
import { SparkService } from '@mintplayer/ng-spark/services';
import { instrumentLoader, variantHere } from '../editor/player.service';
import type { SongStore } from '../song/song-store';
import {
  abcFile, EXPORTS, fileName, isSound, mp3About, ORIGIN_ATTRIBUTES, partOf, planImport, trackFragment,
  type ExportFormat, type ImportRefusalCode, type Mp3Request, type Origin, type SoundFormat,
} from './song-files';

// The files of the open song (docs/mintbeats_PRD.md D5, D21, D25-D27): reading in a worker, adding what was read to the song, recording where it
// came from, and writing the song out. Nothing here fetches an address that a user typed (D28).

export type ImportOutcome =
  | { readonly state: 'done' }
  /** Somebody else is writing in a part that is needed, or the song can't be edited now. */
  | { readonly state: 'busy' }
  | { readonly state: 'refused'; readonly code: ImportRefusalCode; readonly limit: number };

export interface ExportAbout {
  readonly title: string;
  readonly origin: Origin;
  readonly credits: readonly string[];
  /** Where the song's recordings come from. */
  readonly loadRecording: LoadRecording;
}

export interface ExportedFile {
  readonly blob: Blob;
  readonly name: string;
  /** What the file could not hold; null when the writer doesn't say. */
  readonly report: { readonly left: Report['left'] | { readonly characters?: number } } | null;
}

/** An eighth of a WAV file. The measurements at this rate are in docs/mintbeats_PRD.md, S13. */
const MP3_KBITS = 192;

function mp3InWorker(request: Mp3Request): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mp3.worker', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer>>) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(`The MP3 could not be made: ${event.message}`));
    };
    worker.postMessage(request);
  });
}

const EMPTY_ORIGIN: Origin = { source: '', url: '', licence: '', composer: '', arranger: '', date: '', declaration: '' };

@Injectable({ providedIn: 'root' })
export class SongFilesService {
  private readonly spark = inject(SparkService);

  /** A chosen or dropped file, or pasted ABC text, as a song. It throws a FormatError. */
  async read(input: File | string, grid?: Grid): Promise<ReadResult> {
    const { FormatError, LIMITS, readInWorker } = await import('@mintplayer/music-formats');
    // The largest a file of any format may be; the reader has the limit of each.
    if (typeof input !== 'string' && input.size > LIMITS.xmlBytes) throw new FormatError('limit', 'xmlBytes');
    const request =
      typeof input === 'string'
        ? { input, options: { format: 'abc' as const } }
        : { input: new Uint8Array(await input.arrayBuffer()), options: { name: input.name, grid } };
    return readInWorker(() => new Worker(new URL('./import.worker', import.meta.url), { type: 'module' }), request);
  }

  /** Adds an imported song to the open one, as one step to undo. */
  async importInto(store: SongStore, imported: Song, label: string): Promise<ImportOutcome> {
    let refused: ImportOutcome | null = null;
    const made = await store.run(label, (song, newId) => {
      // It is planned again when the song changed meanwhile.
      const plan = planImport(song, imported, newId);
      refused = 'refusal' in plan ? { state: 'refused', ...plan.refusal } : null;
      return 'ops' in plan ? plan.ops : [];
    });
    return refused ?? { state: made ? 'done' : 'busy' };
  }

  /** What the song's own page says about where it came from. */
  async loadOrigin(songId: string): Promise<Origin> {
    const po = await this.spark.get('Song', songId);
    const value = (name: string): string => {
      const found = po.attributes.find((a) => a.name === name)?.value;
      return typeof found === 'string' ? found : '';
    };
    const entries = Object.entries(ORIGIN_ATTRIBUTES).map(([field, name]) => [field, value(name)]);
    const origin = { ...EMPTY_ORIGIN, ...(Object.fromEntries(entries) as Partial<Origin>) };
    return { ...origin, date: origin.date.slice(0, 10) };
  }

  /** Writes the origin on the Song. What was left empty keeps what is there. Call it after the song's content is saved: that changes the Song too. */
  async saveOrigin(songId: string, origin: Origin): Promise<void> {
    for (let tries = 0; ; tries++) {
      const po: PersistentObject = await this.spark.get('Song', songId);
      const values = new Map(
        (Object.entries(ORIGIN_ATTRIBUTES) as [keyof Origin, string][])
          .filter(([field]) => origin[field].trim() !== '')
          .map(([field, name]) => [name, origin[field].trim()]),
      );
      if (values.size === 0) return;
      const attributes = po.attributes.map((a) => (values.has(a.name) ? { ...a, value: values.get(a.name), isValueChanged: true } : a));
      try {
        await this.spark.update('Song', songId, { ...po, attributes });
        return;
      } catch (error) {
        // Somebody's save came in between.
        if (tries > 0 || !(error instanceof HttpErrorResponse && error.status === 409)) throw error;
      }
    }
  }

  /** The sample sets of the song's instruments, for the credits (D24). */
  async creditSets(song: Song): Promise<readonly SampleSet[]> {
    const { creditsFor } = await import('@mintplayer/music-bank');
    return creditsFor(tracksOf(song).map((track) => track.instrument));
  }

  async creditLines(song: Song): Promise<readonly string[]> {
    const { creditLine } = await import('@mintplayer/music-bank');
    return (await this.creditSets(song)).map(creditLine);
  }

  /** The song as a file. `track` is for ABC, which holds one, and for the PDF of one part. Null when ABC can't say what the track says. */
  async export(song: Song, format: ExportFormat, about: ExportAbout, track?: string): Promise<ExportedFile | null> {
    const file = (content: BlobPart, report: ExportedFile['report'] = null): ExportedFile => ({
      blob: new Blob([content], { type: EXPORTS[format].type }),
      name: fileName(about.title, format),
      report,
    });
    if (isSound(format)) return file(await this.sound(song, format, about));

    if (format === 'pdf') {
      const { blob, missing } = await this.print(partOf(song, track), about);
      return file(blob, { left: missing > 0 ? { characters: missing } : {} });
    }

    const { writeAbc, writeMidi, writeMusicXml } = await import('@mintplayer/music-formats');
    if (format === 'abc') {
      const chosen = tracksOf(song).find((t) => t.id === track) ?? tracksOf(song)[0];
      const fragment = chosen === undefined ? null : trackFragment(chosen);
      const text = fragment === null ? null : writeAbc(fragment, { meter: song.meters[0], key: song.keys[0] });
      if (text === null) return null;
      const comments = [about.origin.licence, ...about.credits].filter((line) => line !== '');
      return file(abcFile(text, { title: about.title, composer: about.origin.composer, bpm: song.tempos[0].bpm, comments }));
    }

    const metadata = {
      title: about.title,
      composer: about.origin.composer || undefined,
      arranger: about.origin.arranger || undefined,
      source: about.origin.source || undefined,
      rights: [about.origin.licence, ...about.credits].filter((line) => line !== '').join('; ') || undefined,
    };
    if (format === 'midi') {
      const { bytes, report } = writeMidi(song, metadata);
      return file(bytes as Uint8Array<ArrayBuffer>, report);
    }
    const { text, report } = writeMusicXml(song, metadata);
    return file(text, report);
  }

  /** The score on paper (S12). */
  private async print(song: Song, about: ExportAbout): Promise<{ readonly blob: Blob; readonly missing: number }> {
    const read = async (name: string): Promise<Uint8Array> => {
      const response = await fetch(new URL(`fonts/print/${name}.ttf`, document.baseURI));
      if (!response.ok) throw new Error(`The font ${name} could not be read: ${response.status}.`);
      return new Uint8Array(await response.arrayBuffer());
    };
    const [{ printSong }, { loadMusicFont }, music, regular, bold, italic] = await Promise.all([
      import('@mintplayer/music-print'), import('@mintplayer/music-notation'),
      read('mintplayer-score'), read('LiberationSerif-Regular'), read('LiberationSerif-Bold'), read('LiberationSerif-Italic'),
    ]);
    // The engraver measures with the font of the page.
    await loadMusicFont(new URL('fonts/bravura.woff2', document.baseURI).href);
    const { composer, arranger, source, licence } = about.origin;
    return printSong(song, { title: about.title, composer, arranger, rights: [source, licence].filter((text) => text !== '').join(' · ') }, { music, regular, bold, italic });
  }

  /** The song as it sounds (D21). It rejects when an instrument or a recording can't be loaded: no part is silently missing. */
  private async sound(song: Song, format: SoundFormat, about: ExportAbout): Promise<BlobPart> {
    const { atFileLevel, encodeOpus, renderSong, SONG_BITRATE, wavOf } = await import('@mintplayer/music-engine');
    const buffer = await renderSong(song, { workletUrl, loadInstrument: instrumentLoader(variantHere(), about.loadRecording), loadRecording: about.loadRecording });
    if (format === 'wav') return wavOf(buffer);
    const channels = atFileLevel(buffer);
    if (format === 'opus') return encodeOpus(channels, buffer.sampleRate, SONG_BITRATE);
    const said = mp3About(about.title, about.origin.composer, [about.origin.licence, ...about.credits]);
    return mp3InWorker({ channels, sampleRate: buffer.sampleRate, kbits: MP3_KBITS, about: said });
  }

  download({ blob, name }: ExportedFile): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    // Some browsers read the file after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
