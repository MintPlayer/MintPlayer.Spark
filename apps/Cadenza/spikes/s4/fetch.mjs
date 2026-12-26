// node fetch.mjs <dataDir> — downloads only the text files and samples the variants in instruments.json use.
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { dirname, join, posix, resolve } from "node:path";
import { preprocess, parse, playable, select } from "./sfz.mjs";

export async function loadSet(instrument, dataDir) {
    const { repo, commit, sfz, onlySamples } = instrument.source;
    const dir = resolve(dataDir, instrument.id);
    async function get(path) {
        // Paths come from downloaded SFZ files: never let one leave the set's folder.
        const clean = posix.normalize(path.replaceAll("\\", "/"));
        if (clean.startsWith("..") || posix.isAbsolute(clean) || clean.includes(":")) throw new Error(`unsafe path ${path}`);
        const file = join(dir, clean);
        try {
            await access(file);
        } catch {
            const url = `https://raw.githubusercontent.com/${repo}/${commit}/${clean.split("/").map(encodeURIComponent).join("/")}`;
            const response = await fetch(url);
            if (!response.ok) throw new Error(`${response.status} ${url}`);
            await mkdir(dirname(file), { recursive: true });
            await writeFile(file, Buffer.from(await response.arrayBuffer()));
        }
        return file;
    }
    const text = await preprocess(sfz, async (p) => readFile(await get(p), "utf8"));
    const { control, regions } = parse(text);
    let usable = playable(regions, control);
    if (onlySamples) usable = usable.filter((r) => r.sample.replaceAll("\\", "/").includes(onlySamples));
    const samplePath = (r) => posix.join(posix.dirname(sfz), (control.default_path ?? "").replaceAll("\\", "/"), r.sample.replaceAll("\\", "/"));
    return { control, regions, usable, get, samplePath };
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
    const dataDir = process.argv[2];
    const instruments = JSON.parse(await readFile(new URL("instruments.json", import.meta.url), "utf8"));
    for (const instrument of instruments) {
        const set = await loadSet(instrument, dataDir);
        const paths = new Set();
        for (const variant of Object.values(instrument.variants)) {
            for (const zone of select(set.usable, variant)) paths.add(set.samplePath(zone.r));
        }
        for (const file of instrument.source.licenceFiles) await set.get(file);
        const queue = [...paths];
        await Promise.all(Array.from({ length: 6 }, async () => {
            for (let p; (p = queue.pop()); ) await set.get(p);
        }));
        console.log(instrument.id, "regions", set.regions.length, "playable", set.usable.length, "samples", paths.size);
    }
}
