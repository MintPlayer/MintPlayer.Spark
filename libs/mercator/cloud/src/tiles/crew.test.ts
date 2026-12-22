import { describe, expect, it } from 'vitest';
import { CloudFileError } from '../file';
import { keepCloud, keptIn } from '../kept';
import { lookInto } from '../look';
import { fixture, memoryDisk, memoryFile, textFile } from '../testing';
import { doTask, RemoteHand, type CrewAnswer, type CrewAsk } from './crew';
import { makeTiles, tileJob, type TileHand } from './make';
import { TileWorker } from './worker';

/** A worker on the other side: what goes there and back is copied, as the browser does. */
function across(worker: TileHand): RemoteHand {
  const hand: RemoteHand = new RemoteHand({ postMessage: (ask) => void doTask(worker, { postMessage: (said) => hand.heard(structuredClone(said) as CrewAnswer) }, structuredClone(ask) as CrewAsk) });
  return hand;
}

describe('a crew of workers', () => {
  it('makes a cloud, which its folder then has with the names of its parts', async () => {
    const found = await lookInto([
      { name: 'station.e57', file: memoryFile(fixture('two-scans.e57')) },
      { name: 'list.xyz', file: memoryFile(textFile('1 2 3\n2 2 3\n3 2 3\n')) },
    ]);
    const parts = found.files.flatMap((file) => file.parts);
    const files = found.files.map(({ file }) => file);
    const job = tileJob(parts, found.files.flatMap((file, at) => file.parts.map(() => at)));
    const disk = memoryDisk();
    expect(await keptIn(disk)).toBeNull();
    const index = await makeTiles({ job, hands: [0, 1].map((id) => across(new TileWorker(id, disk, files, job))), remove: disk.remove });
    const kept = await keepCloud(disk, index, found);
    expect(await keptIn(disk)).toEqual(kept);
    expect(kept.names.filter((name) => name.startsWith('station.e57: '))).toHaveLength(2);
    expect(kept.names).toContain('list.xyz');
    expect(kept.files.find(({ name }) => name === 'list.xyz')!.points).toBe(3);
    expect(kept.files.reduce((sum, { points }) => sum + points, 0)).toBe(index.count);
    expect(kept.scans).toBeUndefined();

    // A job's scans keep their job and, part by part, their station: the drawing's corrections of the job move them (docs/mercator_field_scans_PRD.md D34).
    const station = { record: 34, place: { x: 150000, y: 170000, z: 20 }, instrumentHeight: 1.6, refraction: 0.13, lambert: true };
    const scanned = { files: found.files.map((file) => (file.name === 'station.e57' ? { ...file, station } : file)) };
    const ofJob = await keepCloud(memoryDisk(), index, scanned, 'a'.repeat(32));
    expect(ofJob.scans).toEqual({ source: 'a'.repeat(32), stations: found.files.flatMap(({ name, parts }) => parts.map(() => (name === 'station.e57' ? 34 : null))) });
  });

  it('tells what went wrong on the other side', async () => {
    const failing = (error: unknown): RemoteHand => across({ run: () => Promise.reject(error) });
    const ask = { kind: 'close', ask: { all: true } } as const;
    await expect(failing(new CloudFileError('damaged', 'It ends too soon.')).run(ask)).rejects.toMatchObject({ problem: 'damaged', message: 'It ends too soon.' });
    await expect(failing(new DOMException('No room.', 'QuotaExceededError')).run(ask)).rejects.toMatchObject({ problem: 'full' });
    await expect(failing(new Error('A fault of ours.')).run(ask)).rejects.toThrow('A fault of ours.');
  });

  it('gives up what a lost worker was asked, and asks it nothing more', async () => {
    const asked: unknown[] = [];
    const hand = new RemoteHand({ postMessage: (ask) => asked.push(ask) });
    const waiting = hand.run({ kind: 'close', ask: { all: true } });
    hand.lost(new Error('It ran out of memory.'));
    await expect(waiting).rejects.toThrow('out of memory');
    await expect(hand.run({ kind: 'close', ask: { all: true } })).rejects.toThrow('out of memory');
    expect(asked).toHaveLength(1);
  });
});
