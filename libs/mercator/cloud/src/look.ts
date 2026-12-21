import { isCloudNote, readCloudNote, type CloudNote } from './crs';
import { cloudTrouble, type ByteFile, type CloudPart, type CloudProblem } from './file';
import { openCloudFile } from './open';

// What is in the files that somebody chose, before any point is read (docs/mercator_point_clouds_PRD.md D1, D8, D9).

export interface NamedFile {
  readonly name: string;
  readonly file: ByteFile;
}

export interface FoundFile extends NamedFile {
  readonly parts: readonly CloudPart[];
}

export interface FoundCloud {
  /** Those with points, each once. Their order follows from what is in them, so that a part has the same number wherever the same files are opened. */
  readonly files: readonly FoundFile[];
  readonly refused: readonly { readonly name: string; readonly problem: CloudProblem }[];
  readonly notes: readonly CloudNote[];
  /** The same for the same files, whatever their names are and in whatever order they were chosen. */
  readonly fingerprint: string;
}

/** Files that are looked into at the same time. */
const AT_ONCE = 6;
/** A file is known by its size and so many stretches of it: reading 40 GB only to know which file it is would take minutes. */
const STRETCHES = 8;
const STRETCH = 1 << 15;

const hex = async (bytes: Uint8Array): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Says which file it is, without its name. */
export async function digestOf(file: ByteFile): Promise<string> {
  const { size } = file;
  const whole = size <= STRETCHES * STRETCH;
  const starts = whole ? [0] : Array.from({ length: STRETCHES }, (_, i) => Math.floor(((size - STRETCH) * i) / (STRETCHES - 1)));
  const stretches = await Promise.all(starts.map((at) => file.read(at, whole ? size : STRETCH)));
  const said = new Uint8Array(8 + stretches.reduce((sum, { length }) => sum + length, 0));
  new DataView(said.buffer).setFloat64(0, size);
  let at = 8;
  for (const stretch of stretches) {
    said.set(stretch, at);
    at += stretch.length;
  }
  return hex(said);
}

/** Never fails for a file that isn't one of points: that one is among the refused. */
export async function lookInto(chosen: readonly NamedFile[]): Promise<FoundCloud> {
  const files = new Map<string, FoundFile>();
  const refused: FoundCloud['refused'][number][] = [];
  const notes: CloudNote[] = [];
  const queue = [...chosen];
  const look = async (): Promise<void> => {
    for (let one = queue.shift(); one !== undefined; one = queue.shift()) {
      const { name, file } = one;
      try {
        if (isCloudNote(name)) {
          notes.push(readCloudNote(textOf(await file.read(0, file.size))));
          continue;
        }
        const parts = await openCloudFile(file);
        files.set(await digestOf(file), { name, file, parts });
      } catch (error) {
        const { problem } = cloudTrouble(error);
        if (problem === null) throw error;
        refused.push({ name, problem });
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, look));
  const digests = [...files.keys()].sort();
  return {
    files: digests.map((digest) => files.get(digest)!),
    refused: refused.sort((a, b) => a.name.localeCompare(b.name)),
    notes,
    fingerprint: digests.length === 0 ? '' : await hex(new TextEncoder().encode(digests.join())),
  };
}

/** A program on Windows writes its note in one of these. */
function textOf(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
