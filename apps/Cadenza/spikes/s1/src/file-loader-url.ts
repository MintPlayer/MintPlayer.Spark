/** The worklet bundled beforehand by tools/build-worklet.mjs, emitted by Angular as media/…-HASH.js. */
import url from './generated/engine.worklet.js' with { loader: 'file' };

export const fileLoaderUrl = (): string => new URL(url, document.baseURI).href;
