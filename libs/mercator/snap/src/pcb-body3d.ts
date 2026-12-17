import { PcbBody3D } from '@mintplayer/mercator-cad';
import type { CommandRun } from './command-session';

// A footprint's 3D body (docs/mercator_pcb_PRD.md §5.10 T4, T6, D20): BODY3D sets it in a footprint drawing, PLACE copies it into the
// design with the footprint, and the 3D view (BOARD3D) draws it. The model file stays a file of its footprint drawing: the body names
// the drawing and the file, and a design downloads it from there.

/** A body as the forms, the payloads and the ops carry it: plain numbers, angles in degrees. */
export interface Body3DSettings {
  /** The generated body's height in mm; 0 takes the assembly type's. */
  readonly height: number;
  /** The footprint drawing that holds the model file (its key), and the file's id there; both empty for none. */
  readonly drawing: string;
  readonly file: string;
  /** glb, gltf, obj or step. */
  readonly format: string;
  readonly offset: readonly [number, number, number];
  /** Degrees about x, then y, then z. */
  readonly rotation: readonly [number, number, number];
  readonly scale: number;
}

/** The formats a model file has, by the type the server sniffed (`MercatorFileSniffer`). */
export const MODEL_FORMATS: Readonly<Record<string, string>> = {
  'model/gltf-binary': 'glb',
  'model/gltf+json': 'gltf',
  'model/obj': 'obj',
  'model/step': 'step',
};

const finite = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);

/** A stored body as settings; null for none. */
export function body3dSettings(body: PcbBody3D | null | undefined): Body3DSettings | null {
  if (body === null || body === undefined) return null;
  return {
    height: body.height,
    drawing: body.drawing,
    file: body.file,
    format: body.format,
    offset: [body.offsetX, body.offsetY, body.offsetZ],
    rotation: [body.rotateX, body.rotateY, body.rotateZ],
    scale: body.scale,
  };
}

/**
 * Settings as a stored body; null for none. A height below 0 is 0 (the assembly type's), a scale that is not above 0 is 1, and a model
 * without its drawing, file or format is no model.
 */
export function storedBody3d(settings: Body3DSettings | null | undefined): PcbBody3D | null {
  if (settings === null || settings === undefined) return null;
  const model = settings.drawing !== '' && settings.file !== '' && settings.format !== '';
  return Object.assign(new PcbBody3D(), {
    height: Math.max(0, finite(settings.height, 0)),
    drawing: model ? settings.drawing : '',
    file: model ? settings.file : '',
    format: model ? settings.format : '',
    offsetX: finite(settings.offset[0], 0),
    offsetY: finite(settings.offset[1], 0),
    offsetZ: finite(settings.offset[2], 0),
    rotateX: finite(settings.rotation[0], 0),
    rotateY: finite(settings.rotation[1], 0),
    rotateZ: finite(settings.rotation[2], 0),
    scale: settings.scale > 0 ? finite(settings.scale, 1) : 1,
  });
}

/** BODY3D's form (§5.10 T6): the footprint's body as it is, from the worker; it answers a {@link Body3DAnswer}. */
export const PCB_BODY3D_DIALOG = 'pcbBody3d';

/** What BODY3D's form answers: the body, or null for none (a generated body of the assembly type's height). */
export interface Body3DAnswer {
  readonly body: Body3DSettings | null;
}

/** BODY3D (§5.10 T6): the footprint's 3D body, its model file and how the model sits on the footprint. */
export const body3dCommand: CommandRun = async (io) => {
  const answer = await io.dialog<Body3DAnswer>({ prompt: 'pcbBody3d', dialog: PCB_BODY3D_DIALOG });
  if (answer !== null) io.modify('pcbBody3d', [], { kind: 'pcb', op: { op: 'body3d', body: answer.body } });
};

/** The page's own 3D view of a design's board (§5.10 T7): BOARD3D opens it. */
export const PCB_BOARD3D = 'pcbBoard3d';
