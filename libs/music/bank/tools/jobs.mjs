// What has to be made: one job per instrument or kit of the bank. Synths need no file and have no job.
import { GROUPS, KITS, PROGRAMS } from './gm.mjs';
import { DRUMS, RECORDED, SYNTHS } from './recipes.mjs';

export const instrumentId = (drums, program) => (drums ? `drums:${program}` : `gm:${program}`);
export const slugOf = (drums, program) => `${drums ? 'drums' : 'gm'}${String(program).padStart(3, '0')}`;
export const nameKeyOf = (drums, program) => `instruments.${drums ? 'drums' : 'gm'}${program}`;

/** Every instrument of the bank in the order it is listed, with where its sound comes from. */
export function allInstruments() {
    const melodic = PROGRAMS.map((p) => {
        const recipe = RECORDED.find((r) => r.program === p.program);
        const patch = SYNTHS[p.program];
        return { ...p, drums: false, source: recipe ? 'recording' : patch ? 'synth' : 'generaluser', recipe, patch };
    });
    const kits = KITS.map((k) => ({ ...k, drums: true, source: k.program === DRUMS.program ? 'recording' : 'generaluser', recipe: k.program === DRUMS.program ? DRUMS : undefined }));
    return [...melodic, ...kits].map((i) => ({ ...i, id: instrumentId(i.drums, i.program), slug: slugOf(i.drums, i.program) }));
}

export { GROUPS };
