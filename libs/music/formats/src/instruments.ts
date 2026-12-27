// The ids of instruments in the bank, as far as the formats need them: a General MIDI program, or a drum kit (PRD D22).

export const gmInstrument = (program: number): string => `gm:${program}`;

export const DRUM_KIT = 'drums:0';

export interface Sound {
  /** 0 to 127. */
  readonly program: number;
  readonly drums: boolean;
}

/** An id that says nothing about General MIDI plays as the first program, a piano. */
export function soundOf(instrument: string): Sound {
  if (/^drums(:\d+)?$/.test(instrument)) return { program: 0, drums: true };
  const program = Number(/^gm:(\d{1,3})$/.exec(instrument)?.[1] ?? 0);
  return { program: program < 128 ? program : 0, drums: false };
}

/** The programs that are played with frets: guitars, basses but the two synthesizers, sitar, banjo and shamisen. */
export const isFretted = (program: number): boolean => (program >= 24 && program <= 37) || (program >= 104 && program <= 106);

/** Channels as MIDI and MusicXML count them, from 0: the drums have the tenth, and the others go round the rest. */
export function channelsOf(drums: readonly boolean[]): readonly number[] {
  let next = 0;
  return drums.map((drum) => {
    if (drum) return 9;
    const channel = next++ % 15;
    return channel < 9 ? channel : channel + 1;
  });
}
