// node snr.mjs <outDir> — signal to noise of every Vorbis sample against its SF2 twin.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core";

const outDir = process.argv[2];
await BasicSoundBank.ready;
const load = async (file) => SoundBankLoader.fromArrayBuffer(new Uint8Array(await readFile(join(outDir, file))).buffer);
for (const file of (await readdir(outDir)).filter((f) => f.endsWith(".sf2"))) {
    const reference = await load(file);
    for (const quality of ["q6", "q2"]) {
        const bank = await load(file.replace(/sf2$/, `${quality}.sf3`));
        const snr = reference.samples.map((s) => {
            const a = s.getAudioData(), b = bank.samples.find((o) => o.name === s.name).getAudioData();
            let signal = 1e-12, noise = 1e-12;
            for (let i = 0; i < a.length; i++) {
                signal += a[i] ** 2;
                noise += (a[i] - b[i]) ** 2;
            }
            return 10 * Math.log10(signal / noise);
        }).sort((x, y) => x - y);
        console.log(file, quality, "median", snr[snr.length >> 1].toFixed(1), "worst", snr[0].toFixed(1), "dB");
    }
}
