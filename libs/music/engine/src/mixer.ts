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
}

interface Strip {
  readonly output: number;
  readonly gain: GainNode;
  readonly panner: StereoPannerNode;
  readonly meter: AnalyserNode | null;
  mix: StripMix;
}

const FULL: StripMix = { volume: 1, pan: 0, mute: false, solo: false };

export class Mixer {
  private readonly master: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly trim: GainNode;
  private readonly masterMeter: AnalyserNode | null;
  private readonly strips = new Map<string, Strip>();
  private readonly preview: Strip;
  private readonly click: GainNode;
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
      strip.panner.disconnect();
      this.strips.delete(track);
    }
    for (const [track, output] of outputs) {
      let strip = this.strips.get(track);
      if (strip === undefined) this.strips.set(track, (strip = this.strip(output, this.metered)));
      strip.mix = mixes.get(track) ?? strip.mix;
    }
    this.apply();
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
    return { output, gain, panner, meter, mix: FULL };
  }

  private apply(): void {
    let solo = false;
    for (const strip of this.strips.values()) solo ||= strip.mix.solo;
    const now = this.context.currentTime;
    for (const { gain, panner, mix } of this.strips.values()) {
      const silent = mix.mute || (solo && !mix.solo);
      const level = silent ? 0 : gainOf(mix.volume);
      // Before the first block of a file there is nothing to click, and it must not fade in.
      if (now === 0) {
        gain.gain.setValueAtTime(level, 0);
        panner.pan.setValueAtTime(mix.pan, 0);
      } else {
        gain.gain.setTargetAtTime(level, now, RAMP);
        panner.pan.setTargetAtTime(mix.pan, now, RAMP);
      }
    }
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

/** The curve of a MIDI volume: half way up sounds about half as loud. */
const gainOf = (volume: number): number => volume * volume;
