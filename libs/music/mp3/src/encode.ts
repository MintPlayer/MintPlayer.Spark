import { Mp3Encoder } from './generated/encoder';
import { Id3Tag } from './generated/id3';

/** What the file says about itself, for players to show. Empty texts are left out. */
export interface Mp3About {
  readonly title?: string;
  readonly composer?: string;
  readonly comment?: string;
}

/** The sample rates that MPEG-1 Layer III has. */
export const MP3_RATES: readonly number[] = [32000, 44100, 48000];

/**
 * An MP3 file: joint stereo, the same bit rate throughout. One channel is written to both sides; more than two are not taken. Three minutes take
 * seconds, so call it in a worker.
 */
export function encodeMp3(channels: readonly Float32Array[], sampleRate: number, kbits: number, about: Mp3About = {}): Uint8Array<ArrayBuffer> {
  if (channels.length < 1 || channels.length > 2) throw new Error(`An MP3 file has one or two channels, not ${channels.length}.`);
  const tag = new Id3Tag();
  tag.title(about.title ?? '');
  tag.composer(about.composer ?? '');
  tag.comment(about.comment ?? '');
  const encoder = new Mp3Encoder(sampleRate, kbits, tag.bytes());
  const [left, right = left] = channels;
  // By the second: the encoder lets go of what it has written.
  for (let at = 0; at < left.length; at += sampleRate) {
    encoder.write(Array.from(left.subarray(at, at + sampleRate)), Array.from(right.subarray(at, at + sampleRate)));
  }
  return encoder.finish() as Uint8Array<ArrayBuffer>;
}
