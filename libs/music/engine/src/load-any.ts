import type { InstrumentData } from './instrument';
import type { LoadInstrument, LoadRecording } from './instrument-loader';
import { recordingId } from './protocol';
import type { RecordingData } from './recordings';

interface Loaders {
  readonly loadInstrument: LoadInstrument;
  readonly loadRecording?: LoadRecording;
}

const PREFIX = recordingId('');

/** An instrument or a recording, by the name that `loadsOf` gives. */
export async function loadAny(id: string, loaders: Loaders, sampleRate: number): Promise<InstrumentData | RecordingData> {
  if (!id.startsWith(PREFIX)) return loaders.loadInstrument(id);
  if (loaders.loadRecording === undefined) throw new Error('Recordings are not played here.');
  return { kind: 'recording', channels: await loaders.loadRecording(id.slice(PREFIX.length), sampleRate) };
}
