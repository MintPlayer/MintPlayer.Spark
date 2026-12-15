/**
 * The repository's files, for the specs that read a template, a font or the app's own sources (found by CI on PR #852, 2026-12-15).
 *
 * The app's test target (Angular's unit-test builder) bundles every spec for the browser, where an import of `node:fs` does not resolve,
 * and writes the bundle to a folder of its own, so `__dirname` is not the spec's folder. The specs run in Node all the same. So the
 * built-in modules are taken when a spec runs, not imported, and a path counts from the repository's root: the folder with `nx.json`, at
 * or above the one the tests run in (the root on CI, the app's folder for a run of its own).
 *
 * The spec build has no Node types either (the app's code is not to lean on them), so what this file uses of Node is typed here.
 */
interface Fs {
  existsSync(path: string): boolean;
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string, options: { withFileTypes: true }): { readonly name: string; isDirectory(): boolean }[];
}

interface Path {
  join(...parts: string[]): string;
  dirname(path: string): string;
}

interface NodeProcess {
  cwd(): string;
  getBuiltinModule(id: string): unknown;
}

const node = (): NodeProcess => (globalThis as unknown as { process: NodeProcess }).process;
const fs = (): Fs => node().getBuiltinModule('node:fs') as Fs;
const path = (): Path => node().getBuiltinModule('node:path') as Path;

let root: string | null = null;

/** The repository's root folder. */
export function repoRoot(): string {
  if (root !== null) return root;
  let folder = node().cwd();
  while (!fs().existsSync(path().join(folder, 'nx.json'))) {
    const parent = path().dirname(folder);
    if (parent === folder) throw new Error(`There is no nx.json at or above ${node().cwd()}.`);
    folder = parent;
  }
  root = folder;
  return folder;
}

/** A path inside the repository, from its root: `repoPath('libs', 'mercator', 'cad', 'templates', 'new-drawing.dxf')`. */
export const repoPath = (...parts: string[]): string => path().join(repoRoot(), ...parts);

/** A file's bytes. */
export const readRepoBytes = (...parts: string[]): Uint8Array => new Uint8Array(fs().readFileSync(repoPath(...parts)));

/** A file's text. */
export const readRepoText = (...parts: string[]): string => fs().readFileSync(repoPath(...parts), 'utf8');

/**
 * A font loader that reads the fonts the app serves from `public/fonts`. The text library's own (`test-support.ts`) finds them from its
 * file's place, which a bundled spec doesn't have.
 */
export const diskLoader = async (id: string): Promise<Uint8Array> => readRepoBytes('apps', 'Mercator', 'Mercator', 'ClientApp', 'public', 'fonts', id);

/** The new-drawing template's bytes, which most of the specs that need a real drawing start from. */
export const newDrawingBytes = (): Uint8Array => readRepoBytes('libs', 'mercator', 'cad', 'templates', 'new-drawing.dxf');

/**
 * The files below a folder of the repository, at any depth: the folder and the files are paths from the root with forward slashes
 * (`apps/Mercator/Mercator/ClientApp/src/app`). A file or a folder whose path `skip` matches is left out, a folder with all it holds.
 */
export function repoFiles(folder: string, skip: RegExp = /(^|\/)node_modules(\/|$)/): string[] {
  const walk = (relative: string): string[] =>
    fs()
      .readdirSync(repoPath(relative), { withFileTypes: true })
      .flatMap((entry) => {
        const child = `${relative}/${entry.name}`;
        if (skip.test(child)) return [];
        return entry.isDirectory() ? walk(child) : [child];
      });
  return walk(folder);
}

/** The app's own folder, as `repoFiles` takes it. */
export const APP_FOLDER = 'apps/Mercator/Mercator/ClientApp/src/app';
