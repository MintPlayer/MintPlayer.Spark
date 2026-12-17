import { mat4Multiply, mat4RotateX, readGltf, readObj, stepModel, type Model3D, type OcctResult } from '@mintplayer/mercator-view3d';
import type { PcbModelFile } from '../annotate/annotation.protocol';

/** occt-import-js's module (§5.10 T2): it reads a STEP file into meshes, in mm. */
interface OcctModule {
  ReadStepFile(content: Uint8Array, params: null): OcctResult;
}

type OcctInit = (options: { locateFile: (name: string) => string }) => Promise<OcctModule>;

/**
 * glTF stands y up (its specification); the board stands z up: a quarter turn about x. OBJ has no rule, and STEP is z up as
 * the CAD programs draw parts; the body's rotation turns any model the other way.
 */
export function zUp(model: Model3D): Model3D {
  const turn = mat4RotateX(Math.PI / 2);
  return { nodes: model.nodes.map((node) => ({ ...node, matrix: mat4Multiply(turn, node.matrix) })) };
}

let occt: Promise<OcctModule> | null = null;

/**
 * occt-import-js, loaded the first time a STEP model is read: its script and its WebAssembly are app assets under `occt/`, never in
 * the bundle (LGPL-2.1, D1, D20). A failed load is tried again the next time.
 */
export function loadOcct(): Promise<OcctModule> {
  occt ??= new Promise<OcctModule>((resolve, reject) => {
    const base = new URL('occt/', document.baseURI).href;
    const script = document.createElement('script');
    script.src = `${base}occt-import-js.js`;
    script.async = true;
    script.onload = () => {
      const init = (globalThis as { occtimportjs?: OcctInit }).occtimportjs;
      if (init === undefined) reject(new Error('occt-import-js did not load.'));
      else init({ locateFile: (name) => `${base}${name}` }).then(resolve, reject);
    };
    script.onerror = () => reject(new Error('occt-import-js did not load.'));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    occt = null;
    throw error;
  });
  return occt;
}

/** A model file's bytes as a model, by the format the body names. */
export async function readModel(format: string, blob: Blob): Promise<Model3D> {
  switch (format) {
    case 'glb':
      return zUp(readGltf(new Uint8Array(await blob.arrayBuffer())));
    case 'gltf':
      return zUp(readGltf(await blob.text()));
    case 'obj':
      return readObj(await blob.text());
    case 'step': {
      const module = await loadOcct();
      const result = module.ReadStepFile(new Uint8Array(await blob.arrayBuffer()), null);
      if (!result.success) throw new Error('The STEP file could not be read.');
      return stepModel(result);
    }
    default:
      throw new Error(`No reader for the model format '${format}'.`);
  }
}

/**
 * The models the 3D window has read, by key (`drawing/file`): each read once in a session, also when the board is drawn again after
 * an edit. A model that fails is null, and its part keeps its box.
 */
export class ModelCache {
  private readonly models = new Map<string, Promise<Model3D | null>>();
  private readonly done = new Map<string, Model3D | null>();

  constructor(private readonly download: (drawing: string, file: string) => Promise<Blob>) {}

  /** The models read so far, of those named. */
  ready(files: readonly PcbModelFile[]): Map<string, Model3D> {
    const ready = new Map<string, Model3D>();
    for (const file of files) {
      const model = this.done.get(file.key);
      if (model) ready.set(file.key, model);
    }
    return ready;
  }

  /** Whether every model named has been tried. */
  settled(files: readonly PcbModelFile[]): boolean {
    return files.every((file) => this.done.has(file.key));
  }

  /** The keys of the models named that could not be read. */
  failed(files: readonly PcbModelFile[]): string[] {
    return files.filter((file) => this.done.has(file.key) && this.done.get(file.key) === null).map((file) => file.key);
  }

  /** Reads every model named that was not tried yet; resolves when all have been. */
  async read(files: readonly PcbModelFile[]): Promise<void> {
    await Promise.all(files.map((file) => this.one(file)));
  }

  private one(file: PcbModelFile): Promise<Model3D | null> {
    let model = this.models.get(file.key);
    if (model === undefined) {
      model = this.download(file.drawing, file.file)
        .then((blob) => readModel(file.format, blob))
        .catch(() => null)
        .then((read) => {
          this.done.set(file.key, read);
          return read;
        });
      this.models.set(file.key, model);
    }
    return model;
  }
}
