/** Splits music into its instruments, in the browser. `Spectrum` and `SplitWindows` belong to the network that we train ourselves, and are generated from MintPlayer.MusicSplitter/pg. */
export { Spectrum, SplitWindows } from './generated/spectrum';
export { canSplitFinely } from './graphics';
export { RATE } from './networks';
export type { Part, Sound, SplitOptions, SplitRequest, SplitResponse, SplitSong, SplitWith, SplitWorker } from './split';
export { PARTS, split } from './split';
