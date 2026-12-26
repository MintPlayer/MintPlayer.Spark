// The parsers have no limits of their own, and a browser cannot cap the memory of a worker: these are the protection (spike S6).

export const LIMITS = {
  abcBytes: 32 * 1024,
  midiBytes: 1024 * 1024,
  /** For the file and for what is unpacked from an archive. */
  xmlBytes: 8 * 1024 * 1024,
  xmlTags: 300_000,
  xmlDepth: 40,
  zipEntries: 100,
  /** What a song may hold: an import that gives more is refused, and so is such a song from the server. */
  bars: 4000,
  tracks: 64,
  notes: 100_000,
  pitches: 16,
  /** Tempo, meter and key marks, each. Finding a bar costs the square of the meters. */
  marks: 1000,
  repeats: 500,
  /** Playing a song repeats bars this often at most. */
  repeatTimes: 16,
  nameLength: 200,
  operations: 100_000,
  /** The clipboard text of a fragment. */
  fragmentBytes: 4 * 1024 * 1024,
} as const;

export type LimitName = keyof typeof LIMITS;
