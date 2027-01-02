// The libraries Mintbeats's sound and staff are made with, for the credits page (PRD D24). Licences as their packages state them.

export interface Library {
  readonly name: string;
  readonly author: string;
  readonly licence: string;
  readonly url: string;
}

export const LIBRARIES: readonly Library[] = [
  { name: 'spessasynth_core', author: 'spessasus', licence: 'Apache-2.0', url: 'https://github.com/spessasus/spessasynth_core' },
  { name: 'stb-vorbis', author: 'spessasus (from stb_vorbis by Sean Barrett)', licence: 'Apache-2.0', url: 'https://www.npmjs.com/package/stb-vorbis' },
  { name: 'Basic Pitch', author: 'Spotify', licence: 'Apache-2.0', url: 'https://github.com/spotify/basic-pitch' },
  { name: 'Beat This!', author: 'Institute of Computational Perception, JKU Linz', licence: 'MIT', url: 'https://github.com/CPJKU/beat_this' },
  { name: 'SCNet', author: 'Weinan Tong and others', licence: 'MIT', url: 'https://github.com/starrytong/SCNet' },
  { name: 'MVSep Mega 53', author: 'Roman Solovyev (ZFTurbo)', licence: 'MIT', url: 'https://github.com/ZFTurbo/Music-Source-Separation-Training/releases/tag/v1.0.21' },
  { name: 'Mel-Band RoFormer, voice model', author: 'Kimberley Jensen', licence: 'MIT', url: 'https://huggingface.co/KimberleyJSN/melbandroformer' },
  { name: 'Slakh2100', author: 'Ethan Manilow, Gordon Wichern, Prem Seetharaman and Jonathan Le Roux', licence: 'CC BY 4.0', url: 'https://zenodo.org/records/4599666' },
  { name: 'FMA: A Dataset For Music Analysis', author: 'Michaël Defferrard, Kirell Benzi, Pierre Vandergheynst, Xavier Bresson, and 1,761 artists of the Free Music Archive', licence: 'Creative Commons, for each clip its own', url: 'https://github.com/mdeff/fma' },
  { name: 'ONNX Runtime', author: 'Microsoft', licence: 'MIT', url: 'https://github.com/microsoft/onnxruntime' },
  { name: 'fflate', author: 'Arjun Barrett', licence: 'MIT', url: 'https://github.com/101arrowz/fflate' },
  { name: 'VexFlow', author: 'VexFlow Authors', licence: 'MIT', url: 'https://github.com/vexflow/vexflow' },
  { name: 'Bravura', author: 'Steinberg Media Technologies', licence: 'OFL-1.1', url: 'https://github.com/steinbergmedia/bravura' },
  { name: 'abcjs', author: 'Paul Rosen', licence: 'MIT', url: 'https://github.com/paulrosen/abcjs' },
  { name: 'midi-file', author: 'Carter Thaxton', licence: 'MIT', url: 'https://github.com/carter-thaxton/midi-file' },
  { name: 'fast-xml-parser', author: 'Amit Gupta', licence: 'MIT', url: 'https://github.com/NaturalIntelligence/fast-xml-parser' },
  { name: 'Airwindows', author: 'Chris Johnson', licence: 'MIT', url: 'https://github.com/airwindows/airwindows' },
  { name: 'Signalsmith Basics', author: 'Signalsmith Audio, Geraint Luff', licence: 'MIT', url: 'https://github.com/Signalsmith-Audio/basics' },
  { name: 'Stone Phaser', author: 'Jean Pierre Cimalando', licence: 'CC0-1.0', url: 'https://github.com/jpcima/stone-phaser' },
  { name: 'Plaits', author: 'Emilie Gillet', licence: 'MIT', url: 'https://github.com/pichenettes/eurorack' },
];
