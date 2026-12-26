// Downloads a set's files by their pinned commit, only those that are used, and notes the hash of each.
// Downloads are untrusted data: they go into <dataDir>/<set>, never near these scripts.
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { parse, playable, preprocess } from './sfz.mjs';
import { SETS } from './sources.mjs';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function openSet(id, dataDir) {
    const set = SETS[id];
    const dir = resolve(dataDir, id);
    /** path -> sha256 of every file that was asked for. */
    const used = new Map();
    async function get(path) {
        // Paths come from downloaded SFZ files: never let one leave the set's folder.
        const clean = posix.normalize(path.replaceAll('\\', '/'));
        if (clean.startsWith('..') || posix.isAbsolute(clean) || clean.includes(':')) throw new Error(`unsafe path ${path}`);
        const file = join(dir, clean);
        try {
            await access(file);
        } catch {
            const url = `https://raw.githubusercontent.com/${set.repo}/${set.commit}/${clean.split('/').map(encodeURIComponent).join('/')}`;
            const response = await fetch(url);
            if (!response.ok) throw new Error(`${response.status} ${url}`);
            await mkdir(dirname(file), { recursive: true });
            // Renamed into place, so that a broken download is never taken for a file, and two processes do not write one.
            const partial = `${file}.${process.pid}.part`;
            await writeFile(partial, Buffer.from(await response.arrayBuffer()));
            await rename(partial, file);
        }
        if (!used.has(clean)) used.set(clean, sha256(await readFile(file)));
        return file;
    }
    return { id, set, dir, used, get };
}

/** The regions of an SFZ file that sound on a plain note-on, and where their samples are. */
export async function loadSfz(source, sfz, only) {
    const text = await preprocess(sfz, async (path) => readFile(await source.get(path), 'utf8'));
    const { control, regions } = parse(text);
    let usable = playable(regions, control);
    if (only !== undefined) usable = usable.filter((r) => r.sample.replaceAll('\\', '/').includes(only));
    const folder = (control.default_path ?? '').replaceAll('\\', '/');
    const samplePath = (region) => posix.join(posix.dirname(sfz), folder, region.sample.replaceAll('\\', '/'));
    return { control, regions: usable, samplePath };
}

/** Runs `work` over `items`, a few at once. */
export async function pooled(items, size, work) {
    const queue = [...items];
    await Promise.all(Array.from({ length: size }, async () => {
        while (queue.length > 0) await work(queue.shift());
    }));
}
