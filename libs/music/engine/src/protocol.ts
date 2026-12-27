import type { Automated, Compressor, LinePoint, PlaySection, SynthPatch } from '@mintplayer/music-model';
import type { TrackInserts } from './effects/inserts';
import type { HallSettings } from './effects/hall';
import type { TapeSettings } from './effects/tape';
import type { InstrumentData } from './instrument';
import type { RecordingData } from './recordings';

// What goes between the page and the worklet. Plain data only: it is copied by postMessage. Times are in quarter notes of the played song.

export interface EngineNote {
  /** The stored note it comes from. */
  readonly event: string;
  readonly key: number;
  readonly at: number;
  readonly length: number;
  readonly velocity: number;
  /** A string that is bent: semitones from its key, in quarter notes from its start. */
  readonly bend?: readonly LinePoint[];
}

/** A stretch of a recording. */
export interface EngineSound {
  /** What it is loaded under: `recordingId` of its file. */
  readonly recording: string;
  readonly at: number;
  readonly length: number;
  /** The second of the file at which it begins. */
  readonly from: number;
  readonly volume: number;
}

/** Recordings are loaded beside the instruments, so their names can't be the same. */
export const recordingId = (file: string): string => `recording:${file}`;

/** What a sound that a track has of its own is played under. */
export const synthId = (track: string): string => `synth:${track}`;

export interface EngineClick {
  readonly at: number;
  readonly accent: boolean;
}

export interface EngineTempo {
  readonly at: number;
  readonly bpm: number;
}

/** What the tracks share. */
export interface EngineTimeline {
  readonly tempos: readonly EngineTempo[];
  readonly sections: readonly PlaySection[];
  readonly length: number;
  readonly clicks: readonly EngineClick[];
}

export interface EngineTrack {
  readonly id: string;
  /** The stereo output of the worklet that carries this track, and nothing else. */
  readonly output: number;
  readonly instrument: string;
  readonly compressor: Compressor | null;
  readonly inserts: TrackInserts;
  /** The track's own sound: then `instrument` is `synthId` of the track, and nothing has to be loaded. */
  readonly synth?: SynthPatch;
}

export interface TrackNotes {
  readonly track: string;
  /** Sorted by `at`. */
  readonly notes: readonly EngineNote[];
}

export interface TrackSounds {
  readonly track: string;
  readonly sounds: readonly EngineSound[];
}

/** The lines of a track, in played time. */
export type Curves = { readonly [K in Automated]?: readonly LinePoint[] };

export interface TrackCurves {
  readonly track: string;
  readonly curves: Curves;
}

/** A change of the song. Everything in it takes effect between the same two blocks of sound, so an edit is never heard half done. */
export interface ScoreUpdate {
  /** All tracks of the song; a track that is left out is removed. */
  readonly tracks?: readonly EngineTrack[];
  readonly timeline?: EngineTimeline;
  /** Only the tracks whose notes changed. */
  readonly notes?: readonly TrackNotes[];
  /** Only the tracks whose recordings changed. */
  readonly sounds?: readonly TrackSounds[];
  /** Only the tracks whose lines changed. */
  readonly curves?: readonly TrackCurves[];
}

export interface Loop {
  readonly start: number;
  readonly end: number;
}

export interface CountIn {
  /** All beats that are counted before the song starts. */
  readonly beats: number;
  readonly beatsPerBar: number;
  readonly beatQuarters: number;
}

export type TransportState = 'stopped' | 'paused' | 'counting' | 'playing';

export type EngineCommand =
  | { readonly type: 'update'; readonly update: ScoreUpdate }
  | { readonly type: 'play'; readonly countIn?: CountIn }
  | { readonly type: 'pause' }
  | { readonly type: 'stop' }
  | { readonly type: 'seek'; readonly quarter: number }
  | { readonly type: 'loop'; readonly loop: Loop | null }
  | { readonly type: 'metronome'; readonly on: boolean }
  /** A note that is heard while entering it. It is not part of the song and sounds on an output of its own. */
  | { readonly type: 'preview'; readonly instrument: string; readonly key: number; readonly velocity: number; readonly seconds: number }
  /** A key that is played along, on the track's own output: it sounds until it is let go. */
  | { readonly type: 'key'; readonly track: string; readonly key: number; readonly velocity: number; readonly isDown: boolean }
  /** For a slider while it is dragged. The track has a sound of its own already, or nothing happens. */
  | { readonly type: 'synth'; readonly track: string; readonly patch: SynthPatch }
  | { readonly type: 'unload'; readonly id: string }
  /** Whether every note that is played is reported back, for tests. */
  | { readonly type: 'report'; readonly on: boolean };

export type WorkletRequest = EngineCommand | { readonly type: 'load'; readonly id: string; readonly data: InstrumentData | RecordingData };

/** A note that the engine started or ended, on the exact frame it did so. */
export interface PlayedNote {
  readonly on: boolean;
  readonly frame: number;
  readonly quarter: number;
  readonly track: string;
  readonly event: string;
  readonly key: number;
  readonly velocity: number;
  /** False when its instrument is not loaded: then nothing is heard. */
  readonly sounds: boolean;
}

export interface EngineStatus {
  /** The frame of the audio context at which the song is at `quarter`. */
  readonly frame: number;
  readonly quarter: number;
  readonly state: TransportState;
  readonly voices: number;
}

export type WorkletMessage =
  | ({ readonly type: 'status' } & EngineStatus)
  | { readonly type: 'ready' }
  | { readonly type: 'loaded'; readonly id: string }
  | { readonly type: 'failed'; readonly id: string; readonly error: string }
  | { readonly type: 'ended' }
  | { readonly type: 'played'; readonly notes: readonly PlayedNote[] };

export interface EngineSettings {
  /** How many tracks can sound at once. Each has an output of its own. */
  readonly maxTracks: number;
  /** The most voices that sound at once; fewer on a phone. */
  readonly voiceCap: number;
}

export interface WorkletSetup extends EngineSettings {
  /** For rendering to a file: everything is there before the first block, because messages may arrive after it. */
  readonly offline?: {
    readonly instruments: readonly { readonly id: string; readonly data: InstrumentData | RecordingData }[];
    readonly update: ScoreUpdate;
  };
}

export const DEFAULT_SETTINGS: EngineSettings = { maxTracks: 32, voiceCap: 128 };

export const PROCESSOR_NAME = 'mintplayer-music-engine';
/** The processor of an effect with a node of its own, in the same worklet. */
export const EFFECT_NAME = 'mintplayer-music-effect';
/** What such a node is made with, and is told when a knob turns. */
export type EffectSetup = { readonly kind: 'limiter' } | ({ readonly kind: 'hall' } & HallSettings) | ({ readonly kind: 'tape' } & TapeSettings);

/** The processor that records, in the same worklet. */
export const RECORDER_NAME = 'mintplayer-music-recorder';

/** The output of the note that is being entered, after those of the tracks. */
export const previewOutput = (settings: EngineSettings): number => settings.maxTracks;
/** The output of the metronome. */
export const clickOutput = (settings: EngineSettings): number => settings.maxTracks + 1;

/** An output has no more channels than this in any browser. */
export const BANK = 32;
const LINES = 4;
const banksOf = (settings: EngineSettings): number => Math.ceil(settings.maxTracks / BANK);
/** The output that carries the lines of one kind (its place in `AUTOMATED`), a channel per track, for the track on this output. */
export const curveOutput = (settings: EngineSettings, kind: number, output: number): number =>
  settings.maxTracks + 2 + kind * banksOf(settings) + Math.floor(output / BANK);
/** How many channels each output has. */
export const channelCounts = (settings: EngineSettings): readonly number[] => [
  ...new Array<number>(settings.maxTracks + 2).fill(2),
  ...new Array<number>(LINES * banksOf(settings)).fill(Math.min(BANK, settings.maxTracks)),
];
