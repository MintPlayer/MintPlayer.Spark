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

/**
 * The newest form of a song that this code reads and writes, raised with every field that code from before would drop. A page tells it with each save, and
 * the server refuses one that knows less than the page that saved last. 1 is everything before this number was there; 2 has words; 3 has strings; 4 has the effects of D73; 5 has chords of
 * which each key sounds for its own time (D81). The server's `MintbeatsLimits.SongFormat` goes up with it.
 */
export const SONG_FORMAT = 5;

export type LimitName = keyof typeof LIMITS;
