import { CloudFileError, type ByteFile, type CloudPart, type PointColumns } from './file';
import { isE57, openE57, readE57, type E57Part } from './e57/e57';
import { isLas, openLas, readLas, type LasPart } from './las';
import { isRwcx, openRwcx, readRwcx, type RwcxPart } from './rwcx';
import { openText, readText, type TextPart } from './text';

/** The kinds of file that can have points, for a dialog that asks for some. What a file really is, is seen in its bytes. */
export const CLOUD_EXTENSIONS = ['.las', '.laz', '.e57', '.rwcx', '.xyz', '.pts', '.asc', '.txt', '.csv'] as const;

/** What is in a file of points: one part, or one for each scan of an E57 file. Fails with a `CloudFileError`. */
export async function openCloudFile(file: ByteFile): Promise<CloudPart[]> {
  if (file.size === 0) throw new CloudFileError('empty', 'The file is empty.');
  const start = await file.read(0, Math.min(8, file.size));
  if (isLas(start)) return [await openLas(file)];
  if (isE57(start)) return openE57(file);
  if (isRwcx(start)) return [await openRwcx(file)];
  return [await openText(file)];
}

/** One piece of a part, from the same file; also in another worker than the one that opened it. */
/** `open` gives a file on the cloud's disk, where a scan's colours are (`coloredScan`). */
export function readCloudPiece(file: ByteFile, part: CloudPart, piece: number, open?: (name: string) => Promise<ByteFile>): Promise<PointColumns> {
  switch (part.kind) {
    case 'e57':
      return readE57(file, part as E57Part, piece);
    case 'rwcx':
      return readRwcx(file, part as RwcxPart, piece, open);
    case 'text':
      return readText(file, part as TextPart, piece);
    default:
      return readLas(file, part as LasPart, piece);
  }
}
