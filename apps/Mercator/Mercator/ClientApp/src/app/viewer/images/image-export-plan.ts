import type { ZoneSheet } from '@mintplayer/mercator-plot';
import { isIn3d, defaultImageFormat, missingRows, type ImageExport, type ImageExportFormat, type ImageExportRow, type ImagePoint, type ImageSource, type ImageSources, type ImageZone, type RowImageFormat } from './image-setup';
import type { CameraPictureAsk, ClipInfo } from './image-export-types';

// What an export is, before any pixel is drawn (docs/mercator_image_icon_export_PRD.md D3, D7, D11, D12, D18): which of its rows can run,
// the file names, the web set and its lines to paste, the frame times of a clip and a cursor's hotspot. Pure functions, shared by the page
// (which shows them) and the worker (which acts on them).

/** The formats that make no sense as one still image: they play a clip. */
export function needsClip(format: ImageExportFormat): boolean {
  return format === 'ani' || format === 'gif' || format === 'apng';
}

/** The formats a clip can be given to. An SVG and a WebP are a still image without one. */
export function takesClip(format: ImageExportFormat): boolean {
  return needsClip(format) || format === 'svg' || format === 'webp';
}

export type ExportProblem = 'noRows' | 'missingZone' | 'missingCamera' | 'missingView' | 'cameraStill' | 'noClip' | 'unknownClip';

/** What stops the export from running, in the order the dialog says it. */
export function exportProblems(exp: ImageExport, sources: ImageSources, clips: readonly ClipInfo[]): ExportProblem[] {
  const problems: ExportProblem[] = [];
  if (exp.rows.length === 0) problems.push('noRows');
  const missing = new Set(missingRows(exp, sources).map(({ source }) => source.kind));
  if (missing.has('zone')) problems.push('missingZone');
  if (missing.has('camera')) problems.push('missingCamera');
  if (missing.has('view')) problems.push('missingView');
  const clip = exp.clip ?? null;
  // A clip plays in the drawing, and a camera's picture is no line drawing.
  if ((clip !== null || onlyZones(exp.format)) && exp.rows.some(({ source }) => isIn3d(source))) problems.push('cameraStill');
  else if (clip === null && needsClip(exp.format)) problems.push('noClip');
  else if (clip !== null && !clips.some((c) => c.name === clip)) problems.push('unknownClip');
  return problems;
}

/** The formats that are made from image zones alone. */
export const onlyZones = (format: ImageExportFormat): boolean => needsClip(format) || format === 'svg';

// ------------------------------------------------------------------------------------------------ the clip's frames

/** The most frames a clip makes: a clip of a minute at 60 fps would not fit in memory as pictures. */
export const MAX_FRAMES = 600;
export const DEFAULT_FPS = 12;

/** How many frames a clip makes: a loop ends where it starts, so its last instant is not a frame; a clip that plays once shows its end. */
export function frameCount(durationS: number, fps: number, loops: boolean): number {
  const span = Math.max(0, durationS) * fps;
  const n = loops ? Math.round(span) : Math.floor(span + 1e-9) + 1;
  return Math.min(MAX_FRAMES, Math.max(1, n));
}

/** The time of each frame, in seconds: frame i is at i / fps. */
export function frameTimes(durationS: number, fps: number, loops: boolean): number[] {
  return Array.from({ length: frameCount(durationS, fps, loops) }, (_, i) => i / fps);
}

/** What a frame stays up, in milliseconds, in a GIF, an APNG or a WebP. */
export const delayMsOf = (fps: number): number => Math.max(1, Math.round(1000 / fps));

/** What a frame stays up in an ANI: a jiffy is 1/60 s. */
export const jiffiesOf = (fps: number): number => Math.max(1, Math.round(60 / fps));

// ------------------------------------------------------------------------------------------------ rows

/** A row's image format: the one it has, or the default for its size (D12). */
export function rowImageFormat(format: ImageExportFormat, row: ImageExportRow): RowImageFormat {
  return row.imageFormat ?? defaultImageFormat(format, row.width) ?? 'png';
}

/** The rows by size, smallest first, as an icon lists them. */
export const bySize = (rows: readonly ImageExportRow[]): ImageExportRow[] => [...rows].sort((a, b) => a.width * a.height - b.width * b.height || a.width - b.width);

/** The zone as the plot library takes it, on a square page: an SVG is one, and an icon's page holds a zone that is not (D4). */
export const zoneSheetOf = (zone: ImageZone): ZoneSheet => ({ centre: zone.centre, width: zone.width, height: zone.height, angle: zone.angle, aspect: 1 });

/** The most a 'maskable' icon's picture takes of its canvas: a circle of 40 % of the width is what a launcher always shows. */
export const MASKABLE_SAFE_RADIUS = 0.4;

/** The zone widened so that its square lies inside the maskable icon's safe circle (a half diagonal of the square is 0.4 of the page). */
export function maskableZone(zone: ImageZone): ZoneSheet {
  const side = Math.max(zone.width, zone.height);
  const page = (side * Math.SQRT1_2) / MASKABLE_SAFE_RADIUS;
  return { centre: zone.centre, width: page, height: page, angle: zone.angle, aspect: 1 };
}

/** The same for a camera: the room round its frame, as a part of the picture on every side. */
export const MASKABLE_ROOM = (1 - MASKABLE_SAFE_RADIUS * Math.SQRT2) / 2;

/** The longer side of a preview's picture, in pixels: a larger one is shown smaller. */
export const MAX_PREVIEW_SIDE = 512;

/** The size a row has in the preview: its own, unless that is larger than the dialog can show. */
export function previewSizeOf({ width, height }: Pick<ImageExportRow, 'width' | 'height'>): { width: number; height: number } {
  const scale = Math.min(1, MAX_PREVIEW_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// ------------------------------------------------------------------------------------------------ the hotspot (D7)

/** Where a point of the drawing lies in a zone, as fractions of the zone (0 to 1 each way, turned back by the zone's angle, y down like the picture). */
export function hotspotFraction(zone: Pick<ImageZone, 'centre' | 'width' | 'height' | 'angle'>, world: ImagePoint): ImagePoint {
  const dx = world.x - zone.centre.x;
  const dy = world.y - zone.centre.y;
  const c = Math.cos(zone.angle);
  const s = Math.sin(zone.angle);
  // The zone's own axes: x along its width, y along its height (up).
  const u = dx * c + dy * s;
  const v = -dx * s + dy * c;
  return { x: clamp01(0.5 + u / zone.width), y: clamp01(0.5 - v / zone.height) };
}

/** Whether a point of the drawing is inside the zone. */
export function insideZone(zone: Pick<ImageZone, 'centre' | 'width' | 'height' | 'angle'>, world: ImagePoint): boolean {
  const dx = world.x - zone.centre.x;
  const dy = world.y - zone.centre.y;
  const c = Math.cos(zone.angle);
  const s = Math.sin(zone.angle);
  return Math.abs(dx * c + dy * s) <= zone.width / 2 && Math.abs(-dx * s + dy * c) <= zone.height / 2;
}

/**
 * A cursor's hotspot at `size` pixels: the fraction of the zone, scaled to the image (D7). A zone that is not square sits in the middle of a
 * square page (D4), so the fraction is first taken to that page.
 */
export function hotspotPx(zone: Pick<ImageZone, 'width' | 'height'>, fraction: ImagePoint, size: number): { x: number; y: number } {
  const side = Math.max(zone.width, zone.height);
  const px = ((1 - zone.width / side) / 2 + (fraction.x * zone.width) / side) * size;
  const py = ((1 - zone.height / side) / 2 + (fraction.y * zone.height) / side) * size;
  return { x: Math.min(size - 1, Math.max(0, Math.round(px))), y: Math.min(size - 1, Math.max(0, Math.round(py))) };
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

// ------------------------------------------------------------------------------------------------ names and the web set

/** A file name's base from what the user typed or the export is called: no path, no characters Windows refuses. */
export function safeStem(text: string, fallback = 'icon'): string {
  const cleaned = text
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim();
  return cleaned === '' ? fallback : cleaned.slice(0, 100);
}

/** The web set (D11): the files, by name. */
export const WEB_SET_FILES = {
  ico: 'favicon.ico',
  svg: 'icon.svg',
  apple: 'apple-touch-icon.png',
  icon192: 'icon-192.png',
  icon512: 'icon-512.png',
  maskable: 'icon-512-maskable.png',
  manifest: 'site.webmanifest',
} as const;

/** The sizes of `favicon.ico`. */
export const WEB_ICO_SIZES: readonly number[] = [16, 32, 48];
const WEB_SIZES: readonly number[] = [...WEB_ICO_SIZES, 180, 192, 512];

/** What a web-set size is made from: the export's row of that size, else its first row. */
export function webSetSource(exp: Pick<ImageExport, 'rows'>, size: number): ImageSource | null {
  return (exp.rows.find((row) => row.width === size) ?? exp.rows[0])?.source ?? null;
}

/** Whether the web set has an `icon.svg`: a camera's picture has no lines to write in one. */
export const webSetHasSvg = (exp: Pick<ImageExport, 'rows'>): boolean => {
  const source = webSetSource(exp, 512);
  return source === null || !isIn3d(source);
};

/** The images an export has: its rows, smallest first, or for the web set its sizes. */
export function imagesOf(exp: ImageExport): ImageExportRow[] {
  if (exp.format !== 'webset') return bySize(exp.rows);
  return WEB_SIZES.flatMap((size) => {
    const source = webSetSource(exp, size);
    return source === null ? [] : [{ width: size, height: size, source }];
  });
}

/** Of the longer side, which is rounded the least. */
const shrunkBy = (row: ImageExportRow): number => {
  const size = previewSizeOf(row);
  return Math.max(size.width, size.height) / Math.max(row.width, row.height);
};

/** The pictures that the page makes for an export, or for its preview: the worker has nothing in 3D. */
export function cameraPicturesOf(exp: ImageExport, preview = false): CameraPictureAsk[] {
  const asks = imagesOf(exp).flatMap((row): CameraPictureAsk[] => (isIn3d(row.source) ? [{ camera: row.source.id, ...(row.source.kind === 'view' ? { view: true as const, ...(preview ? { shrunk: shrunkBy(row) } : {}) } : {}), ...(preview ? previewSizeOf(row) : { width: row.width, height: row.height }), maskable: false }] : []));
  const large = exp.format === 'webset' && !preview ? asks.find(({ width }) => width === 512) : undefined;
  return large === undefined ? asks : [...asks, { ...large, maskable: true }];
}

/** `site.webmanifest`: the name and the icons the launcher takes (192, 512 and the maskable 512). */
export function webManifest(name: string): string {
  return JSON.stringify(
    {
      name,
      short_name: name,
      icons: [
        { src: `/${WEB_SET_FILES.icon192}`, sizes: '192x192', type: 'image/png' },
        { src: `/${WEB_SET_FILES.icon512}`, sizes: '512x512', type: 'image/png' },
        { src: `/${WEB_SET_FILES.maskable}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
      display: 'standalone',
    },
    null,
    2,
  );
}

/** The lines to paste into a page's `<head>` (D11). */
export function webSnippet(svg = true): string {
  return [
    `<link rel="icon" href="/${WEB_SET_FILES.ico}" sizes="48x48">`,
    ...(svg ? [`<link rel="icon" href="/${WEB_SET_FILES.svg}" type="image/svg+xml">`] : []),
    `<link rel="apple-touch-icon" href="/${WEB_SET_FILES.apple}">`,
    `<link rel="manifest" href="/${WEB_SET_FILES.manifest}">`,
  ].join('\n');
}

/** The file extensions of the formats with a file for each image. */
const EXTENSIONS: Partial<Record<ImageExportFormat, string>> = { apng: 'png', jpeg: 'jpg' };

/**
 * The names of the files an export makes, in the order they are written. `sourceNames` is by the id of a zone or a camera, for an export of
 * several of them. No two are the same: a zone and a camera can have one name.
 */
export function exportFileNames(exp: ImageExport, stem: string, sourceNames: ReadonlyMap<string, string> = new Map()): string[] {
  const base = safeStem(stem);
  const rows = bySize(exp.rows);
  const nameOf = ({ id }: ImageSource): string => safeStem(sourceNames.get(id) ?? id, id);
  switch (exp.format) {
    case 'ico':
    case 'cur':
    case 'ani':
      return [`${base}.${exp.format}`];
    case 'webset':
      return Object.values(WEB_SET_FILES).filter((name) => name !== WEB_SET_FILES.svg || webSetHasSvg(exp));
    case 'svg': {
      const zones = svgSources(exp);
      return unique(zones.map((source) => (zones.length === 1 ? base : `${base}-${nameOf(source)}`)), 'svg');
    }
    default: {
      const several = new Set(rows.map(({ source }) => `${source.kind}/${source.id}`)).size > 1;
      const size = ({ width, height }: ImageExportRow): string => (width === height ? `${width}` : `${width}x${height}`);
      return unique(rows.map((row) => `${base}-${several ? `${nameOf(row.source)}-` : ''}${size(row)}`), EXTENSIONS[exp.format] ?? exp.format);
    }
  }
}

/** What an SVG export makes a file of: each zone once, whatever its rows' sizes are. */
export function svgSources(exp: Pick<ImageExport, 'rows'>): ImageSource[] {
  return [...new Map(bySize(exp.rows).map(({ source }) => [source.id, source])).values()];
}

/** The names with their extension; the second of the same name gets a number, without a difference between large and small letters. */
function unique(stems: readonly string[], extension: string): string[] {
  const taken = new Set<string>();
  return stems.map((stem) => {
    let name = stem;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n})`;
    taken.add(name.toLowerCase());
    return `${name}.${extension}`;
  });
}
