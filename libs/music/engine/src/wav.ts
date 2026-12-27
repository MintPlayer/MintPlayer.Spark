// A WAV file with integer samples.

export type WavBits = 16 | 24;

const HEADER = 44;

/** One array per channel, all of the same length, with samples from -1 to 1; what is louder is cut off. */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number, bits: WavBits = 16, gain = 1): Uint8Array<ArrayBuffer> {
  const bytes = bits / 8;
  const frames = channels[0]?.length ?? 0;
  const block = channels.length * bytes;
  const size = frames * block;
  // A chunk of odd length is padded to an even one.
  const out = new Uint8Array(HEADER + size + (size % 2));
  const view = new DataView(out.buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) out[at + i] = value.charCodeAt(i);
  };

  text(0, 'RIFF');
  view.setUint32(4, out.length - 8, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * block, true);
  view.setUint16(32, block, true);
  view.setUint16(34, bits, true);
  text(36, 'data');
  view.setUint32(40, size, true);

  const scale = 2 ** (bits - 1);
  let at = HEADER;
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      const value = Math.max(-scale, Math.min(scale - 1, Math.round(channel[frame] * gain * scale)));
      if (bits === 16) view.setInt16(at, value, true);
      else {
        view.setUint16(at, value & 0xffff, true);
        view.setInt8(at + 2, value >> 16);
      }
      at += bytes;
    }
  }
  return out;
}

/** The loudest sample of a file: 1 dB below the most that fits, for players that work out what lies between two samples. */
export const FILE_PEAK = 10 ** (-1 / 20);
/** What is nearly silent stays soft: it is not raised by more than 24 dB. */
const MOST_GAIN = 10 ** (24 / 20);

/** What brings the loudest sample to `FILE_PEAK`: a quiet song up, and one that would be cut off down. The whole of it alike, so it sounds the same. */
export function gainFor(channels: readonly Float32Array[]): number {
  let peak = 0;
  for (const channel of channels) for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
  return peak === 0 ? 1 : Math.min(MOST_GAIN, FILE_PEAK / peak);
}

/** The channels at the level of a file, for an encoder that takes no gain. The buffer's own samples are changed. */
export function atFileLevel(buffer: AudioBuffer): readonly Float32Array[] {
  const channels = channelsOf(buffer);
  const gain = gainFor(channels);
  for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= gain;
  return channels;
}

const channelsOf = (buffer: AudioBuffer): readonly Float32Array[] => Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));

export function wavOf(buffer: AudioBuffer, bits: WavBits = 16): Uint8Array<ArrayBuffer> {
  const channels = channelsOf(buffer);
  return encodeWav(channels, buffer.sampleRate, bits, gainFor(channels));
}
