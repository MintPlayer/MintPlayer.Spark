import type { Automated, Equalizer, Song, SongMix } from '@mintplayer/music-model';
import { AUTOMATED, automatedOf, tracksOf } from '@mintplayer/music-model';
import { limiterSamples } from './effects/limiter';
import { createEffectNode } from './node';
import type { EngineSettings } from './protocol';
import { BANK, clickOutput, curveOutput, previewOutput } from './protocol';
import { SharedEffects } from './shared-effects';

// The mixer is made of the browser's own nodes (PRD D20). One strip per output of the worklet, a master, and a limiter against clipping.

/** Changes are spread over about this long, in seconds, so that they do not click. */
const RAMP = 0.01;
/** What the browser's compressor node delays everything by. */
const QUICK_DELAY = 0.006;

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
  /** What a line sets in place of the values above (PRD D67); the line comes from the worklet. */
  readonly automated: readonly Automated[];
}

/** The mix of each track of a song. The compressors are not in it: they are in the worklet. */
export const mixesOf = (song: Song): ReadonlyMap<string, StripMix> =>
  new Map(
    tracksOf(song).map(({ id, volume, pan, mute, solo, effects: { equalizer, reverb, delay }, automation }) => [
      id,
      { volume, pan, mute, solo, equalizer, reverb, delay, automated: automatedOf(automation) },
    ]),
  );

/** The filters of an equalizer, one after the other. */
type Bands = readonly [low: BiquadFilterNode, mid: BiquadFilterNode, high: BiquadFilterNode];

/** What stands between the mix and the speakers. */
interface Limiter {
  readonly input: AudioNode;
  readonly output: AudioNode;
}

interface Strip {
  readonly output: number;
  /** The volume that a line sets, before the slider's own node, which keeps muting. Made when there is first such a line. */
  fader: GainNode | null;
  readonly gain: GainNode;
  readonly panner: StereoPannerNode;
  readonly meter: AnalyserNode | null;
  /** Made when the track has first use of them. */
  bands: Bands | null;
  reverb: GainNode | null;
  delay: GainNode | null;
  /** What follows a line now. */
  readonly following: Map<Automated, AudioParam>;
  mix: StripMix;
}

const FULL: StripMix = { volume: 1, pan: 0, mute: false, solo: false, equalizer: null, reverb: 0, delay: 0, automated: [] };

export class Mixer {
  private readonly master: GainNode;
  /** Everything together, before the limiter; and after it. */
  private readonly sum: GainNode;
  private readonly end: GainNode;
  /** Ours, which hears a peak 20 ms before it comes; and the browser's, which is quicker and lets more of a peak through. Each is made when it is first used. */
  private readonly limiters: { careful: Limiter | null; quick: Limiter | null } = { careful: null, quick: null };
  private used: 'careful' | 'quick' = 'careful';
  private readonly masterMeter: AnalyserNode | null;
  private readonly strips = new Map<string, Strip>();
  private readonly preview: Strip;
  private readonly click: GainNode;
  private readonly shared: SharedEffects;
  /** The lines of each output that carries some, one channel per track. */
  private readonly lines = new Map<number, ChannelSplitterNode>();
  private readonly samples = new Float32Array(1024);

  constructor(
    private readonly context: BaseAudioContext,
    private readonly source: AudioNode,
    private readonly settings: EngineSettings,
    private readonly metered: boolean,
  ) {
    this.master = context.createGain();
    this.sum = new GainNode(context);
    this.end = new GainNode(context);
    this.masterMeter = metered ? this.meter() : null;
    this.master.connect(this.sum);
    this.connectLimiter();
    this.end.connect(context.destination);
    if (this.masterMeter !== null) this.end.connect(this.masterMeter);
    this.shared = new SharedEffects(context, this.master);
    this.preview = this.strip(previewOutput(settings), false);
    this.click = new GainNode(context);
    source.connect(this.click, clickOutput(settings));
    this.click.connect(this.sum);
  }

  /** In seconds, what the limiter delays everything by. */
  get delay(): number {
    return this.used === 'quick' ? QUICK_DELAY : limiterSamples(this.context.sampleRate) / this.context.sampleRate;
  }

  /** For whom hears their own playing, 14 ms count. Call it only while nothing sounds: everything moves by that time. */
  setQuick(isQuick: boolean): void {
    const wanted = isQuick ? 'quick' : 'careful';
    if (wanted === this.used) return;
    this.sum.disconnect();
    this.limiters[this.used]?.output.disconnect();
    this.used = wanted;
    this.connectLimiter();
  }

  private connectLimiter(): void {
    const { input, output } = (this.limiters[this.used] ??= this.used === 'quick' ? this.quickLimiter() : this.carefulLimiter());
    this.sum.connect(input);
    output.connect(this.end);
  }

  private quickLimiter(): Limiter {
    const input = new DynamicsCompressorNode(this.context, { threshold: THRESHOLD, knee: 0, ratio: RATIO, attack: 0.003, release: 0.1 });
    const output = new GainNode(this.context, { gain: MAKEUP });
    input.connect(output);
    return { input, output };
  }

  private carefulLimiter(): Limiter {
    const node = createEffectNode(this.context, { kind: 'limiter' });
    return { input: node, output: node };
  }

  /** The strips as the song says; `outputs` says which output of the worklet each track has. */
  setTracks(mixes: ReadonlyMap<string, StripMix>, outputs: ReadonlyMap<string, number>): void {
    for (const [track, strip] of this.strips) {
      // Another song can give a track another output.
      if (outputs.get(track) === strip.output) continue;
      this.source.disconnect(strip.fader ?? strip.gain);
      for (const what of strip.following.keys()) this.unfollow(strip, what);
      for (const node of [strip.fader, strip.gain, strip.panner, ...(strip.bands ?? []), strip.reverb, strip.delay]) node?.disconnect();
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
    this.end.disconnect();
  }

  private strip(output: number, metered: boolean): Strip {
    const gain = this.context.createGain();
    const panner = this.context.createStereoPanner();
    const meter = metered ? this.meter() : null;
    this.source.connect(gain, output);
    gain.connect(panner);
    panner.connect(this.master);
    if (meter !== null) panner.connect(meter);
    return { output, fader: null, gain, panner, meter, bands: null, reverb: null, delay: null, following: new Map(), mix: FULL };
  }

  private apply(): void {
    let solo = false;
    for (const strip of this.strips.values()) solo ||= strip.mix.solo;
    const now = this.context.currentTime;
    for (const strip of this.strips.values()) {
      const { gain, panner, mix } = strip;
      this.effects(strip, now);
      const silent = mix.mute || (solo && !mix.solo);
      const isLine = mix.automated.includes('volume');
      if (isLine) strip.fader ??= this.fader(strip);
      if (strip.fader !== null) this.set(strip, 'volume', strip.fader.gain, 1, now);
      turn(gain.gain, silent ? 0 : isLine ? 1 : gainOf(mix.volume), now);
      this.set(strip, 'pan', panner.pan, mix.pan, now);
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
    if (mix.reverb > 0 || mix.automated.includes('reverb')) strip.reverb ??= this.send(panner, this.shared.reverbInput);
    if (mix.delay > 0 || mix.automated.includes('delay')) strip.delay ??= this.send(panner, this.shared.delayInput);
    if (strip.reverb !== null) this.set(strip, 'reverb', strip.reverb.gain, gainOf(mix.reverb), now);
    if (strip.delay !== null) this.set(strip, 'delay', strip.delay.gain, gainOf(mix.delay), now);
  }

  /** Turns a knob to a value, or lets the track's line turn it: what comes into a knob is added to its own value. */
  private set(strip: Strip, what: Automated, knob: AudioParam, value: number, now: number): void {
    const isLine = strip.mix.automated.includes(what);
    if (isLine && !strip.following.has(what)) {
      this.linesOf(strip, what).connect(knob, strip.output % BANK);
      strip.following.set(what, knob);
    } else if (!isLine) this.unfollow(strip, what);
    turn(knob, isLine ? 0 : value, now);
  }

  private unfollow(strip: Strip, what: Automated): void {
    const knob = strip.following.get(what);
    if (knob === undefined) return;
    this.linesOf(strip, what).disconnect(knob, strip.output % BANK);
    strip.following.delete(what);
  }

  private linesOf(strip: Strip, what: Automated): ChannelSplitterNode {
    const output = curveOutput(this.settings, AUTOMATED.indexOf(what), strip.output);
    let lines = this.lines.get(output);
    if (lines === undefined) {
      lines = new ChannelSplitterNode(this.context, { numberOfOutputs: BANK });
      this.source.connect(lines, output);
      this.lines.set(output, lines);
    }
    return lines;
  }

  private fader(strip: Strip): GainNode {
    const fader = new GainNode(this.context);
    this.source.disconnect(strip.gain);
    this.source.connect(fader, strip.output);
    fader.connect(strip.gain);
    return fader;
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
