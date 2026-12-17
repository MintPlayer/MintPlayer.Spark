import type { PackModel } from '@mintplayer/mercator-pcb';
import type { Body3DSettings } from '@mintplayer/mercator-snap';

// A library footprint's 3D model (#876, D11, D29): the packs name it by id, the server's mirror holds the bytes, and "Copy to my parts"
// fetches them here and stores them as a file of the user's own footprint drawing, so a copy needs nothing from the pack afterwards.

/** The model endpoint (`GET /api/mercator/models/{id}`, `GetModelEndpoint`). */
export const MODEL_URL = '/api/mercator/models/';

/**
 * What asking the mirror for a footprint's model came to.
 * - `none`: the footprint names no model, so its copy has the generated body.
 * - `ready`: the file, and the model's placement.
 * - `downloading`: the mirror has not got it yet (202): the copy waits, it is never made without it.
 * - `unavailable`: the mirror cannot get it (503, no mirror, a network error, a model the packs name and the mirror does not know):
 *   the copy has the generated body, and says so.
 */
export type ModelFetch =
  | { readonly state: 'none' }
  | { readonly state: 'ready'; readonly file: Blob; readonly model: PackModel }
  | { readonly state: 'downloading' }
  | { readonly state: 'unavailable' };

/** Fetches a footprint's model from the mirror. Never throws: every failure is a state. */
export async function fetchModel(model: PackModel | null | undefined, fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<ModelFetch> {
  if (model === null || model === undefined || model.sha256 === '') return { state: 'none' };
  try {
    const response = await fetcher(`${MODEL_URL}${encodeURIComponent(model.sha256)}`);
    if (response.status === 202) return { state: 'downloading' };
    if (!response.ok) return { state: 'unavailable' };
    const file = await response.blob();
    return file.size > 0 ? { state: 'ready', file, model } : { state: 'unavailable' };
  } catch {
    return { state: 'unavailable' };
  }
}

/** The body a copied footprint gets: the model as a file of the copy (its drawing key and file id), placed as the library placed it. */
export function modelBody(model: PackModel, drawing: string, file: string): Body3DSettings {
  return {
    height: 0,
    drawing,
    file,
    format: 'step',
    offset: [model.offsetX, model.offsetY, model.offsetZ],
    rotation: [model.rotateX, model.rotateY, model.rotateZ],
    scale: model.scale > 0 ? model.scale : 1,
  };
}

/** A file name for the model in the copy's drawing: the footprint's name, which a library may fill with characters a file name has no use for. */
export const modelFileName = (footprintName: string): string => `${footprintName.replace(/[^A-Za-z0-9._-]+/g, '_') || 'model'}.step`;
