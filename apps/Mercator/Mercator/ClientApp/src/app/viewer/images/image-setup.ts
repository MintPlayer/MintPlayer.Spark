import type { CloudColors } from '@mintplayer/mercator-cloud';
import { MAX_CUT_PLANES, MAX_FRAME, MAX_LENS, MIN_LENS, THINNEST_CUT, type Cut } from '@mintplayer/mercator-view3d';

/**
 * A drawing's or a project's image zones, cameras and named exports (docs/mercator_image_icon_export_PRD.md D3, D4, D12,
 * docs/mercator_3d_views_PRD.md D6–D9). They are kept in Mercator's database beside the drawing, not in its file, and saved whole. The
 * validation here mirrors `DrawingImageSetupService` on the server, which has the last word.
 */

export type ImageExportFormat = 'ico' | 'cur' | 'png' | 'webset' | 'ani' | 'gif' | 'apng' | 'svg' | 'webp' | 'bmp' | 'jpeg';
export type RowImageFormat = 'bmp' | 'png';

export interface ImagePoint {
  readonly x: number;
  readonly y: number;
}

/** An area of the drawing an image is made from: a page placed on it, in model units, turned by `angle` radians. */
export interface ImageZone {
  readonly id: string;
  readonly name: string;
  readonly centre: ImagePoint;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

/** A place in 3D: millimetres, z up. */
export interface ScenePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One thing in 3D, by its kind and what it is called there. New kinds can follow (terrain). */
export interface SceneRef {
  readonly kind: 'board' | 'drawing' | 'cloud';
  readonly id: string;
  /** Only these layers of it, or of a point cloud the numbers of these parts; none: all of it. */
  readonly layers?: readonly string[];
}

/** What a camera sees (3D views PRD D29). It names what is left out, so what is added to the model later is in its picture. */
export interface CameraScene {
  /** The board that it was placed by, alone and lying where the board's own drawing has it; null: everything that belongs together. */
  readonly board: number | null;
  readonly cases: 'solid' | 'clear' | 'off';
  readonly lids: boolean;
  /** 0: as it is put together; 1: as far apart as it goes. */
  readonly apart: number;
  readonly hidden: readonly SceneRef[];
  /** Of a design with several implementations, the one that is shown. */
  readonly implementations: readonly { readonly design: string; readonly implementation: number }[];
  /** Of a camera in the drawing's own 3D window (D24): how its heights are shown. Null: it was placed among boards and cases. */
  readonly drawing?: CameraDrawing | null;
  /** What is cut open (D21); none of it changes the model. */
  readonly cuts?: readonly SceneCut[];
}

/** A cut in 3D (D19), in millimetres, with heights as they are and not as large as they are shown. */
export interface SceneCut {
  readonly kind: Cut['kind'];
  /** Where a plane or a slice is held, or the middle of a box. */
  readonly at: ScenePoint;
  /** Of a plane it points to what is taken away; a slice lies as much on one side as on the other. A box has none. */
  readonly normal?: ScenePoint | null;
  /** Of a slice. */
  readonly thickness?: number | null;
  /** Of a box: what lies in it stays. */
  readonly size?: ScenePoint | null;
  /** How far a box is turned round the way up, in radians. */
  readonly turn?: number | null;
  /** Of a box that was drawn as a strip: whether that is a level one (a floor plan), or an upright one. */
  readonly level?: boolean | null;
}

/** A cut with a name, kept beside the cameras (D36). A camera has copies of its own, so moving one of these changes no picture. */
export interface SceneSection {
  readonly id: string;
  readonly name: string;
  /** The board whose own numbers the cut is in; null: those of everything that belongs together, or of the drawing. */
  readonly board: number | null;
  /** Made in a drawing's own 3D window or among a project's drawings, and not among boards and cases. */
  readonly drawing: boolean;
  readonly cut: SceneCut;
  /** The drawing that was made of it, of a strip of a point cloud (D44): its key, and the cut as it was then. */
  readonly made?: { readonly drawing: string; readonly cut: SceneCut } | null;
}

/** How many planes each kind takes of a picture. */
export const CUT_PLANES: Readonly<Record<Cut['kind'], number>> = { plane: 1, slice: 2, box: 6 };

export interface CameraDrawing {
  /** How many times larger its heights are shown than they are. */
  readonly stretch: number;
  /** Its heights are shown in colour. */
  readonly byHeight: boolean;
  /** What the colours of point clouds say (docs/mercator_point_clouds_PRD.md D10); null: their own. */
  readonly cloudColors?: CloudColors | null;
}

/** How many times larger heights can be shown. */
export const STRETCHES: readonly number[] = [1, 2, 5, 10];
const MAX_STRETCH = 100;

/** A camera in 3D, always with perspective. */
export interface ImageCamera {
  readonly id: string;
  readonly name: string;
  readonly position: ScenePoint;
  readonly aim: ScenePoint;
  readonly up: ScenePoint;
  /** The focal length in mm, with 36 mm of film along the picture's longer side. */
  readonly lens: number;
  readonly width: number;
  readonly height: number;
  /** `#rrggbb`; null for none. */
  readonly background: string | null;
  readonly scene: CameraScene;
}

/** A view that pictures are made of (D38): a direction and no place, without perspective. */
export interface ImageView {
  readonly id: string;
  readonly name: string;
  /** From the eye into the scene. */
  readonly direction: ScenePoint;
  readonly up: ScenePoint;
  /** So many pixels for a millimetre; null: as large as it fits. */
  readonly scale: number | null;
  /** `#rrggbb`; null for none. */
  readonly background: string | null;
  readonly scene: CameraScene;
}

/** What there is to make images from. */
export interface ImageSources {
  readonly zones: readonly { readonly id: string }[];
  readonly cameras: readonly { readonly id: string }[];
  readonly views?: readonly { readonly id: string }[];
}

/** What an image is made from. */
export interface ImageSource {
  readonly kind: 'zone' | 'camera' | 'view';
  readonly id: string;
}

/** One image of an export. A `source` that is no longer there is reported as missing (D3). */
export interface ImageExportRow {
  readonly width: number;
  readonly height: number;
  readonly source: ImageSource;
  /** For a row of an icon, a cursor or an animated cursor (D12). */
  readonly imageFormat?: RowImageFormat | null;
}

export interface ImageExport {
  readonly id: string;
  readonly name: string;
  readonly format: ImageExportFormat;
  readonly rows: readonly ImageExportRow[];
  /** The animation clip of an animated format. */
  readonly clip?: string | null;
  readonly fps?: number | null;
  readonly loop?: boolean | null;
  /** `#rrggbb`. */
  readonly matte?: string | null;
  /** A cursor's hot spot, as a fraction of the zone. */
  readonly hotspot?: ImagePoint | null;
}

export interface ImageSetup {
  readonly zones: readonly ImageZone[];
  readonly cameras: readonly ImageCamera[];
  readonly exports: readonly ImageExport[];
  readonly sections: readonly SceneSection[];
  readonly views: readonly ImageView[];
}

export const EMPTY_IMAGE_SETUP: ImageSetup = { zones: [], cameras: [], exports: [], sections: [], views: [] };

export const IMAGE_EXPORT_FORMATS: readonly ImageExportFormat[] = ['ico', 'cur', 'png', 'jpeg', 'bmp', 'webset', 'ani', 'gif', 'apng', 'svg', 'webp'];

export const MAX_ZONES = 200;
export const MAX_CAMERAS = 200;
export const MAX_EXPORTS = 100;
export const MAX_SECTIONS = 200;
export const MAX_VIEWS = 200;
/** Pixels a millimetre. */
export const MAX_SCALE = 10_000;
export const MAX_ROWS_PER_EXPORT = 64;
export const MAX_NAME_LENGTH = 80;
export const MAX_SIZE = MAX_FRAME;
/** The most pixels in an `ico`, `cur` or `ani`. */
export const MAX_ICON_SIZE = 256;
export const MAX_FPS = 120;
const MAX_HIDDEN = 500;

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MATTE = /^#[0-9a-f]{6}$/;

/** The sizes of each preset (D3), each a side or a width and a height; all of them are made from one source. */
export interface ImagePreset {
  readonly id: string;
  readonly name: string;
  readonly format: ImageExportFormat;
  readonly sizes: readonly (number | readonly [number, number])[];
}

export const IMAGE_PRESETS: readonly ImagePreset[] = [
  { id: 'windows-icon', name: 'Windows icon', format: 'ico', sizes: [16, 20, 24, 32, 40, 48, 64, 256] },
  { id: 'favicon', name: 'Favicon', format: 'ico', sizes: [16, 32] },
  { id: 'web-app', name: 'Web app', format: 'png', sizes: [180, 192, 512] },
  { id: 'cursor', name: 'Cursor', format: 'cur', sizes: [32, 48, 64] },
  // What GitHub asks for a repository's picture in links to it, and the size other sites cut theirs from.
  { id: 'social', name: 'Social preview', format: 'png', sizes: [[1280, 640]] },
];

/** The shapes a camera's picture is offered in (3D views PRD D7); any other is typed. The papers are at 300 dots an inch. */
export const CAMERA_FRAMES: readonly { readonly id: string; readonly width: number; readonly height: number }[] = [
  { id: '16x9', width: 1920, height: 1080 },
  { id: '4x3', width: 1600, height: 1200 },
  { id: '1x1', width: 1024, height: 1024 },
  { id: 'a4', width: 3508, height: 2480 },
  { id: 'a3', width: 4961, height: 3508 },
  { id: 'social', width: 1280, height: 640 },
  { id: 'icon', width: 256, height: 256 },
];

export function isSizedFormat(format: ImageExportFormat): boolean {
  return format === 'ico' || format === 'cur' || format === 'ani';
}

/** An icon, a cursor and a site's icons are as wide as they are high. */
export function isSquareFormat(format: ImageExportFormat): boolean {
  return isSizedFormat(format) || format === 'webset';
}

export function isAnimatedFormat(format: ImageExportFormat): boolean {
  return format === 'ani' || format === 'gif' || format === 'apng' || format === 'svg' || format === 'webp';
}

export function isCursorFormat(format: ImageExportFormat): boolean {
  return format === 'cur' || format === 'ani';
}

/** The most pixels a row of this format has. */
export function maxSizeOf(format: ImageExportFormat): number {
  return isSizedFormat(format) ? MAX_ICON_SIZE : MAX_SIZE;
}

/** The image format a new row of an icon, cursor or animated cursor takes (D12): BMP below 256 pixels, PNG at 256; none elsewhere. */
export function defaultImageFormat(format: ImageExportFormat, size: number): RowImageFormat | null {
  if (!isSizedFormat(format)) return null;
  return size >= 256 ? 'png' : 'bmp';
}

/** A row of this size in an export of `format`, with the image format that size has by default. */
export function rowOf(format: ImageExportFormat, source: ImageSource, width: number, height = width): ImageExportRow {
  return { width, height, source, imageFormat: defaultImageFormat(format, width) };
}

/** The rows of a preset's sizes, all from `source`, each with its default image format. */
export function rowsForPreset(preset: ImagePreset, source: ImageSource): ImageExportRow[] {
  return preset.sizes.map(size => (typeof size === 'number' ? rowOf(preset.format, source, size) : rowOf(preset.format, source, ...size)));
}

/** What a row's image is known by: an icon has one image of a size, any other export one of a size and a source. */
export function imageKey(format: ImageExportFormat, { width, height, source }: ImageExportRow): string {
  return isSquareFormat(format) ? `${width}` : `${width}x${height}/${source.kind}/${source.id}`;
}

/** A picture in 3D, which the page makes and the drawing's worker can't. */
export const isIn3d = ({ kind }: Pick<ImageSource, 'kind'>): boolean => kind !== 'zone';

/** The rows whose zone, camera or view is gone (D3): the export refuses to run until they point at one again. */
export function missingRows(exp: Pick<ImageExport, 'rows'>, { zones, cameras, views = [] }: ImageSources): ImageExportRow[] {
  const ids = { zone: new Set(zones.map(z => z.id)), camera: new Set(cameras.map(c => c.id)), view: new Set(views.map(v => v.id)) };
  return exp.rows.filter(({ source }) => !ids[source.kind].has(source.id));
}

/** A new id as the server wants them: lower case letters and digits. */
export function newImageSetupId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function goodName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_NAME_LENGTH && !/[\u0000-\u001f\u007f-\u009f]/.test(trimmed);
}

function finite(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= 1e12;
}

/** The first rule a zone breaks, or null. */
export function validateZone(zone: ImageZone): string | null {
  if (!ID.test(zone.id)) return 'A zone\'s id is lower case letters, digits and hyphens, at most 64.';
  if (!goodName(zone.name)) return `A zone's name is 1 to ${MAX_NAME_LENGTH} characters.`;
  if (!finite(zone.centre.x) || !finite(zone.centre.y)) return 'A zone\'s centre is two finite numbers.';
  if (!finite(zone.width) || zone.width <= 0 || !finite(zone.height) || zone.height <= 0) return 'A zone\'s width and height are above zero.';
  if (!finite(zone.angle)) return 'A zone\'s angle is a finite number of radians.';
  return null;
}

const goodPoint = ({ x, y, z }: ScenePoint): boolean => finite(x) && finite(y) && finite(z);
const goodSide = (pixels: number): boolean => Number.isInteger(pixels) && pixels >= 1 && pixels <= MAX_SIZE;

/** The first rule a camera breaks, or null. */
export function validateCuts(cuts: readonly SceneCut[]): string | null {
  for (const { kind, at, normal, thickness, size, turn } of cuts) {
    if (!(kind in CUT_PLANES) || !goodPoint(at)) return 'A cut is a plane, a slice or a box, at three finite numbers.';
    if (kind === 'box') {
      if (size == null || !goodPoint(size) || Math.min(size.x, size.y, size.z) < THINNEST_CUT || !finite(turn ?? 0)) return `A box is at least ${THINNEST_CUT} mm large each way, and is turned by a number.`;
    } else {
      if (normal == null || !goodPoint(normal) || Math.hypot(normal.x, normal.y, normal.z) < 1e-6) return 'A cutting plane faces somewhere.';
      if (kind === 'slice' && !(thickness != null && finite(thickness) && thickness >= THINNEST_CUT)) return `A slice is at least ${THINNEST_CUT} mm thick.`;
    }
  }
  if (cuts.reduce((planes, { kind }) => planes + CUT_PLANES[kind], 0) > MAX_CUT_PLANES) return `A picture takes ${MAX_CUT_PLANES} cutting planes: a slice is two of them, and a box six.`;
  return null;
}

export function validateCamera(camera: ImageCamera): string | null {
  if (!ID.test(camera.id)) return 'A camera\'s id is lower case letters, digits and hyphens, at most 64.';
  if (!goodName(camera.name)) return `A camera's name is 1 to ${MAX_NAME_LENGTH} characters.`;
  const { position, aim, up, lens, width, height, background, scene } = camera;
  if (!goodPoint(position) || !goodPoint(aim) || !goodPoint(up)) return 'A camera\'s place, aim and way up are three finite numbers each.';
  if (Math.hypot(position.x - aim.x, position.y - aim.y, position.z - aim.z) < 1e-6) return 'A camera stands somewhere else than what it aims at.';
  if (Math.hypot(up.x, up.y, up.z) < 1e-6) return 'A camera\'s way up points somewhere.';
  if (!(lens >= MIN_LENS && lens <= MAX_LENS)) return `A lens is ${MIN_LENS} to ${MAX_LENS} mm.`;
  if (!goodSide(width) || !goodSide(height)) return `A camera's width and height are 1 to ${MAX_SIZE} pixels.`;
  if (background !== null && !MATTE.test(background)) return 'A background is a colour as #rrggbb in lower case.';
  return validateScene(scene);
}

/** What a camera or a view sees. */
function validateScene(scene: CameraScene): string | null {
  if (scene.board !== null && (!Number.isInteger(scene.board) || scene.board < 0)) return 'A board has a number.';
  if (!(scene.apart >= 0 && scene.apart <= 1)) return 'How far apart things are is 0 to 1.';
  if (scene.drawing != null && !(scene.drawing.stretch >= 1 && scene.drawing.stretch <= MAX_STRETCH)) return `Heights are shown 1 to ${MAX_STRETCH} times as large.`;
  if (scene.hidden.length > MAX_HIDDEN) return `At most ${MAX_HIDDEN} things are left out.`;
  return validateCuts(scene.cuts ?? []);
}

/** The first rule a row breaks in an export of `format`, or null. */
export function validateRow(format: ImageExportFormat, row: ImageExportRow): string | null {
  if (!goodSide(row.width) || !goodSide(row.height)) return `A width and a height are 1 to ${MAX_SIZE} pixels.`;
  if (isSquareFormat(format) && row.width !== row.height) return `An image in ${format} is as wide as it is high.`;
  if (isSizedFormat(format) && row.width > MAX_ICON_SIZE) return `A size in ${format} is at most ${MAX_ICON_SIZE} pixels.`;
  if (!ID.test(row.source.id)) return 'A row names a zone or a camera by its id.';
  if (row.imageFormat != null && (!isSizedFormat(format) || (row.imageFormat !== 'bmp' && row.imageFormat !== 'png'))) {
    return 'Only a row of an icon, a cursor or an animated cursor has an image format, bmp or png.';
  }
  return null;
}

/** The first rule an export breaks, or null. A row whose source is gone is not a rule: see `missingRows`. */
export function validateExport(exp: ImageExport): string | null {
  if (!ID.test(exp.id)) return 'An export\'s id is lower case letters, digits and hyphens, at most 64.';
  if (!goodName(exp.name)) return `An export's name is 1 to ${MAX_NAME_LENGTH} characters.`;
  if (!IMAGE_EXPORT_FORMATS.includes(exp.format)) return `An export's format is ${IMAGE_EXPORT_FORMATS.join(', ')}.`;
  if (exp.rows.length > MAX_ROWS_PER_EXPORT) return `An export has at most ${MAX_ROWS_PER_EXPORT} rows.`;
  const images = new Set<string>();
  for (const row of exp.rows) {
    const refusal = validateRow(exp.format, row);
    if (refusal) return refusal;
    if (images.has(imageKey(exp.format, row))) return 'An image appears once in an export.';
    images.add(imageKey(exp.format, row));
  }
  const animated = isAnimatedFormat(exp.format);
  if (exp.clip != null && (!animated || !goodName(exp.clip))) return `Only an animated export names a clip, 1 to ${MAX_NAME_LENGTH} characters.`;
  if (exp.fps != null && (!animated || !Number.isFinite(exp.fps) || exp.fps <= 0 || exp.fps > MAX_FPS)) {
    return `Only an animated export has a frame rate, above 0 and at most ${MAX_FPS}.`;
  }
  if (exp.loop != null && !animated) return 'Only an animated export loops.';
  if (exp.matte != null && !MATTE.test(exp.matte)) return 'A matte is a colour as #rrggbb in lower case.';
  if (exp.hotspot != null) {
    if (!isCursorFormat(exp.format)) return 'Only a cursor has a hot spot.';
    const { x, y } = exp.hotspot;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return 'A hot spot is two fractions of the zone, from 0 to 1.';
  }
  return null;
}

export function validateView({ id, name, direction, up, scale, background, scene }: ImageView): string | null {
  if (!ID.test(id)) return 'A view\'s id is lower case letters, digits and hyphens, at most 64.';
  if (!goodName(name)) return `A view's name is 1 to ${MAX_NAME_LENGTH} characters.`;
  if (![direction, up].every((way) => goodPoint(way) && Math.hypot(way.x, way.y, way.z) >= 1e-6)) return 'A view looks somewhere, and its way up points somewhere.';
  if (scale !== null && !(scale > 0 && scale <= MAX_SCALE)) return `A view's scale is above 0 and at most ${MAX_SCALE} pixels a millimetre.`;
  if (background !== null && !MATTE.test(background)) return 'A background is a colour as #rrggbb in lower case.';
  return validateScene(scene);
}

export function validateSection({ id, name, board, drawing, cut, made }: SceneSection): string | null {
  if (!ID.test(id)) return 'A section\'s id is lower case letters, digits and hyphens, at most 64.';
  if (!goodName(name)) return `A section's name is 1 to ${MAX_NAME_LENGTH} characters.`;
  if (board !== null && (!Number.isInteger(board) || board < 0)) return 'A board has a number.';
  if (board !== null && drawing) return 'A section is of a board or of a drawing, not of both.';
  if (made != null && !ID.test(made.drawing)) return 'A drawing has a key.';
  return validateCuts([cut]) ?? (made == null ? null : validateCuts([made.cut]));
}

/** The letters of sections, without those that are read as a number. */
const SECTION_LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ';

/** The first of A, B, C ... Z, AA, AB ... that no section has. */
export function nextSectionName(sections: readonly Pick<SceneSection, 'name'>[]): string {
  const taken = new Set(sections.map(({ name }) => name.toUpperCase()));
  for (let i = 0; ; i++) {
    const row = Math.floor(i / SECTION_LETTERS.length);
    const name = (row === 0 ? '' : SECTION_LETTERS[row - 1]) + SECTION_LETTERS[i % SECTION_LETTERS.length];
    if (!taken.has(name)) return name;
  }
}

/** The first rule the whole setup breaks, or null. */
export function validateImageSetup(setup: ImageSetup): string | null {
  if (setup.zones.length > MAX_ZONES) return `A drawing has at most ${MAX_ZONES} image zones.`;
  if (setup.cameras.length > MAX_CAMERAS) return `A drawing has at most ${MAX_CAMERAS} cameras.`;
  if (setup.exports.length > MAX_EXPORTS) return `A drawing has at most ${MAX_EXPORTS} exports.`;
  if (setup.sections.length > MAX_SECTIONS) return `A drawing has at most ${MAX_SECTIONS} sections.`;
  if (setup.views.length > MAX_VIEWS) return `A drawing has at most ${MAX_VIEWS} views.`;
  const viewIds = new Set<string>();
  for (const view of setup.views) {
    const refusal = validateView(view);
    if (refusal) return refusal;
    if (viewIds.has(view.id)) return 'Two views have the same id.';
    viewIds.add(view.id);
  }
  const sectionIds = new Set<string>();
  for (const section of setup.sections) {
    const refusal = validateSection(section);
    if (refusal) return refusal;
    if (sectionIds.has(section.id)) return 'Two sections have the same id.';
    sectionIds.add(section.id);
  }
  const zoneIds = new Set<string>();
  for (const zone of setup.zones) {
    const refusal = validateZone(zone);
    if (refusal) return refusal;
    if (zoneIds.has(zone.id)) return 'Two zones have the same id.';
    zoneIds.add(zone.id);
  }
  const cameraIds = new Set<string>();
  for (const camera of setup.cameras) {
    const refusal = validateCamera(camera);
    if (refusal) return refusal;
    if (cameraIds.has(camera.id)) return 'Two cameras have the same id.';
    cameraIds.add(camera.id);
  }
  const exportIds = new Set<string>();
  for (const exp of setup.exports) {
    const refusal = validateExport(exp);
    if (refusal) return refusal;
    if (exportIds.has(exp.id)) return 'Two exports have the same id.';
    exportIds.add(exp.id);
  }
  return null;
}
