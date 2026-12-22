import { type JobRecords, viewOf } from './job-records';

// The photographs of a Trimble SX10 in a `.job` (docs/mercator_trimble_files.md §6, docs/mercator_field_scans_PRD.md D31, F18): which file, taken in which
// direction, with which camera. A scan has a panorama (`0x8e`, the second version, which names the scan), and a photograph (`0x8c`) names its panorama.
// Only the overview camera's photographs are taken, whose lens is f-theta: the telescope camera's are a handful, and see little. A record that isn't as
// every real one is leaves its photograph out: the scan's points that only it saw keep the grey of their brightness, which is safer than a colour
// put in the wrong place.

const PHOTOGRAPH = 0x8c;
const PANORAMA = 0x8e;
const CAMERA = 0xb0;
const DESIGN = 0xb1;
/** The kind of a camera record (`0xb0`) at 5: the overview camera. */
const OVERVIEW = 4;
/** The kind of lens in a camera's design (`0xb1`): f-theta. */
const F_THETA = 1;

export type PhotoVector = readonly [number, number, number];

/** A camera at a station (`0xb0`). Its photographs are f-theta: the angle from the axis grows with the distance from the main point. */
export interface PhotoCamera {
  /** k3, k5 and k7: the angle is t = t₀ (1 + k3 t₀² + k5 t₀⁴ + k7 t₀⁶), with t₀ the distance from the main point over the focal length. */
  readonly distortion: readonly [number, number, number];
  /** The decentering distortion, as the record has it. */
  readonly decentering: readonly [number, number];
  /** The main point, in pixels from the picture's top left corner. */
  readonly main: { readonly column: number; readonly row: number };
  /** In pixels. */
  readonly focal: number;
  /** Where the camera is from the instrument's axis, in metres, as the telescope's turn finds it. */
  readonly offset: PhotoVector;
  /** How it is turned against the telescope: a rotation vector, whose direction is the axis and whose length the angle. */
  readonly turn: PhotoVector;
}

/** A photograph (`0x8c`) of a scan's panorama. */
export interface ScanPhotograph {
  /** The id of its record. */
  readonly record: number;
  /** The file's name, in the folder `<job> Files`. */
  readonly file: string;
  readonly width: number;
  readonly height: number;
  /** Taken in face 2: the picture is upside down. */
  readonly upsideDown: boolean;
  /** How the telescope was turned: a rotation vector. */
  readonly turn: PhotoVector;
  readonly camera: PhotoCamera;
}

const isVector = (values: readonly number[]): boolean => values.every(Number.isFinite);

/** The text that starts at `from` and ends with a 0, and where that 0 is; null when no 0 ends it. */
function textAt(body: Uint8Array, from: number): { readonly text: string; readonly end: number } | null {
  const end = body.indexOf(0, from);
  return end < 0 ? null : { text: String.fromCharCode(...body.subarray(from, end)), end };
}

/** A camera record whose photographs can be coloured from: the overview camera, with an f-theta lens. */
function cameraOf(records: JobRecords, record: number): PhotoCamera | null {
  const frame = records.at(record, CAMERA);
  if (frame === undefined || frame.body.length < 145 || frame.body[5] !== OVERVIEW) return null;
  const view = viewOf(frame);
  const at = (offset: number): number => view.getFloat64(offset, true);
  const design = records.at(view.getUint32(1, true), DESIGN);
  const named = design === undefined ? null : textAt(design.body, 1);
  // Height, width and the size of a pixel follow the design's name; the kind of lens comes 13 bytes after it.
  if (design === undefined || named === null || design.body.length <= named.end + 13 || design.body[named.end + 13] !== F_THETA) return null;
  const camera: PhotoCamera = {
    distortion: [at(25), at(33), at(41)],
    decentering: [at(57), at(65)],
    main: { column: -at(73), row: -at(81) },
    focal: -at(89),
    offset: [at(97), at(105), at(113)],
    turn: [at(121), at(129), at(137)],
  };
  const fits = isVector([...camera.distortion, ...camera.decentering, camera.main.column, camera.main.row, camera.focal, ...camera.offset, ...camera.turn]);
  return fits && camera.focal > 0 && camera.main.column > 0 && camera.main.row > 0 ? camera : null;
}

/** The scan whose panorama this is: the id at 1 of its last version, which is 0 before the scan was made. */
function scanOfPanorama(records: JobRecords, record: number): number | null {
  const frame = records.at(record, PANORAMA);
  if (frame === undefined || frame.body.length < 24) return null;
  const scan = viewOf(frame).getUint32(1, true);
  return scan === 0 ? null : scan;
}

/** Every photograph that can be coloured from, by the id of its scan's record, each list in the order they were taken. */
export function readPhotographs(records: JobRecords): ReadonlyMap<number, readonly ScanPhotograph[]> {
  const byScan = new Map<number, ScanPhotograph[]>();
  const seen = new Set<number>();
  const cameras = new Map<number, PhotoCamera | null>();
  for (const { type, seq } of records.frames) {
    if (type !== PHOTOGRAPH || seen.has(seq)) continue;
    seen.add(seq);
    const frame = records.at(seq, PHOTOGRAPH)!;
    const { body } = frame;
    const name = body.length > 22 ? textAt(body, 22) : null;
    if (name === null || name.text === '' || body.length < name.end + 94) continue;
    const view = viewOf(frame);
    const e = name.end;
    const scan = scanOfPanorama(records, view.getUint32(17, true));
    const cameraRecord = view.getUint32(9, true);
    if (!cameras.has(cameraRecord)) cameras.set(cameraRecord, cameraOf(records, cameraRecord));
    const camera = cameras.get(cameraRecord)!;
    const [width, height] = [view.getUint32(e + 19, true), view.getUint32(e + 23, true)];
    const turn: PhotoVector = [view.getFloat64(e + 70, true), view.getFloat64(e + 78, true), view.getFloat64(e + 86, true)];
    const upsideDown = body[e + 45];
    if (scan === null || camera === null || width === 0 || height === 0 || width > 1 << 14 || height > 1 << 14 || upsideDown > 1 || !isVector(turn)) continue;
    const list = byScan.get(scan) ?? [];
    list.push({ record: seq, file: name.text, width, height, upsideDown: upsideDown === 1, turn, camera });
    byScan.set(scan, list);
  }
  return byScan;
}

type Matrix = readonly number[];

/** The matrix of a rotation vector, row after row (Rodrigues). */
function turnMatrix([x, y, z]: PhotoVector): Matrix {
  const angle = Math.hypot(x, y, z);
  if (angle < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [kx, ky, kz] = [x / angle, y / angle, z / angle];
  const [s, c] = [Math.sin(angle), Math.cos(angle)];
  const t = 1 - c;
  return [c + kx * kx * t, kx * ky * t - kz * s, kx * kz * t + ky * s, ky * kx * t + kz * s, c + ky * ky * t, ky * kz * t - kx * s, kz * kx * t - ky * s, kz * ky * t + kx * s, c + kz * kz * t];
}

const product = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 9 }, (_, i) => a[i - (i % 3)] * b[i % 3] + a[i - (i % 3) + 1] * b[(i % 3) + 3] + a[i - (i % 3) + 2] * b[(i % 3) + 6]);

const applied = (m: Matrix, [x, y, z]: PhotoVector): PhotoVector => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];

/** Where a point is in a photograph: its pixel, column and row from the top left, as fractions. */
export interface PhotoPixel {
  readonly column: number;
  readonly row: number;
  /** The angle between the point and the camera's axis, in radians: the photograph whose axis is nearest sees the point best. */
  readonly off: number;
}

/** The axis of the camera when it took the photograph, in the scan's directions: east, north and up. */
export function photographAxis(photo: ScanPhotograph): PhotoVector {
  return applied(product(turnMatrix(photo.turn), turnMatrix(photo.camera.turn)), [0, 0, -1]);
}

/** Beyond this angle from its axis no point is in a photograph: the overview camera sees about 36° to its corners. */
const WIDEST = 1.2;

/**
 * Where a scan's point falls in a photograph (docs/mercator_trimble_files.md §6, "From a pixel to a direction", the other way round). The point is
 * in metres from the instrument's axis, east, north and up, as the scan has it. Null when the photograph doesn't show it.
 */
export function photographProjector(photo: ScanPhotograph): (x: number, y: number, z: number) => PhotoPixel | null {
  const { camera, width, height, upsideDown } = photo;
  const telescope = turnMatrix(photo.turn);
  const m = product(telescope, turnMatrix(camera.turn));
  // The camera isn't in the axis: it turns with the telescope.
  const [ox, oy, oz] = applied(telescope, camera.offset);
  const [k3, k5, k7] = camera.distortion;
  const { focal, main } = camera;
  const widest = Math.cos(WIDEST);
  return (x, y, z) => {
    const [vx, vy, vz] = [x - ox, y - oy, z - oz];
    const length = Math.hypot(vx, vy, vz);
    // In the camera: the transpose of its turn, applied.
    const cz = (m[2] * vx + m[5] * vy + m[8] * vz) / length;
    if (!(-cz > widest)) return null;
    const cx = (m[0] * vx + m[3] * vy + m[6] * vz) / length;
    const cy = (m[1] * vx + m[4] * vy + m[7] * vz) / length;
    const off = Math.acos(-cz);
    // t₀ from the angle, by Newton's method: the distortion is small, so t₀ = t is near.
    let t0 = off;
    for (let i = 0; i < 4; i++) {
      const q = t0 * t0;
      t0 -= (t0 * (1 + q * (k3 + q * (k5 + q * k7))) - off) / (1 + q * (3 * k3 + q * (5 * k5 + q * 7 * k7)));
    }
    const sine = Math.hypot(cx, cy);
    const scale = sine < 1e-12 ? 0 : (t0 * focal) / sine;
    let row = cx * scale + main.row - 0.5;
    let column = cy * scale + main.column - 0.5;
    if (upsideDown) {
      row = height - 1 - row;
      column = width - 1 - column;
    }
    return row > -0.5 && row < height - 0.5 && column > -0.5 && column < width - 0.5 ? { column, row, off } : null;
  };
}
