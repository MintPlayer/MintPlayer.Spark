/// <reference lib="webworker" />
import {
  blobFile,
  cloudTrouble,
  colorScan,
  colorScans,
  doTask,
  errorOf,
  folderDisk,
  keepCloud,
  lookInto,
  makeTiles,
  RemoteHand,
  roomToMake,
  scansToColor,
  tileJob,
  TileWorker,
  type ByteFile,
  type CrewAnswer,
  type CrewAsk,
  type FoundCloud,
  type PhotoPixels,
  type ScanToColor,
  type TileJob,
} from '@mintplayer/mercator-cloud';
import { cloudFolder } from './cloud-folders';
import type { CloudFile, CloudRequest, CloudResponse, ColorRequest, ColorResponse } from './cloud.protocol';
import { systemOf } from './cloud-system';

// Opens a point cloud (docs/mercator_point_clouds_PRD.md D3, D4). The page starts one of these, which looks into the files and divides the work; it starts
// some more of itself, each of which reads pieces of the files and makes tiles. Stopping the first one stops them all. A scan with photographs is coloured
// first, by another of itself (docs/mercator_field_scans_PRD.md D31, M11): its colours go to a file on the cloud's disk, which the hands read beside the
// scan, and which is thrown away once the tiles have the colours.

/** The name of those that do the work. */
const HAND = 'cloud-hand';
/** The name of those that colour a scan. */
const COLORER = 'cloud-colorer';
/** Each holds about 150 MB. More than four wait for the disk. */
const MOST_HANDS = 4;

/** What a hand is given before its first task. */
interface HandStart {
  readonly id: number;
  readonly folder: string;
  readonly files: readonly File[];
  readonly job: TileJob;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

async function folderOf(name: string): Promise<FileSystemDirectoryHandle> {
  const folder = await cloudFolder(name, true);
  if (folder === null) throw new DOMException('The folder is gone.', 'NotFoundError');
  return folder;
}

function hand(): void {
  let worker: Promise<TileWorker>;
  scope.onmessage = ({ data }: MessageEvent<HandStart | CrewAsk>) => {
    if ('task' in data) return void doTask({ run: async (task) => (await worker).run(task) }, scope, data);
    const { id, folder, files, job } = data;
    worker = folderOf(folder).then((handle) => new TileWorker(id, folderDisk(handle), files.map(blobFile), job));
  };
}

function startHand(start: HandStart): RemoteHand {
  const worker = new Worker(scope.location.href, { type: 'module', name: HAND });
  const hand = new RemoteHand(worker);
  worker.onmessage = ({ data }: MessageEvent<CrewAnswer>) => hand.heard(data);
  worker.onerror = ({ message }) => hand.lost(new Error(message ?? 'A worker stopped.'));
  worker.postMessage(start);
  return hand;
}

/** A photograph's pixels: about 20 MB for the SX10's overview camera, held only while its points take their colours. */
async function pixelsOf(file: Blob): Promise<PhotoPixels> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('A worker has no canvas to open a photograph with.');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

function colorer(): void {
  const say = (response: ColorResponse): void => scope.postMessage(response);
  scope.onmessage = ({ data: { folder, file, part, photographs, name } }: MessageEvent<ColorRequest>) => {
    void (async () => {
      const disk = folderDisk(await folderOf(folder));
      const given = photographs.map(({ photograph, file: photo }) => ({ photograph, open: () => pixelsOf(photo) }));
      const colors = await colorScan(blobFile(file), part, given, (done, of) => say({ type: 'progress', done, of }));
      const writer = await disk.create(name);
      writer.append(colors);
      writer.close();
      say({ type: 'colored' });
    })().catch((error: unknown) => say({ type: 'failed', trouble: cloudTrouble(error) }));
  };
}

/** Colours one scan in a worker of its own; `progress` is the share of it that is done. */
function colorOne(request: ColorRequest, progress: (share: number) => void): Promise<void> {
  const worker = new Worker(scope.location.href, { type: 'module', name: COLORER });
  return new Promise<void>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ColorResponse>) => {
      if (data.type === 'progress') return progress(data.done / data.of);
      worker.terminate();
      if (data.type === 'colored') resolve();
      else reject(errorOf(data.trouble));
    };
    worker.onerror = ({ message }) => {
      worker.terminate();
      reject(new Error(message ?? 'A worker stopped.'));
    };
    worker.postMessage(request);
  });
}

/** The share of the bar that colouring takes, when there is any. */
const COLORING = 0.3;

/** A scan's file and its photographs, as the page gave them. */
type ColorGiven = Pick<ColorRequest, 'file' | 'photographs'>;

/** The scans of a job that have photographs (D31). */
function toColor(files: FoundCloud['files'], chosen: ReadonlyMap<ByteFile, CloudFile>): ScanToColor<ColorGiven>[] {
  return scansToColor(files, (at) => {
    const { file, photographs = [] } = chosen.get(files[at].file)!;
    return photographs.length === 0 ? null : { file, photographs };
  });
}

function handsHere(): number {
  const { hardwareConcurrency = 2, deviceMemory = 8 } = scope.navigator as WorkerNavigator & { readonly deviceMemory?: number };
  return deviceMemory <= 4 ? 2 : Math.min(MOST_HANDS, Math.max(2, hardwareConcurrency - 1));
}

/** A list has about this many bytes for a point. */
const LINE = 30;

function lead(): void {
  const say = (response: CloudResponse): void => scope.postMessage(response);
  let chosen: ReadonlyMap<ByteFile, CloudFile> = new Map();
  let found: FoundCloud | null = null;
  let source: string | null = null;

  const look = async (files: readonly CloudFile[], of: string | null): Promise<void> => {
    chosen = new Map(files.map((one) => [blobFile(one.file), one]));
    source = of;
    found = await lookInto([...chosen].map(([file, { file: { name }, station, photographs = [] }]) => ({ name, file, station, photographs: photographs.map(({ photograph }) => photograph) })));
    const seen = found.files.map(({ name, file, parts }) => {
      const points = parts.reduce<number | null>((sum, part) => (sum === null || part.points === null ? null : sum + part.points), 0);
      return { name, points, parts: parts.length, about: points ?? Math.ceil(file.size / LINE) };
    });
    const points = seen.reduce((sum, { about }) => sum + about, 0);
    const said = found.files.every(({ parts }) => parts.every(({ box }) => box !== null));
    say({
      type: 'seen',
      cloud: {
        files: seen.map(({ name, points: some, parts }) => ({ name, points: some, parts })),
        refused: found.refused,
        fingerprint: found.fingerprint,
        points,
        // A coloured scan's colours wait on the disk until its tiles are made: 3 bytes a point.
        room: roomToMake(points, said) + 3 * toColor(found.files, chosen).reduce((sum, { part }) => sum + (part.points ?? 0), 0),
        system: systemOf(found),
      },
    });
  };

  const make = async (folder: string): Promise<void> => {
    if (found === null) throw new Error('Nothing was looked into yet.');
    const { files } = found;
    const disk = folderDisk(await folderOf(folder));
    const scans = toColor(files, chosen);
    const coloring = scans.length > 0 ? COLORING : 0;
    const { parts, written } = await colorScans({
      files,
      scans,
      color: ({ part, given: { file, photographs } }, name, progress) => colorOne({ folder, file, part, photographs, name }, progress),
      workers: handsHere(),
      progress: (share) => say({ type: 'progress', part: coloring * share }),
    });
    // The tiles' own job; `source` is the survey job's, which the kept cloud names (D34; field notes PRD D42).
    const tiling = tileJob(
      parts,
      files.flatMap(({ parts: own }, at) => own.map(() => at)),
    );
    const blobs = files.map(({ file }) => chosen.get(file)!.file);
    const hands = Array.from({ length: handsHere() }, (_, id) => startHand({ id, folder, files: blobs, job: tiling }));
    const index = await makeTiles({ job: tiling, hands, remove: (name) => disk.remove(name), progress: (part) => say({ type: 'progress', part: coloring + (1 - coloring) * part }) });
    // The tiles have the colours now.
    for (const name of written) await disk.remove(name);
    say({ type: 'made', cloud: await keepCloud(disk, index, found, source) });
  };

  scope.onmessage = ({ data }: MessageEvent<CloudRequest>) => {
    void (data.type === 'look' ? look(data.files, data.source ?? null) : make(data.folder)).catch((error: unknown) => say({ type: 'failed', trouble: cloudTrouble(error) }));
  };
}

if (scope.name === HAND) hand();
else if (scope.name === COLORER) colorer();
else lead();
