import { GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandIo, type CommandOption } from './command-session';
import { placeByGeoTiff, placeByPoints, placeByTwoPoints, placeByWidth, placeByWorldFile, type ImageChange, type ImagePlace } from './image-plans';
import type { ModifyCommand } from './modify-commands';
import type { ImageFileAnswer, PdfFileAnswer } from './sheet-ops';
import type { UnderlayChange } from './underlay-plans';

// The commands of images and PDF underlays (annotation PRD D17, D26, D27; milestones M8, M9). The page uploads the file first (a form, `io.dialog`)
// and answers with its id, name and size; the command asks where it goes and hands the worker one op (`sheet-ops.ts`).

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const AUTO = option('file', 'F');
const INSERTION = option('insertion', 'I');
const TWO = option('two', 'T');
const POINTS = option('points', 'P');
const RECTANGLE = option('rectangle', 'R');
const SHAPE = option('shape', 'S');
const POLYGON = option('polygon', 'P');
const OFFCLIP = option('off', 'O');
const ON = option('on', 'N');
const OFF = option('off', 'F');
const CLOSE = option('close', 'C');

/** Points picked until Enter (or Close, once there are enough): a polygon, or the pairs of a fit. */
async function pickPolygon(io: CommandIo, prompt: string, min = 3): Promise<Vec2[] | null> {
  const points: Vec2[] = [];
  for (;;) {
    const at = await io.point({ prompt, indicates: true, from: points[points.length - 1], options: points.length >= min ? [CLOSE] : [], enter: points.length >= min });
    if (isPoint(at)) points.push(at);
    else if (isOption(at, 'close') || at === null) break;
    else return null;
  }
  return points.length >= min ? points : null;
}

/** A fit's pairs: a point on the picture (the form shows it flat, one unit a pixel), then where it is in the world; at least two pairs. */
async function askPairs(io: CommandIo, need: number): Promise<{ source: Vec2; world: Vec2 }[] | null> {
  const pairs: { source: Vec2; world: Vec2 }[] = [];
  for (;;) {
    const source = await io.point({ prompt: 'imagePickPixel', indicates: true, enter: pairs.length >= need });
    if (source === null && pairs.length >= need) return pairs;
    if (!isPoint(source)) return null;
    const world = await io.point({ prompt: 'imageWorldPoint', from: source });
    if (!isPoint(world)) return null;
    pairs.push({ source, world });
  }
}

/**
 * IMAGEATTACH (IAT): the file (a form: the page uploads it and answers with its id, name and pixels, and with a world file or the
 * GeoTIFF's tags if there are any), then where it goes: [File] by its world file or tags, [Insertion] by a point, a width and a turn,
 * [Two] points, or [Points] (three or more, the residuals shown before it is accepted).
 */
async function imagePlace(io: CommandIo): Promise<void> {
  const found = await io.dialog<ImageFileAnswer>({ prompt: 'imageFile', dialog: 'imageFile', data: { kinds: ['png', 'jpg', 'tif', 'bmp', 'gif', 'webp'] } });
  if (found === null) return;
  const { file } = found;
  const hasPlacement = found.worldFile !== null || found.geoTiff !== null;
  const how = await io.choice({ prompt: 'imagePlaceHow', options: hasPlacement ? [AUTO, INSERTION, TWO, POINTS] : [INSERTION, TWO, POINTS], default: hasPlacement ? 'file' : 'insertion' });
  if (how === null) return;
  let place: ImagePlace | null = null;
  if (how === 'file') {
    place = (found.worldFile !== null ? placeByWorldFile(found.worldFile, file.pixelsHigh) : null) ?? (found.geoTiff !== null ? placeByGeoTiff(found.geoTiff) : null);
    if (place === null) {
      io.say('imageNoPlacement');
      return;
    }
  } else if (how === 'insertion') {
    const at = await io.point({ prompt: 'imageInsertPoint' });
    if (!isPoint(at)) return;
    const width = await io.length({ prompt: 'imageWidth', default: file.pixelsWide });
    if (typeof width !== 'number' || !(width > GEOMETRY_TOLERANCE)) return;
    const turn = await io.angle({ prompt: 'imageRotation', from: at, turn: true, default: 0 });
    if (typeof turn !== 'number') return;
    place = placeByWidth(at, file.pixelsWide, width, turn);
  } else {
    const pairs = await askPairs(io, how === 'two' ? 2 : 3);
    if (pairs === null) return;
    if (how === 'two') {
      const fit = placeByTwoPoints([pairs[0].source, pairs[1].source], [pairs[0].world, pairs[1].world]);
      if ('ok' in fit) {
        io.say(`imageFit${fit.reason}`);
        return;
      }
      place = fit;
    } else {
      const fit = placeByPoints(pairs.map((p, i) => ({ name: String(i + 1), source: p.source, world: p.world })));
      if ('ok' in fit) {
        io.say(`imageFit${fit.reason}`);
        return;
      }
      // The residuals are shown (the page lists each point), and the fit is accepted or dropped.
      const verdict = await io.dialog<string>({ prompt: 'imageResiduals', dialog: 'imageResiduals', data: { residuals: fit.fit.residuals, sigma0: fit.fit.sigma0, suggestion: fit.fit.suggestion } });
      if (verdict !== 'accept') return;
      place = fit;
    }
  }
  if (place === null) {
    io.say('imageNoPlacement');
    return;
  }
  io.modify('imagePlace', [], { kind: 'image', op: { op: 'place', file, place: { matrix: place.matrix } } });
}

const imageChange = (io: CommandIo, entities: Parameters<CommandIo['modify']>[1], change: ImageChange): void => io.modify('imageChange', entities, { kind: 'image', op: { op: 'change', change } });
const underlayChange = (io: CommandIo, entities: Parameters<CommandIo['modify']>[1], change: UnderlayChange): void => io.modify('underlayChange', entities, { kind: 'underlay', op: { op: 'change', change } });

/** IMAGECLIP (ICL): the image clipped to a rectangle, or to a closed polygon; [Off] shows all of it again. */
async function imageClip(io: CommandIo): Promise<void> {
  const [image] = await io.select({ prompt: 'selectImage', single: true });
  if (image === undefined) return;
  const how = await io.choice({ prompt: 'imageClip', options: [RECTANGLE, POLYGON, OFFCLIP], default: 'rectangle' });
  if (how === null) return;
  if (how === 'off') return imageChange(io, [image], { kind: 'clipOff' });
  if (how === 'rectangle') {
    const a = await io.point({ prompt: 'clipFirst', indicates: true });
    if (!isPoint(a)) return;
    const b = await io.point({ prompt: 'clipSecond', indicates: true, from: a });
    if (isPoint(b)) imageChange(io, [image], { kind: 'clipRectangle', min: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], max: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
    return;
  }
  const points = await pickPolygon(io, 'clipPoint');
  if (points !== null) imageChange(io, [image], { kind: 'clipShape', points });
}

/** IMAGEADJUST: brightness, contrast and fade (0 to 100) of the images, asked one by one with their present values as the default. */
async function imageAdjust(io: CommandIo): Promise<void> {
  const images = await io.select({ prompt: 'selectImages' });
  if (images.length === 0) return;
  const brightness = await io.length({ prompt: 'imageBrightness', default: 50 });
  if (typeof brightness !== 'number') return;
  const contrast = await io.length({ prompt: 'imageContrast', default: 50 });
  if (typeof contrast !== 'number') return;
  const fade = await io.length({ prompt: 'imageFade', default: 0 });
  if (typeof fade !== 'number') return;
  imageChange(io, images, { kind: 'adjust', brightness, contrast, fade });
}

/** IMAGEFRAME: the frame round every image of the drawing, on or off (a drawing-wide setting, as AutoCAD has it). */
async function imageFrame(io: CommandIo): Promise<void> {
  const choice = await io.choice({ prompt: 'imageFrame', options: [ON, OFF], default: 'on' });
  if (choice !== null) io.modify('imageFrame', [], { kind: 'image', op: { op: 'frame', shown: choice === 'on' } });
}

/** DRAWORDER back, for images: the images go behind everything else of their block. */
async function imageToBack(io: CommandIo): Promise<void> {
  const images = await io.select({ prompt: 'selectImages' });
  if (images.length > 0) io.modify('imageToBack', images, { kind: 'image', op: { op: 'toBack' } });
}

/** The file of an image replaced by another one (uploaded by the form); a picture of another size keeps its width on the ground. */
async function imageReplace(io: CommandIo): Promise<void> {
  const [image] = await io.select({ prompt: 'selectImage', single: true });
  if (image === undefined) return;
  const found = await io.dialog<ImageFileAnswer>({ prompt: 'imageFile', dialog: 'imageFile', data: { replacing: image.handle } });
  if (found !== null) imageChange(io, [image], { kind: 'replace', file: found.file });
}

/** The drawing's images with how often each is used (a form), and the file of one replaced there: the page reads `imageList` of the worker's document. */
async function imageManager(io: CommandIo): Promise<void> {
  const answer = await io.dialog<{ replace: { name: string } | null }>({ prompt: 'imageManager', dialog: 'imageManager', data: null });
  if (answer?.replace != null) io.say('imageManagerReplace');
}

export const IMAGE_COMMANDS: readonly ModifyCommand[] = [
  { id: 'imagePlace', group: 'draw', aliases: ['IAT', 'IMAGEATTACH'], run: imagePlace },
  { id: 'imageClip', group: 'modify', aliases: ['ICL', 'IMAGECLIP'], run: imageClip },
  { id: 'imageAdjust', group: 'modify', aliases: ['IAD', 'IMAGEADJUST'], run: imageAdjust },
  { id: 'imageFrame', group: 'modify', aliases: ['IMAGEFRAME'], run: imageFrame },
  { id: 'imageToBack', group: 'modify', aliases: [], run: imageToBack },
  { id: 'imageReplace', group: 'modify', aliases: [], run: imageReplace },
  { id: 'imageManager', group: 'annotate', aliases: ['IM', 'IMAGE'], run: imageManager },
];

// ---- PDF underlays ----

const ADJUST_FOR_BACKGROUND = option('background', 'B');

/**
 * PDFATTACH: a page of a PDF (a form: the page uploads it, and answers with its page, size and id), then where it goes: [Scale] a plan
 * drawn at 1:n at a point, with a turn, or [Insertion] by a point and the world width of the page.
 */
async function pdfPlace(io: CommandIo): Promise<void> {
  const pdf = await io.dialog<PdfFileAnswer>({ prompt: 'pdfFile', dialog: 'pdfFile', data: null });
  if (pdf === null) return;
  const at = await io.point({ prompt: 'pdfInsertPoint' });
  if (!isPoint(at)) return;
  // The form asked the scale already when the user typed one; the layers it switched off go with the page.
  const n = pdf.scale ?? (await io.length({ prompt: 'pdfPlanScale', default: 500 }));
  if (typeof n !== 'number' || !(n > GEOMETRY_TOLERANCE)) return;
  const turn = await io.angle({ prompt: 'pdfRotation', from: at, turn: true, default: 0 });
  if (typeof turn !== 'number') return;
  io.modify('pdfPlace', [], { kind: 'underlay', op: { op: 'place', pdf, place: { kind: 'scale', denominator: n, at, rotation: turn } } });
}

/** PDFCLIP: the underlay clipped to a rectangle or a polygon; [Off] shows the whole page. */
async function pdfClip(io: CommandIo): Promise<void> {
  const [one] = await io.select({ prompt: 'selectUnderlay', single: true });
  if (one === undefined) return;
  const how = await io.choice({ prompt: 'imageClip', options: [RECTANGLE, SHAPE, OFFCLIP].filter((o) => o.key !== 'shape'), default: 'rectangle' });
  if (how === null) return;
  if (how === 'off') return underlayChange(io, [one], { kind: 'clipOff' });
  if (how === 'rectangle') {
    const a = await io.point({ prompt: 'clipFirst', indicates: true });
    if (!isPoint(a)) return;
    const b = await io.point({ prompt: 'clipSecond', indicates: true, from: a });
    if (isPoint(b)) underlayChange(io, [one], { kind: 'clipRectangle', min: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], max: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
    return;
  }
  const points = await pickPolygon(io, 'clipPoint');
  if (points !== null) underlayChange(io, [one], { kind: 'clipShape', points });
}

/** The underlays' fade (0 to 80), contrast (20 to 100) and monochrome. */
async function pdfAdjust(io: CommandIo): Promise<void> {
  const items = await io.select({ prompt: 'selectUnderlays' });
  if (items.length === 0) return;
  const fade = await io.length({ prompt: 'pdfFade', default: 0 });
  if (typeof fade !== 'number') return;
  const contrast = await io.length({ prompt: 'pdfContrast', default: 100 });
  if (typeof contrast !== 'number') return;
  const mono = await io.choice({ prompt: 'pdfMonochrome', options: [ON, OFF, ADJUST_FOR_BACKGROUND], default: 'off' });
  if (mono === null) return;
  underlayChange(io, items, { kind: 'fade', fade });
  underlayChange(io, items, { kind: 'contrast', contrast });
  underlayChange(io, items, mono === 'background' ? { kind: 'adjustForBackground', on: true } : { kind: 'monochrome', on: mono === 'on' });
}

/** The scale of a page as a plan drawn at 1:n, about its insertion point. */
async function pdfScale(io: CommandIo): Promise<void> {
  const items = await io.select({ prompt: 'selectUnderlays' });
  if (items.length === 0) return;
  const n = await io.length({ prompt: 'pdfPlanScale', default: 500 });
  if (typeof n === 'number' && n > GEOMETRY_TOLERANCE) underlayChange(io, items, { kind: 'planScale', denominator: n });
}

/** The PDF layers switched off in an underlay: a form of the layers (the page knows them from the open PDF), each on or off; none off switches all on. */
async function pdfLayers(io: CommandIo): Promise<void> {
  const items = await io.select({ prompt: 'selectUnderlays' });
  if (items.length === 0) return;
  const off = await io.dialog<readonly string[]>({ prompt: 'pdfLayers', dialog: 'pdfLayers', data: { handles: items.map((i) => i.handle) } });
  if (off !== null) underlayChange(io, items, { kind: 'layersOff', layers: off });
}

/** The PDF of an underlay replaced by another one, or by another page of the same. */
async function pdfReplace(io: CommandIo): Promise<void> {
  const [one] = await io.select({ prompt: 'selectUnderlay', single: true });
  if (one === undefined) return;
  const pdf = await io.dialog<PdfFileAnswer>({ prompt: 'pdfFile', dialog: 'pdfFile', data: { replacing: one.handle } });
  if (pdf !== null) underlayChange(io, [one], { kind: 'replace', pdf });
}

export const UNDERLAY_COMMANDS: readonly ModifyCommand[] = [
  { id: 'pdfPlace', group: 'draw', aliases: ['PDFATTACH'], run: pdfPlace },
  { id: 'pdfClip', group: 'modify', aliases: ['PDFCLIP'], run: pdfClip },
  { id: 'pdfAdjust', group: 'modify', aliases: [], run: pdfAdjust },
  { id: 'pdfScale', group: 'modify', aliases: [], run: pdfScale },
  { id: 'pdfLayers', group: 'modify', aliases: ['PDFLAYERS'], run: pdfLayers },
  { id: 'pdfReplace', group: 'modify', aliases: [], run: pdfReplace },
];
