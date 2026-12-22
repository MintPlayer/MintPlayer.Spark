/// <reference lib="webworker" />
import {
  blobFile,
  cloudTrouble,
  doTask,
  folderDisk,
  keepCloud,
  lookInto,
  makeTiles,
  RemoteHand,
  roomToMake,
  tileJob,
  TileWorker,
  type ByteFile,
  type CrewAnswer,
  type CrewAsk,
  type FoundCloud,
  type TileJob,
} from '@mintplayer/mercator-cloud';
import { cloudFolder } from './cloud-folders';
import type { CloudFile, CloudRequest, CloudResponse } from './cloud.protocol';
import { systemOf } from './cloud-system';

// Opens a point cloud (docs/mercator_point_clouds_PRD.md D3, D4). The page starts one of these, which looks into the files and divides the work; it starts
// some more of itself, each of which reads pieces of the files and makes tiles. Stopping the first one stops them all.

/** The name of those that do the work. */
const HAND = 'cloud-hand';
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
  let job: string | null = null;

  const look = async (files: readonly CloudFile[], of: string | null): Promise<void> => {
    chosen = new Map(files.map((one) => [blobFile(one.file), one]));
    job = of;
    found = await lookInto([...chosen].map(([file, { file: { name }, station }]) => ({ name, file, station })));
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
        room: roomToMake(points, said),
        system: systemOf(found),
      },
    });
  };

  const make = async (folder: string): Promise<void> => {
    if (found === null) throw new Error('Nothing was looked into yet.');
    const { files } = found;
    const disk = folderDisk(await folderOf(folder));
    const job = tileJob(
      files.flatMap(({ parts }) => parts),
      files.flatMap(({ parts }, at) => parts.map(() => at)),
    );
    const blobs = files.map(({ file }) => chosen.get(file)!.file);
    const hands = Array.from({ length: handsHere() }, (_, id) => startHand({ id, folder, files: blobs, job }));
    const index = await makeTiles({ job, hands, remove: (name) => disk.remove(name), progress: (part) => say({ type: 'progress', part }) });
    say({ type: 'made', cloud: await keepCloud(disk, index, found, job) });
  };

  scope.onmessage = ({ data }: MessageEvent<CloudRequest>) => {
    void (data.type === 'look' ? look(data.files, data.job ?? null) : make(data.folder)).catch((error: unknown) => say({ type: 'failed', trouble: cloudTrouble(error) }));
  };
}

if (scope.name === HAND) hand();
else lead();
