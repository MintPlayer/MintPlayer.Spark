import { Injectable, signal } from '@angular/core';
import { type LoadRecording, peaksOf } from '@mintplayer/music-engine';

/** Enough for a wave on the screen, and a third of the memory. */
const PEAK_RATE = 16_000;

/**
 * The recordings of the song a page shows (docs/mintbeats_PRD.md D57): where they are, as sound for the engine, and as waves to draw. The page that
 * provides the PlayerService provides one, and says at which address its song is.
 */
@Injectable()
export class RecordingFiles {
  private address: string | null = null;
  private readonly files = new Map<string, Promise<ArrayBuffer>>();
  private readonly drawn = new Set<string>();
  /** The loudest samples of each file, for as far as they are there. */
  readonly peaks = signal<ReadonlyMap<string, Float32Array>>(new Map());

  /** The address of the song that is shown; its recordings are under it. */
  setAddress(address: string | null): void {
    if (address === this.address) return;
    this.address = address;
    this.files.clear();
    this.drawn.clear();
    this.peaks.set(new Map());
  }

  /** What was just added need not be fetched. */
  async add(file: string, sound: Blob): Promise<void> {
    this.files.set(file, Promise.resolve(await sound.arrayBuffer()));
  }

  readonly load: LoadRecording = async (file, sampleRate) => {
    const bytes = await this.bytes(file);
    // Decoding takes the bytes away, so it gets its own.
    const buffer = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(bytes.slice(0));
    return Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  };

  private bytes(file: string): Promise<ArrayBuffer> {
    let bytes = this.files.get(file);
    if (bytes === undefined) {
      bytes = this.fetch(file);
      this.files.set(file, bytes);
      // A failed one is asked for again the next time.
      bytes.catch(() => this.files.delete(file));
    }
    return bytes;
  }

  private async fetch(file: string): Promise<ArrayBuffer> {
    if (this.address === null) throw new Error('This page has no recordings.');
    const response = await fetch(`${this.address}/audio/${file}`);
    if (!response.ok) throw new Error(`The recording could not be fetched (${response.status}).`);
    return response.arrayBuffer();
  }

  /** Makes the waves of these files, as far as they are not there yet. */
  draw(files: Iterable<string>): void {
    for (const file of files) {
      if (this.drawn.has(file)) continue;
      this.drawn.add(file);
      const { address } = this;
      this.load(file, PEAK_RATE).then(
        (channels) => {
          if (address === this.address) this.peaks.update((all) => new Map(all).set(file, peaksOf(channels, PEAK_RATE)));
        },
        (error: unknown) => {
          this.drawn.delete(file);
          console.error('The wave of a recording can\'t be drawn:', error);
        },
      );
    }
  }
}
