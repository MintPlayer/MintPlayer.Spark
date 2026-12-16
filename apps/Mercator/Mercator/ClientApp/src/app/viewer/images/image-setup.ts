/**
 * A drawing's image zones and named exports (docs/mercator_image_icon_export_PRD.md D3, D4, D12). They are kept in Mercator's
 * database beside the drawing, not in its file, and saved whole. The validation here mirrors `DrawingImageSetupService` on the
 * server, which has the last word.
 */

export type ImageExportFormat = 'ico' | 'cur' | 'png' | 'webset' | 'ani' | 'gif' | 'apng' | 'svg' | 'webp';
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

/** One image of an export. A `zone` that is no longer there is reported as missing (D3). */
export interface ImageExportRow {
  readonly size: number;
  readonly zone: string;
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
  readonly exports: readonly ImageExport[];
}

export const EMPTY_IMAGE_SETUP: ImageSetup = { zones: [], exports: [] };

export const IMAGE_EXPORT_FORMATS: readonly ImageExportFormat[] = ['ico', 'cur', 'png', 'webset', 'ani', 'gif', 'apng', 'svg', 'webp'];

export const MAX_ZONES = 200;
export const MAX_EXPORTS = 100;
export const MAX_ROWS_PER_EXPORT = 64;
export const MAX_NAME_LENGTH = 80;
export const MAX_SIZE = 1024;
/** The most pixels in an `ico`, `cur` or `ani`. */
export const MAX_ICON_SIZE = 256;
export const MAX_FPS = 120;

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MATTE = /^#[0-9a-f]{6}$/;

/** The sizes of each preset (D3); all of them are made from one zone. */
export interface ImagePreset {
  readonly id: string;
  readonly name: string;
  readonly format: ImageExportFormat;
  readonly sizes: readonly number[];
}

export const IMAGE_PRESETS: readonly ImagePreset[] = [
  { id: 'windows-icon', name: 'Windows icon', format: 'ico', sizes: [16, 20, 24, 32, 40, 48, 64, 256] },
  { id: 'favicon', name: 'Favicon', format: 'ico', sizes: [16, 32] },
  { id: 'web-app', name: 'Web app', format: 'png', sizes: [180, 192, 512] },
  { id: 'cursor', name: 'Cursor', format: 'cur', sizes: [32, 48, 64] },
];

export function isSizedFormat(format: ImageExportFormat): boolean {
  return format === 'ico' || format === 'cur' || format === 'ani';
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

/** The rows of a preset's sizes, all from `zone`, each with its default image format. */
export function rowsForPreset(preset: ImagePreset, zone: string): ImageExportRow[] {
  return preset.sizes.map(size => ({ size, zone, imageFormat: defaultImageFormat(preset.format, size) }));
}

/** Whether a row points at a zone that is gone (D3): the export refuses to run until it points at one again. */
export function missingZoneRows(exp: ImageExport, zones: readonly ImageZone[]): ImageExportRow[] {
  const ids = new Set(zones.map(z => z.id));
  return exp.rows.filter(row => !ids.has(row.zone));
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

/** The first rule a row breaks in an export of `format`, or null. */
export function validateRow(format: ImageExportFormat, row: ImageExportRow): string | null {
  if (!Number.isInteger(row.size) || row.size < 1 || row.size > MAX_SIZE) return `A size is 1 to ${MAX_SIZE} pixels.`;
  if (isSizedFormat(format) && row.size > MAX_ICON_SIZE) return `A size in ${format} is at most ${MAX_ICON_SIZE} pixels.`;
  if (!ID.test(row.zone)) return 'A row names a zone by its id.';
  if (row.imageFormat != null && (!isSizedFormat(format) || (row.imageFormat !== 'bmp' && row.imageFormat !== 'png'))) {
    return 'Only a row of an icon, a cursor or an animated cursor has an image format, bmp or png.';
  }
  return null;
}

/** The first rule an export breaks, or null. A row whose zone is gone is not a rule: see `missingZoneRows`. */
export function validateExport(exp: ImageExport): string | null {
  if (!ID.test(exp.id)) return 'An export\'s id is lower case letters, digits and hyphens, at most 64.';
  if (!goodName(exp.name)) return `An export's name is 1 to ${MAX_NAME_LENGTH} characters.`;
  if (!IMAGE_EXPORT_FORMATS.includes(exp.format)) return `An export's format is ${IMAGE_EXPORT_FORMATS.join(', ')}.`;
  if (exp.rows.length > MAX_ROWS_PER_EXPORT) return `An export has at most ${MAX_ROWS_PER_EXPORT} rows.`;
  const sizes = new Set<number>();
  for (const row of exp.rows) {
    const refusal = validateRow(exp.format, row);
    if (refusal) return refusal;
    if (sizes.has(row.size)) return 'A size appears once in an export.';
    sizes.add(row.size);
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

/** The first rule the whole setup breaks, or null. */
export function validateImageSetup(setup: ImageSetup): string | null {
  if (setup.zones.length > MAX_ZONES) return `A drawing has at most ${MAX_ZONES} image zones.`;
  if (setup.exports.length > MAX_EXPORTS) return `A drawing has at most ${MAX_EXPORTS} exports.`;
  const zoneIds = new Set<string>();
  for (const zone of setup.zones) {
    const refusal = validateZone(zone);
    if (refusal) return refusal;
    if (zoneIds.has(zone.id)) return 'Two zones have the same id.';
    zoneIds.add(zone.id);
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
