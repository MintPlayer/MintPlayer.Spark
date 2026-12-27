import type { Equalizer, Song, SongMix } from '@mintplayer/music-model';
import { tracksOf } from '@mintplayer/music-model';
import { SharedEffects } from './shared-effects';

// The mixer is made of the browser's own nodes (PRD D20). One strip per output of the worklet, a master, and a limiter against clipping.

/** Changes are spread over about this long, in seconds, so that they do not click. */
const RAMP = 0.01;
/** What the compressor node delays everything by. */
export const LIMITER_DELAY = 0.006;

const THRESHOLD = -3;
const RATIO = 20;
/** The node raises the level by (1 / its output at full scale) ^ 0.6 on its own; this takes that back, so that quiet sound passes unchanged. */
const MAKEUP = Math.pow(10, -((THRESHOLD - THRESHOLD / RATIO) * 0.6) / 20);

export interface StripMix {
  /** 0 to 1. */
  readonly volume: number;
  /** -1 is left, 1 is right. */
  readonly pan: number;
  readonly mute: boolean;
  readonly solo: boolean;
  readonly equalizer: Equalizer | null;
  /** What goes to the reverb and to the delay, 0 to 1. */
  readonly reverb: number;
  readonly delay: number;
}

/** The mix of each track of a song. The compressors are not in it: they are in the worklet. */
export const mixesOf = (song: Song): ReadonlyMap<string, StripMix> =>
  new Map(
    tracksOf(song).map(({ id, volume, pan, mute, solo, effects: { equalizer, reverb, delay } }) => [id, { volume, pan, mute, solo, equalizer, reverb, delay }]),
  );

/** The filters of an equalizer, one after the other. */
type Bands = readonly [low: BiquadFilterNode, mid: BiquadFilterNode, high: BiquadFilterNode];

interface Strip {
  readonly output: number;
  readonly gain: GainNode;
  readonly panner: StereoPannerNode;
  readonly meter: AnalyserNode | null;
  /** Made when the track has first use of them. */
  bands: Bands | null;
  reverb: GainNode | null;
  delay: GainNode | null;
  mix: StripMix;
}

const FULL: StripMix = { volume: 1, pan: 0, mute: false, solo: false, equalizer: null, reverb: 0, delay: 0 };

export class Mixer {
  private readonly master: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly trim: GainNode;
  private readonly masterMeter: AnalyserNode | null;
  private readonly strips = new Map<string, Strip>();
  private readonly preview: Strip;
  private readonly click: GainNode;
  private readonly shared: SharedEffects;
  private readonly samples = new Float32Array(1024);

  constructor(
    private readonly context: BaseAudioContext,
    private readonly source: AudioNode,
    previewOutput: number,
    clickOutput: number,
    private readonly metered: boolean,
  ) {
    this.master = context.createGain();
    this.limiter = new DynamicsCompressorNode(context, { threshold: THRESHOLD, knee: 0, ratio: RATIO, attack: 0.003, release: 0.1 });
    this.trim = new GainNode(context, { gain: MAKEUP });
    this.masterMeter = metered ? this.meter() : null;
    this.master.connect(this.limiter).connect(this.trim).connect(context.destination);
    if (this.masterMeter !== null) this.trim.connect(this.masterMeter);
    this.shared = new SharedEffects(context, this.master);
    this.preview = this.strip(previewOutput, false);
    this.click = new GainNode(context);
    source.connect(this.click, clickOutput);
    this.click.connect(this.limiter);
  }

  /** The strips as the song says; `outputs` says which output of the worklet each track has. */
  setTracks(mixes: ReadonlyMap<string, StripMix>, outputs: ReadonlyMap<string, number>): void {
    for (const [track, strip] of this.strips) {
      // Another song can give a track another output.
      if (outputs.get(track) === strip.output) continue;
      this.source.disconnect(strip.gain);
      for (const node of [strip.gain, strip.panner, ...(strip.bands ?? []), strip.reverb, strip.delay]) node?.disconnect();
      this.strips.delete(track);
    }
    for (const [track, output] of outputs) {
      let strip = this.strips.get(track);
      if (strip === undefined) this.strips.set(track, (strip = this.strip(output, this.metered)));
      strip.mix = mixes.get(track) ?? strip.mix;
    }
    this.apply();
  }

  /** What the tracks share; the echoes come in the time of the song's first tempo. */
  setSong(mix: SongMix, bpm: number): void {
    this.shared.set(mix, bpm);
  }

  setTrack(track: string, mix: Partial<StripMix>): void {
    const strip = this.strips.get(track);
    if (strip === undefined) return;
    strip.mix = { ...strip.mix, ...mix };
    this.apply();
  }

  /** The note being entered sounds like the track it is entered on, also when that one is muted. */
  setPreview(track: string): void {
    const mix = this.strips.get(track)?.mix ?? FULL;
    this.preview.gain.gain.setValueAtTime(gainOf(mix.volume), this.context.currentTime);
    this.preview.panner.pan.setValueAtTime(mix.pan, this.context.currentTime);
  }

  setMasterVolume(volume: number): void {
    this.master.gain.setTargetAtTime(gainOf(volume), this.context.currentTime, RAMP);
  }

  setClickVolume(volume: number): void {
    this.click.gain.setTargetAtTime(gainOf(volume), this.context.currentTime, RAMP);
  }

  /** The highest sample of each track in the last block of the meter, written into `into`. */
  levels(into: Map<string, number>): Map<string, number> {
    for (const track of into.keys()) if (!this.strips.has(track)) into.delete(track);
    for (const [track, strip] of this.strips) into.set(track, this.peak(strip.meter));
    return into;
  }

  get masterLevel(): number {
    return this.peak(this.masterMeter);
  }

  dispose(): void {
    this.source.disconnect();
    this.trim.disconnect();
  }

  private strip(output: number, metered: boolean): Strip {
    const gain = this.context.createGain();
    const panner = this.context.createStereoPanner();
    const meter = metered ? this.meter() : null;
    this.source.connect(gain, output);
    gain.connect(panner);
    panner.connect(this.master);
    if (meter !== null) panner.connect(meter);
    return { output, gain, panner, meter, bands: null, reverb: null, delay: null, mix: FULL };
  }

  private apply(): void {
    let solo = false;
    for (const strip of this.strips.values()) solo ||= strip.mix.solo;
    const now = this.context.currentTime;
    for (const strip of this.strips.values()) {
      const { gain, panner, mix } = strip;
      this.effects(strip, now);
      const silent = mix.mute || (solo && !mix.solo);
      const level = silent ? 0 : gainOf(mix.volume);
      turn(gain.gain, level, now);
      turn(panner.pan, mix.pan, now);
    }
  }

  private effects(strip: Strip, now: number): void {
    const { mix, panner } = strip;
    if (mix.equalizer !== null && strip.bands === null) {
      strip.bands = [
        new BiquadFilterNode(this.context, { type: 'lowshelf', frequency: 200 }),
        new BiquadFilterNode(this.context, { type: 'peaking', frequency: 1000, Q: 0.9 }),
        new BiquadFilterNode(this.context, { type: 'highshelf', frequency: 5000 }),
      ];
      const [low, mid, high] = strip.bands;
      strip.gain.disconnect();
      strip.gain.connect(low).connect(mid).connect(high).connect(panner);
    }
    if (strip.bands !== null) {
      // Turned off, its filters stay and do nothing: taking them out would click.
      const { low, mid, midHz, high } = mix.equalizer ?? { low: 0, mid: 0, midHz: strip.bands[1].frequency.value, high: 0 };
      turn(strip.bands[0].gain, low, now);
      turn(strip.bands[1].gain, mid, now);
      turn(strip.bands[1].frequency, midHz, now);
      turn(strip.bands[2].gain, high, now);
    }
    if (mix.reverb > 0) strip.reverb ??= this.send(panner, this.shared.reverbInput);
    if (mix.delay > 0) strip.delay ??= this.send(panner, this.shared.delayInput);
    if (strip.reverb !== null) turn(strip.reverb.gain, gainOf(mix.reverb), now);
    if (strip.delay !== null) turn(strip.delay.gain, gainOf(mix.delay), now);
  }

  /** After the volume and the pan: a track that is muted or turned down takes its reverb along. */
  private send(from: AudioNode, to: AudioNode): GainNode {
    const gain = new GainNode(this.context, { gain: 0 });
    from.connect(gain).connect(to);
    return gain;
  }

  private meter(): AnalyserNode {
    return new AnalyserNode(this.context, { fftSize: 1024 });
  }

  private peak(meter: AnalyserNode | null): number {
    if (meter === null) return 0;
    meter.getFloatTimeDomainData(this.samples);
    let peak = 0;
    for (const sample of this.samples) peak = Math.max(peak, Math.abs(sample));
    return peak;
  }
}

function turn(param: AudioParam, value: number, now: number): void {
  // Before the first block of a file there is nothing to click, and it must not fade in.
  if (now === 0) param.setValueAtTime(value, 0);
  else param.setTargetAtTime(value, now, RAMP);
}

/** The curve of a MIDI volume: half way up sounds about half as loud. */
const gainOf = (volume: number): number => volume * volume;
