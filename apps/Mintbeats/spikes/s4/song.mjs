// node song.mjs <outDir> — download and decoded size of a ten-instrument song, from the files on disk.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core";

const outDir = process.argv[2];
await BasicSoundBank.ready;
const own = ["salamander-grand", "vsco2-violins", "virtuosity-kit"];
// Finger bass, nylon guitar, clean guitar, flute, trumpet, alto sax, warm pad.
const general = [33, 24, 27, 73, 56, 65, 89].map((p) => `gu/gu.p${String(p).padStart(3, "0")}`);
const decoded = async (file) => {
    const bank = SoundBankLoader.fromArrayBuffer(new Uint8Array(await readFile(join(outDir, file))).buffer);
    return bank.samples.reduce((n, s) => n + s.sampleLength * 4, 0);
};
for (const variant of ["full", "trimmed"]) {
    for (const quality of ["q6", "q2"]) {
        const files = [...own.map((i) => `${i}.${variant}.${quality}.sf3`), ...general.map((g) => `${g}.${quality}.sf3`)];
        let bytes = 0, memory = 0, ownBytes = 0;
        for (const [i, file] of files.entries()) {
            const { size } = await stat(join(outDir, file));
            bytes += size;
            if (i < own.length) ownBytes += size;
            memory += await decoded(file);
        }
        console.log(variant, quality, "download MB", (bytes / 1e6).toFixed(2), "of which own three", (ownBytes / 1e6).toFixed(2), "decoded MB", (memory / 1e6).toFixed(0));
    }
}
