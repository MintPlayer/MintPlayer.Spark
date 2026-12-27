/** The construct one would write first. Kept to show what the builder does with it (see README). */
export const naiveUrl = (): string => new URL('./engine/engine.worklet.ts', import.meta.url).href;
