import { FormatError, within } from '../errors';

// midi-file takes a file that is cut off without a word, so the lengths of the chunks are checked first.

export function checkMidi(bytes: Uint8Array): void {
  within('midiBytes', bytes.length);
  const id = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 14 || id(0) !== 'MThd') throw new FormatError('invalid');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tracks = view.getUint16(10);
  let at = 8 + view.getUint32(4);
  for (let i = 0; i < tracks; i++) {
    if (at + 8 > bytes.length) throw new FormatError('truncated');
    const length = view.getUint32(at + 4);
    if (at + 8 + length > bytes.length) throw new FormatError('truncated');
    at += 8 + length;
  }
}
