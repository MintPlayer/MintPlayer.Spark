// Puts the workers' reports together: src/bank.json (what the app needs), src/provenance.json (every input by hash),
// src/translations.json (the names), and the credits' licence texts beside the files to serve.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allInstruments, GROUPS, nameKeyOf } from './jobs.mjs';
import { ffmpegVersion } from './audio.mjs';
import { SETS, SYNTH_SET } from './sources.mjs';
import { openSet } from './fetch.mjs';

const src = fileURLToPath(new URL('../src/', import.meta.url));

const json = (file, value) => writeFile(file, JSON.stringify(value, null, 1) + '\n');

const names = (en, fr, nl) => ({ en, fr, nl });

async function packageVersion(name) {
    const url = new URL(`../../../../node_modules/${name}/package.json`, import.meta.url);
    return JSON.parse(await readFile(url, 'utf8')).version;
}

export async function writeManifest(dataDir, outDir) {
    const instruments = allInstruments();
    const list = [];
    const inputs = {};
    const used = new Set();
    let previous = { inputs: {} };
    try {
        previous = JSON.parse(await readFile(join(src, 'provenance.json'), 'utf8'));
    } catch {
        // The first build.
    }
    for (const i of instruments) {
        const entry = {
            id: i.id,
            nameKey: nameKeyOf(i.drums, i.program),
            program: i.program,
            drums: i.drums,
            group: i.group,
            range: i.range,
            clefs: i.clefs,
            transpose: i.transpose,
            source: i.source,
        };
        if (i.source === 'synth') {
            list.push({ ...entry, sets: [SYNTH_SET.id], patch: i.patch, changes: ['Made in code by us; no samples'] });
            continue;
        }
        let report;
        try {
            report = JSON.parse(await readFile(join(dataDir, '.parts', `${i.slug}.json`), 'utf8'));
        } catch {
            console.warn(`not built yet: ${i.id}`);
            continue;
        }
        for (const input of report.inputs) {
            const key = `${input.set}/${input.path}`;
            const before = previous.inputs[key];
            if (before !== undefined && before !== input.sha256) throw new Error(`${key} is not the file the bank was made from: ${input.sha256}, expected ${before}`);
            inputs[key] = input.sha256;
        }
        for (const set of report.sets) used.add(set);
        list.push({ ...entry, sets: report.sets, changes: report.changes, variants: report.variants });
    }

    const licences = join(outDir, 'licences');
    await mkdir(licences, { recursive: true });
    const sets = [];
    for (const id of [...used].sort()) {
        const set = SETS[id];
        const files = [];
        for (const path of set.licenceFiles) {
            const source = openSet(id, dataDir);
            const from = await source.get(path);
            for (const [file, hash] of source.used) inputs[`${id}/${file}`] = hash;
            const name = `${id}-${path.split('/').at(-1)}`.replace(/(\.\w+)?$/, (ext) => (ext === '.txt' ? ext : `${ext}.txt`));
            await copyFile(from, join(licences, name));
            files.push(`licences/${name}`);
        }
        sets.push({
            id,
            title: set.title,
            author: set.author,
            licence: set.licence,
            licenceUrl: set.licenceUrl,
            source: `https://github.com/${set.repo}/tree/${set.commit}`,
            ...(set.caveat && { caveat: set.caveat }),
            licenceFiles: files,
        });
    }
    sets.push({ ...SYNTH_SET, licenceFiles: [] });

    const translations = {
        instruments: Object.fromEntries(instruments.map((i) => [nameKeyOf(i.drums, i.program).split('.')[1], i.names])),
        instrumentGroups: Object.fromEntries(Object.entries(GROUPS).map(([key, value]) => [key, names(...value)])),
    };
    const tools = { node: process.versions.node, ffmpeg: await ffmpegVersion(), spessasynth_core: await packageVersion('spessasynth_core') };
    const bank = { schema: 1, sets, instruments: list };
    await json(join(src, 'bank.json'), bank);
    await json(join(src, 'provenance.json'), { tools, inputs: Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1))) });
    await json(join(src, 'translations.json'), translations);
    await json(join(outDir, 'manifest.json'), bank);

    // A file that no instrument names any more is left over from an earlier build.
    const named = new Set(list.flatMap((i) => Object.values(i.variants ?? {}).map((v) => v.file)));
    for (const file of await readdir(join(outDir, 'instruments'))) {
        if (!named.has(`instruments/${file}`)) await rm(join(outDir, 'instruments', file));
    }
    console.log('instruments', list.length, 'sets', sets.length, 'inputs', Object.keys(inputs).length);
}
