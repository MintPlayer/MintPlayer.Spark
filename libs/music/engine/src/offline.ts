import type { Song } from '@mintplayer/music-model';
import { perform, tracksOf } from '@mintplayer/music-model';
import type { LoadInstrument, LoadRecording } from './instrument-loader';
import { loadAny } from './load-any';
import { limiterSamples } from './effects/limiter';
import { Mixer, mixesOf } from './mixer';
import { createEngineNode } from './node';
import type { EngineSettings, WorkletMessage } from './protocol';
import { DEFAULT_SETTINGS } from './protocol';
import { assignOutputs, changes, loadsOf, scoreOf } from './score';
import { effectTail } from './shared-effects';
import { TempoMap } from './tempo-map';

// The song into an AudioBuffer, through the same worklet and mixer as when it is played (PRD D21).

export interface RenderOptions extends Partial<EngineSettings> {
  readonly workletUrl: string;
  readonly loadInstrument: LoadInstrument;
  readonly loadRecording?: LoadRecording;
  readonly sampleRate?: number;
  /** Seconds after the last note, for it to die away. */
  readonly tail?: number;
}

const READY_TIMEOUT = 30_000;

/** Rejects when an instrument cannot be loaded: a file never has a part silently missing. */
export async function renderSong(song: Song, options: RenderOptions): Promise<AudioBuffer> {
  const performance = perform(song);
  const settings: EngineSettings = {
    maxTracks: Math.max(options.maxTracks ?? DEFAULT_SETTINGS.maxTracks, tracksOf(song).length),
    // Nothing has to be on time here, so no note is cut short for want of a voice.
    voiceCap: options.voiceCap ?? 512,
  };
  const outputs = assignOutputs(song, settings.maxTracks);
  const score = scoreOf(song, outputs, performance);
  const sampleRate = options.sampleRate ?? 48_000;
  const instruments = await Promise.all([...loadsOf(score)].map(async (id) => ({ id, data: await loadAny(id, options, sampleRate) })));

  const end = [...performance.notes, ...performance.sounds].reduce((last, n) => Math.max(last, n.at + n.length), 0);
  const sends = (what: 'reverb' | 'delay'): boolean =>
    tracksOf(song).some(({ effects, automation }) => (automation[what].length > 0 ? automation[what].some((p) => p.value > 0) : effects[what] > 0));
  const uses = { reverb: sends('reverb'), delay: sends('delay') };
  const seconds = new TempoMap(score.timeline.tempos).seconds(end) + (options.tail ?? 3) + effectTail(song.mix, song.tempos[0].bpm, uses);
  // The limiter gives everything back a little later. Those first samples are not in the file, so that it begins with the song (PRD S10).
  const late = limiterSamples(sampleRate);
  const context = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate) + late, sampleRate);
  // The sequencer stops at the song's end; the voices go on dying away into the tail.
  const node = await createEngineNode(context, options.workletUrl, { ...settings, offline: { instruments, update: changes(undefined, score) } });
  const mixer = new Mixer(context, node, settings, false);
  mixer.setSong(song.mix, song.tempos[0].bpm);
  mixer.setTracks(mixesOf(song), outputs);
  await ready(node);
  return without(await context.startRendering(), late);
}

function without(sound: AudioBuffer, first: number): AudioBuffer {
  const { numberOfChannels, length, sampleRate } = sound;
  const result = new AudioBuffer({ numberOfChannels, length: length - first, sampleRate });
  for (let channel = 0; channel < numberOfChannels; channel++) result.copyToChannel(sound.getChannelData(channel).subarray(first), channel);
  return result;
}

/** The worklet has everything once it says so; rendering before that could start without the decoder of compressed samples. */
function ready(node: AudioWorkletNode): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The audio engine did not start.')), READY_TIMEOUT);
    const fail = (message: string) => (clearTimeout(timer), reject(new Error(message)));
    node.onprocessorerror = () => fail('The audio engine failed to load the song.');
    node.port.onmessage = (event) => {
      if ((event.data as WorkletMessage).type !== 'ready') return;
      clearTimeout(timer);
      resolve();
    };
  });
}
