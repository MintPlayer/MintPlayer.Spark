// The engine's own sources, bundled for Node, so that the bank is measured and listened to through exactly what the app plays.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const engine = fileURLToPath(new URL('../../engine', import.meta.url));

let loading;

export function loadEngine() {
    loading ??= (async () => {
        const outfile = join(await mkdtemp(join(tmpdir(), 'bank-engine-')), 'engine.mjs');
        await esbuild.build({
            stdin: {
                contents: "export * from './src/soundfont-source'; export * from './src/synths'; export * from './src/headless';",
                resolveDir: engine,
                loader: 'ts',
            },
            outfile,
            bundle: true,
            format: 'esm',
            platform: 'node',
            target: 'es2022',
            logLevel: 'error',
            // Some packages of the bundle ask for Node's modules the old way.
            banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
        });
        return import(pathToFileURL(outfile).href);
    })();
    return loading;
}

export const RATE = 48_000;

/** Renders notes { source, id, output, key, velocity, at, length } (seconds) into `outputs` stereo pairs. */
export function renderNotes(sources, notes, outputs, seconds) {
    const frames = Math.ceil(seconds * RATE);
    const result = Array.from({ length: outputs }, () => [new Float32Array(frames), new Float32Array(frames)]);
    const events = notes
        .flatMap((n) => [
            { at: Math.round(n.at * RATE), on: true, note: n },
            { at: Math.round((n.at + n.length) * RATE), on: false, note: n },
        ])
        .sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on));
    let next = 0;
    for (let at = 0; at < frames;) {
        while (next < events.length && events[next].at <= at) {
            const { on, note } = events[next++];
            if (on) note.source.noteOn(note.output, note.id, note.key, note.velocity);
            else note.source.noteOff(note.output, note.key);
        }
        const count = Math.min(128, frames - at, next < events.length ? events[next].at - at : 128);
        for (const source of sources) source.render(result, at, count);
        at += count;
    }
    return result;
}

/** A source of the engine holding one instrument. */
export async function sourceOf(data) {
    const { SoundFontSource, SynthSource } = await loadEngine();
    const source = data.kind === 'synth' ? new SynthSource(RATE) : new SoundFontSource(RATE, 256);
    await source.ready;
    source.load('it', data);
    return source;
}

/** Renders one instrument: each note { key, velocity, at, length }. Returns [left, right]. */
export async function play(data, notes, seconds) {
    const source = await sourceOf(data);
    return renderNotes([source], notes.map((n) => ({ ...n, source, id: 'it', output: 0 })), 1, seconds)[0];
}
