import type { OpusPacket } from './ogg-opus';
import { oggOpus } from './ogg-opus';

// A recording or a whole song as an Opus file, made by the browser's own encoder (docs/mintbeats_PRD.md D58).

/** What Opus works in. */
export const OPUS_RATE = 48_000;
const BITRATE = 96_000;
/** For a finished song, and for a sound file and the parts that it is split into: these may be larger. */
export const SONG_BITRATE = 160_000;
/** The encoder looks ahead: silence at the end pushes the last real frames out. */
const PADDING = 4_800;
/** Chunks that wait in the encoder before the page gets a turn. */
const WAITING = 32;

const configOf = (numberOfChannels: number, bitrate = BITRATE): AudioEncoderConfig => ({ codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels, bitrate });

/** Whether this browser can make such a file. Every browser can play one. */
export async function canEncodeOpus(): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined') return false;
  const answers = await Promise.all([1, 2].map((channels) => AudioEncoder.isConfigSupported(configOf(channels)).catch(() => ({ supported: false }))));
  return answers.every((a) => a.supported === true);
}

/** Channels at another sample rate, by the browser. */
export async function resample(channels: readonly Float32Array[], from: number, to: number): Promise<readonly Float32Array[]> {
  const frames = channels[0]?.length ?? 0;
  if (from === to || frames === 0) return channels;
  const context = new OfflineAudioContext(channels.length, Math.ceil((frames * to) / from), to);
  const buffer = new AudioBuffer({ length: frames, numberOfChannels: channels.length, sampleRate: from });
  channels.forEach((channel, i) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, i));
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(context.destination);
  source.start();
  const out = await context.startRendering();
  return channels.map((_, i) => out.getChannelData(i));
}

/** One or two channels as an Ogg Opus file, which decodes to exactly as many frames as went in (at 48 kHz). */
export async function encodeOpus(channels: readonly Float32Array[], sampleRate: number, bitrate = BITRATE): Promise<Blob> {
  const sound = await resample(channels, sampleRate, OPUS_RATE);
  const frames = sound[0].length;
  const packets: OpusPacket[] = [];
  let head: Uint8Array | undefined;
  let failed: unknown;
  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      const description = metadata?.decoderConfig?.description;
      if (description !== undefined) {
        const bytes = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description);
        head = bytes.slice();
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, frames: Math.round(((chunk.duration ?? 20_000) * OPUS_RATE) / 1e6) });
    },
    error: (error) => (failed = error),
  });
  encoder.configure(configOf(sound.length, bitrate));
  for (let at = 0; at < frames + PADDING && failed === undefined; at += OPUS_RATE) {
    const length = Math.min(OPUS_RATE, frames + PADDING - at);
    const data = new Float32Array(length * sound.length);
    sound.forEach((channel, i) => data.set(channel.subarray(at, at + length), i * length));
    const part = new AudioData({
      format: 'f32-planar', sampleRate: OPUS_RATE, numberOfFrames: length, numberOfChannels: sound.length, timestamp: Math.round((at / OPUS_RATE) * 1e6), data,
    });
    encoder.encode(part);
    part.close();
    while (encoder.encodeQueueSize > WAITING && failed === undefined) await new Promise((resolve) => setTimeout(resolve, 5));
  }
  if (failed === undefined) await encoder.flush();
  if (failed !== undefined) throw failed;
  encoder.close();
  if (head === undefined) throw new Error('The encoder gives no OpusHead.');
  return oggOpus(head, packets, frames);
}

/** Any sound file that the browser can read, as one or two channels at 48 kHz. It rejects for another file. */
export async function readSound(file: Blob): Promise<readonly Float32Array[]> {
  const buffer = await new OfflineAudioContext(1, 1, OPUS_RATE).decodeAudioData(await file.arrayBuffer());
  if (buffer.numberOfChannels <= 2) return Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  // Surround becomes stereo, mixed by the browser's own rules.
  const context = new OfflineAudioContext(2, buffer.length, OPUS_RATE);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(context.destination);
  source.start();
  const mixed = await context.startRendering();
  return [mixed.getChannelData(0), mixed.getChannelData(1)];
}
