// The page's side. The worklet is built on its own (tools/build-worklet.mjs); tests take `./headless`, which brings the synth into the bundle.
export * from './audio-engine';
export type { IInstrumentSource, InstrumentData, SoundFontData, StereoOutput } from './instrument';
export type { InstrumentEvent, LoadInstrument, LoadRecording } from './instrument-loader';
export type { StripMix } from './mixer';
export * from './offline';
export { measureDelay, reportedDelay } from './recording/delay';
export * from './recording/opus';
export * from './recording/peaks';
export { openMicrophone, Recorder } from './recording/recorder';
export type { SampleData } from './sample-source';
export * from './synths';
export type { Loop, PlayedNote, TransportState } from './protocol';
export { recordingId } from './protocol';
export * from './wav';
