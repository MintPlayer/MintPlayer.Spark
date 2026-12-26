// node manifest.mjs <outDir> <target.json> — one manifest for the bank: every output file names its source, author,
// licence, hash and changes; a set lists the downloaded files it was made from.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [outDir, target] = process.argv.slice(2);
const read = async (file) => JSON.parse(await readFile(join(outDir, file), "utf8"));
const instruments = JSON.parse(await readFile(new URL("instruments.json", import.meta.url), "utf8"));
const sets = [], files = [];

for (const instrument of instruments) {
    for (const variant of Object.keys(instrument.variants)) {
        const m = await read(`${instrument.id}.${variant}.manifest.json`);
        let set = sets.find((s) => s.id === m.id);
        if (!set) sets.push((set = { id: m.id, commit: m.source.commit, sfz: m.source.sfz, licenceFiles: m.source.licenceFiles, inputs: [] }));
        for (const input of m.inputs) if (!set.inputs.some((i) => i.path === input.path)) set.inputs.push(input);
        for (const output of m.outputs) {
            files.push({
                file: output.file, set: m.id, name: m.name, variant, format: output.format, program: m.program, drum: m.drum, playerGainDb: m.playerGainDb,
                bytes: output.bytes, sha256: output.sha256, source: `${m.source.url}/tree/${m.source.commit}`, author: m.author,
                licence: m.licence, licenceUrl: m.licenceUrl, changes: m.changes,
            });
        }
    }
}

// GeneralUser GS: the seven presets of the example ten-instrument song.
const commit = "684543d5e5efaef08d02be50dcda8d552478fa60";
const gu = await read("gu/gu.summary.json");
for (const row of gu.rows.filter((r) => !r.drum && [33, 24, 27, 73, 56, 65, 89].includes(r.program))) {
    for (const output of row.outputs) {
        files.push({
            file: output.file, set: "generaluser-gs", name: row.preset, variant: "split", format: output.format, program: row.program, drum: false, playerGainDb: 0,
            bytes: output.bytes, sha256: output.sha256, source: `https://github.com/mrbumpy409/GeneralUser-GS/tree/${commit}`,
            author: "S. Christian Collins", licence: "GeneralUser GS License v2.0",
            licenceUrl: `https://github.com/mrbumpy409/GeneralUser-GS/blob/${commit}/documentation/LICENSE.txt`,
            caveat: "The author cannot be certain of the origin of every sample.",
            changes: ["One preset split out of the bank", ...(output.format === "sf2" ? [] : ["Samples re-encoded as Ogg Vorbis"])],
        });
    }
}

const tools = { spessasynth_core: "4.4.16", ffmpeg: "8.0.1", node: process.versions.node };
await writeFile(target, JSON.stringify({ schema: 1, tools, sets, files }, null, 1) + "\n");
console.log("sets", sets.length, "files", files.length);
