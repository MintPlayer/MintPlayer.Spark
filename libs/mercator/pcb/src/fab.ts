import { EndType, inflatePaths, JoinType, makePath, type Path64 } from 'clipper2-ts';
import { GerberWriter } from './generated/gerber';
import { ExcellonWriter } from './generated/excellon';
import { BomLine, CplRow, JobWriter, bomCsv, cplCsv } from './generated/fabjob';
import { partFields } from './fab-fields';
import { fabComponentLayer, fabIpc2581, fabIpc356, mountOf } from './fab-ipc';
import { drawnPads, fabTurn, partMiddle } from './fab-turns';
import { copperOnSide, sideOfCopper, type BottomParts, type FabBoard, type FabFile, type FabOptions, type FabPad, type FabPart, type FabVia } from './fab-board';

// The fab set (docs/mercator_pcb_PRD.md §5.7 F2, D15): a FabBoard becomes the files of each layer, named as the chosen fab expects.
// The formats themselves (Gerber X2, Excellon, the job file, the CSVs) are Polyglot (generated/gerber, excellon, fabjob); this file
// decides what goes on which layer.
//
// What each fab expects, from the fab's own pages, read 2026-12-17:
// - JLCPCB, https://jlcpcb.com/help/article/233-Suggested-Naming-Patterns: Protel names: .GTL top copper, .GBL bottom copper, .G2L, .G3L
//   for the inner layers, .GTS/.GBS mask, .GTO/.GBO silk, .GKO outline, drills .XLN (or Altium's .TXT). The page names no paste file
//   (the stencil is ordered apart) and does not separate plated from non-plated holes; this writer names the drills `-PTH.drl` and
//   `-NPTH.drl` as KiCad does, whose flow JLCPCB documents (its KiCad article could not be fetched on 2026-12-17: .XLN is the one risk).
//   Its search results also say JLCPCB reads the X2 attribute of a file beyond its name.
//   CPL, https://jlcpcb.com/help/article/46-pick-place-file-for-pcb-assembly: Designator, Mid X, Mid Y, Layer, Rotation; millimetres;
//   Layer is Top or Bottom; "Rotation: degrees, positive values are counter clockwise". The turn of a package and of a part on the
//   bottom were found in their viewer (docs/mercator_pcb_quality_PRD.md §6.1 SP4, fab-turns.ts).
//   BOM, https://jlcpcb.com/help/article/81-How-to-generate-the-BOM-and-Centroid-file-from-KiCAD: Comment, Designator, Footprint,
//   LCSC Part #.
// - PCBWay, https://www.pcbway.com/blog/help_center/Gerber_File_Extention_from_Different_Software.html: the same Protel extensions
//   (.GTL .GBL .GTS .GBS .GTO .GBO .GTP .GBP, inner .G1 .G2 ..., outline .GKO) and, for KiCad, drills `PTH.drl` and `NPTH.drl`.
//   BOM and centroid, https://www.pcbway.com/assembly-file-requirements.html and its two sample files, read 2026-12-19: "Only surface
//   mounting parts are listed in the Centroid".
// - Eurocircuits, https://www.eurocircuits.com/input-data-requirements: no extension list; short names that tell the layer's function,
//   everything in one archive without folders, Gerber X2 with a job file preferred, drills as Excellon/XNC. It gets the plain X2 names.
//   BOM and CPL, https://www.eurocircuits.com/user-guides/visualizer-user-guides/upload-bom-data-user-guide/ and upload-cpl-data-user-guide,
//   read 2026-12-19: the least a list has, and an example of each.
// - AISLER, https://community.aisler.net/t/support-for-traditional-gerber-files/99: `<project>.<layer>.ger` with layer ids such as
//   toplayer, bottomsoldermask, boardoutline, internalplane1; drills `drills_pth.xln` and `holes_npth.xln`. It asks for drills in
//   inches at 2:4; X2 files and metric are what this writer gives (the page was written for traditional Gerber), so AISLER's own
//   viewer is the check.
// - generic: KiCad's X2 names, `<name>-F_Cu.gbr`.
// The paste ids of AISLER (toppaste, bottompaste) and its silkscreen ids (topsilkscreen, bottomsilkscreen) are a guess by the pattern.

/** The mask opening of a via that is not tented, past its pad (mm). */
const UNTENTED_VIA_EXPANSION = 0.05;
/** The profile's line (mm), as KiCad draws it. */
const PROFILE_WIDTH = 0.1;
/** A V-cut's line, how far it goes on past the panel, and the height of the word at its end (mm). */
const VCUT_WIDTH = 0.3;
const VCUT_PAST = 3;
const VCUT_TEXT = 2;
/** 1 mm is this many clipper units, for the offsets of polygons. */
const SCALE = 1e6;

type Role = 'copper' | 'mask' | 'paste' | 'silk' | 'profile' | 'vcut';

interface LayerSlot {
  /** The file's `.FileFunction` value. */
  readonly fileFunction: string;
  readonly role: Role;
  /** Copper layer index for copper; side (0 top, 1 bottom) for the others. */
  readonly index: number;
  readonly name: string;
}

/** Natural order: "R2" before "R10". */
export function fabNaturalCompare(a: string, b: string): number {
  const re = /(\d+)|(\D+)/g;
  const pa = a.match(re) ?? [];
  const pb = b.match(re) ?? [];
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
    } else {
      return x < y ? -1 : 1;
    }
  }
  return pa.length - pb.length;
}

function layerSlots(board: FabBoard, fab: FabOptions['fab'], stem: string): LayerSlot[] {
  const n = board.copperCount;
  const slots: LayerSlot[] = [];
  // A copper layer's name on the top, on the bottom, or inside.
  const bySide = (k: number, top: string, bottom: string, inner: string) => [top, bottom][sideOfCopper(board, k) ?? 2] ?? inner;
  const copperFunction = (k: number) => `Copper,L${k + 1},${bySide(k, 'Top', 'Bot', 'Inr')}`;
  const protel = (k: number) => bySide(k, 'GTL', 'GBL', fab === 'pcbway' ? `G${k}` : `G${k + 1}L`);
  const kicad = (k: number) => bySide(k, 'F_Cu', 'B_Cu', `In${k}_Cu`);
  const aisler = (k: number) => bySide(k, 'toplayer', 'bottomlayer', `internalplane${k}`);
  const named = (protelExt: string, kicadName: string, aislerName: string) =>
    fab === 'jlcpcb' || fab === 'pcbway' ? `${stem}.${protelExt}` : fab === 'aisler' ? `${stem}.${aislerName}.ger` : `${stem}-${kicadName}.gbr`;

  for (let k = 0; k < n; k++) {
    const name =
      fab === 'jlcpcb' || fab === 'pcbway' ? `${stem}.${protel(k)}` : fab === 'aisler' ? `${stem}.${aisler(k)}.ger` : `${stem}-${kicad(k)}.gbr`;
    slots.push({ fileFunction: copperFunction(k), role: 'copper', index: k, name });
  }
  const sides = [
    { side: 0, word: 'Top', ext: 'T', kicad: 'F', aisler: 'top' },
    { side: 1, word: 'Bot', ext: 'B', kicad: 'B', aisler: 'bottom' }
  ];
  for (const s of sides) {
    slots.push({
      fileFunction: `Soldermask,${s.word}`,
      role: 'mask',
      index: s.side,
      name: named(`G${s.ext}S`, `${s.kicad}_Mask`, `${s.aisler}soldermask`)
    });
  }
  for (const s of sides) {
    slots.push({
      fileFunction: `Paste,${s.word}`,
      role: 'paste',
      index: s.side,
      name: named(`G${s.ext}P`, `${s.kicad}_Paste`, `${s.aisler}paste`)
    });
  }
  for (const s of sides) {
    slots.push({
      fileFunction: `Legend,${s.word}`,
      role: 'silk',
      index: s.side,
      name: named(`G${s.ext}O`, `${s.kicad}_Silkscreen`, `${s.aisler}silkscreen`)
    });
  }
  slots.push({ fileFunction: 'Profile,NP', role: 'profile', index: 0, name: named('GKO', 'Edge_Cuts', 'boardoutline') });
  if ((board.vcuts?.length ?? 0) > 0 && !cutsOnOutline(fab)) slots.push({ fileFunction: 'Vcut', role: 'vcut', index: 0, name: named('GKO', 'V_Cut', 'vcut') });
  return slots;
}

/**
 * Where a panel's V-cuts go (docs/mercator_multi_board_PRD.md D34). JLCPCB: "please mark "V-CUT" on the same layer as the board outline" (its V-Cut Panelization Standards, read
 * 2026-12-20); PCBWay takes the same files. The others get the file that Gerber X2 has for them (.FileFunction Vcut).
 */
const cutsOnOutline = (fab: FabOptions['fab']): boolean => fab === 'jlcpcb' || fab === 'pcbway';

function drillNames(fab: FabOptions['fab'], stem: string): { pth: string; npth: string } {
  if (fab === 'aisler') return { pth: `${stem}.drills_pth.xln`, npth: `${stem}.holes_npth.xln` };
  return { pth: `${stem}-PTH.drl`, npth: `${stem}-NPTH.drl` };
}

/** A name safe as a file's stem: the design's name with what a zip's path or a fab's viewer dislikes replaced. */
function stemOf(name: string): string {
  const t = name.trim().replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return t === '' ? 'board' : t;
}

/** A stable GUID-shaped id from the design's name (FNV-1a, four lanes), for `.ProjectId`. */
export function fabProjectGuid(name: string): string {
  const lanes = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < name.length; i++) {
    for (let l = 0; l < 4; l++) {
      lanes[l] = Math.imul(lanes[l] ^ (name.charCodeAt(i) + l), 0x01000193) >>> 0;
    }
  }
  const hex = lanes.map((v) => v.toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const FINISH: Record<string, string> = {
  haslLeadFree: 'HASL lead free',
  hasl: 'HASL',
  enig: 'ENIG',
  osp: 'OSP',
  immersionSilver: 'Immersion silver',
  immersionTin: 'Immersion tin'
};

function toList(values: readonly number[]): number[] {
  return Array.from(values);
}

function pathArea(p: Path64): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    s += p[i].x * q.y - q.x * p[i].y;
  }
  return s / 2;
}

/** A polygon (x, y pairs) grown by `delta` mm (shrunk when negative) with sharp corners; null when nothing is left. */
export function fabOffsetPolygon(points: readonly number[], delta: number): number[] | null {
  if (delta === 0) return toList(points);
  let path = makePath(points.map((v) => Math.round(v * SCALE)));
  if (pathArea(path) < 0) path = path.slice().reverse() as Path64;
  const out = inflatePaths([path], Math.round(delta * SCALE), JoinType.Miter, EndType.Polygon, 2);
  let best: Path64 | null = null;
  for (const p of out) if (best === null || Math.abs(pathArea(p)) > Math.abs(pathArea(best))) best = p;
  if (best === null || best.length < 3) return null;
  return best.flatMap((pt) => [pt.x / SCALE, pt.y / SCALE]);
}

/** Whether a pad is on a copper layer. */
const onLayer = (pad: FabPad, layer: number) => layer >= 0 && (pad.layers & (1 << layer)) !== 0;

function newGerber(board: FabBoard, options: FabOptions, slot: LayerSlot, stem: string, guid: string): GerberWriter {
  const g = new GerberWriter();
  g.fileFunction = slot.fileFunction;
  g.software = options.software;
  g.version = options.version;
  g.date = options.date;
  g.projectName = stem;
  g.projectGuid = guid;
  void board;
  return g;
}

/** A pad's copper (or its opening, grown by `grow`) as a flash. */
function flashPad(g: GerberWriter, pad: FabPad, grow: number, role: string, attributes: boolean): void {
  const net = attributes ? pad.net : '';
  const des = attributes ? pad.designator : '';
  const num = attributes ? pad.number : '';
  const w = pad.w + 2 * grow;
  const h = pad.h + 2 * grow;
  if (pad.shape === 'circle') {
    if (w > 0) g.flashCircle(pad.x, pad.y, w, role, net, des, num);
  } else if (pad.shape === 'rect') {
    if (w > 0 && h > 0) g.flashRect(pad.x, pad.y, w, h, pad.rotation, role, net, des, num);
  } else if (pad.shape === 'oval') {
    if (w > 0 && h > 0) g.flashOval(pad.x, pad.y, w, h, pad.rotation, role, net, des, num);
  } else {
    const poly = fabOffsetPolygon(pad.polygon, grow);
    if (poly) g.flashPolygon(pad.x, pad.y, poly, role, net, des, num);
  }
}

function padRole(pad: FabPad, board: FabBoard, layer: number): string {
  if (pad.drill > 0) return 'ComponentPad';
  return sideOfCopper(board, layer) !== null ? 'SMDPad,CuDef' : 'ComponentPad';
}

function copperFile(board: FabBoard, options: FabOptions, slot: LayerSlot, stem: string, guid: string): string {
  const g = newGerber(board, options, slot, stem, guid);
  const layer = slot.index;
  for (const r of board.regions) if (r.layer === layer) g.region(toList(r.points), r.net);
  for (const t of board.tracks) if (t.layer === layer) g.drawPath(toList(t.points), t.width, 'Conductor', t.net);
  for (const p of board.pads) if (onLayer(p, layer)) flashPad(g, p, 0, padRole(p, board, layer), true);
  for (const v of board.vias) {
    if (layer >= v.from && layer <= v.to) g.flashCircle(v.x, v.y, v.diameter, 'ViaPad', v.net, '', '');
  }
  return g.text();
}

function maskFile(board: FabBoard, options: FabOptions, slot: LayerSlot, stem: string, guid: string): string {
  const g = newGerber(board, options, slot, stem, guid);
  const copper = copperOnSide(board, slot.index);
  for (const p of board.pads) {
    if (p.maskExpansion === null) continue;
    // A hole without copper is opened on both sides.
    if (p.layers === 0 || onLayer(p, copper)) flashPad(g, p, p.maskExpansion, 'ComponentPad', false);
  }
  for (const v of board.vias) {
    const reaches = v.from === copper || v.to === copper;
    if (!v.tented && reaches) g.flashCircle(v.x, v.y, v.diameter + 2 * UNTENTED_VIA_EXPANSION, 'ViaPad', '', '', '');
  }
  return g.text();
}

function pasteFile(board: FabBoard, options: FabOptions, slot: LayerSlot, stem: string, guid: string): string {
  const g = newGerber(board, options, slot, stem, guid);
  const copper = copperOnSide(board, slot.index);
  for (const p of board.pads) {
    if (p.pasteExpansion === null || p.drill > 0 || !onLayer(p, copper)) continue;
    flashPad(g, p, p.pasteExpansion, 'SMDPad,CuDef', false);
  }
  return g.text();
}

function silkFile(board: FabBoard, options: FabOptions, slot: LayerSlot, stem: string, guid: string): string {
  const g = newGerber(board, options, slot, stem, guid);
  for (const f of board.fills) if (f.layer === 'silk' && f.side === slot.index) g.region(toList(f.points), '');
  for (const s of board.strokes) {
    if (s.layer === 'silk' && s.side === slot.index) g.drawLine(s.x0, s.y0, s.x1, s.y1, s.width, '', '');
  }
  return g.text();
}

function profileFile(board: FabBoard, options: FabOptions, slot: LayerSlot, stem: string, guid: string): string {
  const g = newGerber(board, options, slot, stem, guid);
  for (const outline of board.outlines) g.drawClosed(toList(outline), PROFILE_WIDTH, 'Profile');
  if (cutsOnOutline(options.fab)) drawCuts(g, board);
  return g.text();
}

function vcutFile(board: FabBoard, options: FabOptions, slot: LayerSlot, stem: string, guid: string): string {
  const g = newGerber(board, options, slot, stem, guid);
  drawCuts(g, board);
  return g.text();
}

/** The letters of V-CUT as strokes, each in a square of one. */
const VCUT_LETTERS: readonly (readonly (readonly number[])[])[] = [[[0, 1, 0.5, 0, 1, 1]], [[0.1, 0.5, 0.9, 0.5]], [[1, 1, 0, 1, 0, 0, 1, 0]], [[0, 1, 0, 0, 1, 0, 1, 1]], [[0, 1, 1, 1], [0.5, 1, 0.5, 0]]];

/** The V-cuts, each on past both edges of the panel with the word at its end, outside it. */
function drawCuts(g: GerberWriter, { vcuts = [] }: FabBoard): void {
  const role = 'Other,V-CUT';
  for (const [x0, y0, x1, y1] of vcuts) {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const [dx, dy] = [(x1 - x0) / length, (y1 - y0) / length];
    g.drawLine(x0 - dx * VCUT_PAST, y0 - dy * VCUT_PAST, x1 + dx * VCUT_PAST, y1 + dy * VCUT_PAST, VCUT_WIDTH, role, '');
    VCUT_LETTERS.forEach((strokes, letter) => {
      for (const stroke of strokes) {
        const points: number[] = [];
        for (let at = 0; at < stroke.length; at += 2) {
          const along = VCUT_PAST + VCUT_TEXT * (0.5 + letter * 1.3 + stroke[at] * 0.8);
          const across = VCUT_TEXT * (stroke[at + 1] - 0.5);
          points.push(x1 + dx * along - dy * across, y1 + dy * along + dx * across);
        }
        g.drawPath(points, PROFILE_WIDTH * 2, role, '');
      }
    });
  }
}

interface DrillSet {
  readonly writer: ExcellonWriter;
  readonly count: number;
}

/** The vias' span, normalised so from <= to. */
function spanOf(v: FabVia): [number, number] {
  return [Math.min(v.from, v.to), Math.max(v.from, v.to)];
}

function isThrough(board: FabBoard, v: FabVia): boolean {
  const [from, to] = spanOf(v);
  return from === 0 && to === board.copperCount - 1;
}

/** The blind and buried spans of the board's vias, by from then to. */
function viaSpans(board: FabBoard): [number, number][] {
  const found = new Map<string, [number, number]>();
  for (const v of board.vias) {
    if (isThrough(board, v)) continue;
    const s = spanOf(v);
    found.set(`${s[0]}-${s[1]}`, s);
  }
  return [...found.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** The drill file of a span: `<stem>-<from+1>-<to+1>.drl` as KiCad names it (AISLER: `.drills_<from+1>_<to+1>.xln`). */
function spanDrillName(fab: FabOptions['fab'], stem: string, span: [number, number]): string {
  if (fab === 'aisler') return `${stem}.drills_${span[0] + 1}_${span[1] + 1}.xln`;
  return `${stem}-${span[0] + 1}-${span[1] + 1}.drl`;
}

/** Blind when one end is on an outer layer, else buried (Gerber job spec). */
function spanKind(board: FabBoard, span: [number, number]): string {
  return span[0] === 0 || span[1] === board.copperCount - 1 ? 'Blind' : 'Buried';
}

function drillFile(board: FabBoard, options: FabOptions, plated: boolean, stem: string, guid: string, span?: [number, number]): DrillSet {
  const w = new ExcellonWriter();
  w.plated = plated;
  w.fromLayer = span ? span[0] + 1 : 1;
  w.toLayer = span ? span[1] + 1 : board.copperCount;
  if (span) w.span = spanKind(board, span);
  w.software = options.software;
  w.version = options.version;
  w.date = options.date;
  w.projectName = stem;
  w.projectGuid = guid;
  let count = 0;
  if (!span) {
    for (const p of board.pads) {
      if (p.drill <= 0 || p.plated !== plated) continue;
      w.add(p.x, p.y, p.drill, plated ? 'component' : p.layers === 0 ? 'mechanical' : 'component');
      count++;
    }
  }
  if (plated) {
    for (const v of board.vias) {
      const s = spanOf(v);
      if (span ? s[0] !== span[0] || s[1] !== span[1] : !isThrough(board, v)) continue;
      w.add(v.x, v.y, v.drill, 'via');
      count++;
    }
  }
  return { writer: w, count };
}

/** The BOM's lines: the parts that are populated, those that are the same part to buy on one line, designators in natural order. */
export function fabBomLines(parts: readonly FabPart[]): BomLine[] {
  const groups = new Map<string, BomLine>();
  for (const p of parts) {
    if (p.dnp || p.bare === true) continue;
    const { lcsc, ...fields } = partFields(p);
    const key = JSON.stringify([p.value, p.footprint, lcsc, fields]);
    let line = groups.get(key);
    if (!line) {
      line = Object.assign(new BomLine(), fields, { value: p.value, footprint: p.footprint, partNumber: lcsc, leads: p.mount === 'TH' });
      groups.set(key, line);
    }
    line.designators.push(p.designator);
  }
  const lines = [...groups.values()];
  for (const l of lines) l.designators.sort(fabNaturalCompare);
  lines.sort((a, b) => fabNaturalCompare(a.designators[0], b.designators[0]));
  return lines;
}

/** The fabs with a parts list and a pick-and-place file of their own kind; AISLER reads those from the board alone and gets the plain ones. */
const listStyle = (fab: FabOptions['fab']): string => (fab === 'aisler' ? 'generic' : fab);

/** The parts list of `parts` as a file of its own: the total of several boards (docs/mercator_multi_board_PRD.md D32). */
export const fabBomFile = (name: string, parts: readonly FabPart[], fab: FabOptions['fab']): FabFile => ({ name: `${stemOf(name)}-BOM.csv`, text: bomCsv(fabBomLines(parts), listStyle(fab)) });

/**
 * A part's rotation in the CPL, counter-clockwise in [0, 360): its own, and its footprint's offset, which is how the part lies in the reel. On the
 * bottom a part is mirrored about its upright axis, so from above its offset turns it the other way round; and whoever looks from below sees the
 * part as its footprint is drawn, turned the other way round as a whole (docs/mercator_pcb_quality_PRD.md Q-D25).
 */
export function fabCplRotation(part: Pick<FabPart, 'rotation' | 'side'>, offset: number, bottomParts: BottomParts = 'above'): number {
  const turn = part.side !== 1 ? part.rotation + offset : bottomParts === 'above' ? part.rotation - offset : offset - part.rotation;
  // `+ 0` so that no -0 is written.
  return (((turn % 360) + 360) % 360) + 0;
}

/**
 * The pick-and-place rows: one per part that is populated, at the middle of its pads. Its footprint's turn is the one somebody gave, else the fab's
 * own as far as it is known (fab-turns.ts). PCBWay's file has the surface parts only.
 */
export function fabCplRows(board: Pick<FabBoard, 'parts' | 'pads'>, options: Pick<FabOptions, 'fab' | 'rotationOffsets' | 'bottomParts'>): CplRow[] {
  const pins = new Map<string, FabPad[]>();
  for (const pad of board.pads) {
    if (pad.designator === '' || pad.number === '') continue;
    const known = pins.get(pad.designator);
    if (known === undefined) pins.set(pad.designator, [pad]);
    else known.push(pad);
  }
  const rows: CplRow[] = [];
  for (const p of board.parts) {
    const own = pins.get(p.designator) ?? [];
    if (p.dnp || p.bare === true || (options.fab === 'pcbway' && mountOf(p, own) === 'TH')) continue;
    const offset = options.rotationOffsets[p.footprint] ?? fabTurn(options.fab, drawnPads(p, own)) ?? 0;
    const [x, y] = partMiddle(p, own);
    rows.push(
      Object.assign(new CplRow(), {
        designator: p.designator,
        value: p.value,
        footprint: p.footprint,
        description: partFields(p).description,
        x,
        y,
        rotation: fabCplRotation(p, offset, options.bottomParts),
        bottom: p.side === 1,
      }),
    );
  }
  rows.sort((a, b) => fabNaturalCompare(a.designator, b.designator));
  return rows;
}

/** The files of the board for a fab: Gerber per layer, drills, and per the options the job file, the BOM and the CPL. */
export function fabFiles(board: FabBoard, options: FabOptions): FabFile[] {
  const stem = stemOf(board.name);
  const guid = fabProjectGuid(board.name);
  const files: FabFile[] = [];
  const job = new JobWriter();
  job.software = options.software;
  job.version = options.version;
  job.date = options.date;
  job.projectName = stem;
  job.projectGuid = guid;
  job.layers = board.copperCount;
  job.thickness = board.thickness;
  job.finish = FINISH[board.finish] ?? board.finish;
  job.clearance = board.clearance;
  job.minWidth = board.trackWidth;
  const edge = board.outlines[0] ?? [];
  if (edge.length >= 2) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < edge.length; i += 2) {
      minX = Math.min(minX, edge[i]);
      maxX = Math.max(maxX, edge[i]);
      minY = Math.min(minY, edge[i + 1]);
      maxY = Math.max(maxY, edge[i + 1]);
    }
    job.sizeX = maxX - minX;
    job.sizeY = maxY - minY;
  }

  for (const slot of layerSlots(board, options.fab, stem)) {
    const text =
      slot.role === 'copper'
        ? copperFile(board, options, slot, stem, guid)
        : slot.role === 'mask'
          ? maskFile(board, options, slot, stem, guid)
          : slot.role === 'paste'
            ? pasteFile(board, options, slot, stem, guid)
            : slot.role === 'silk'
              ? silkFile(board, options, slot, stem, guid)
              : slot.role === 'vcut'
                ? vcutFile(board, options, slot, stem, guid)
                : profileFile(board, options, slot, stem, guid);
    files.push({ name: slot.name, text });
    job.add(slot.name, slot.fileFunction, 'Positive');
  }

  const names = drillNames(options.fab, stem);
  const pth = drillFile(board, options, true, stem, guid);
  const npth = drillFile(board, options, false, stem, guid);
  if (pth.count > 0) {
    files.push({ name: names.pth, text: pth.writer.text() });
    job.add(names.pth, `Plated,1,${board.copperCount},PTH`, 'Positive');
  }
  if (npth.count > 0) {
    files.push({ name: names.npth, text: npth.writer.text() });
    job.add(names.npth, `NonPlated,1,${board.copperCount},NPTH`, 'Positive');
  }
  for (const span of viaSpans(board)) {
    const name = spanDrillName(options.fab, stem, span);
    const set = drillFile(board, options, true, stem, guid, span);
    files.push({ name, text: set.writer.text() });
    job.add(name, `Plated,${span[0] + 1},${span[1] + 1},${spanKind(board, span)}`, 'Positive');
  }
  if (options.stackup) {
    job.hasStackup = true;
    job.stackup = options.stackup;
  }

  // The choices, each off by default. The job file lists each one it writes: the component layers by their X3 function, the others as "Other".
  if (options.gerberX3) {
    const n = board.copperCount;
    for (const side of [0, 1]) {
      const fileFunction = side === 0 ? 'Component,L1,Top' : `Component,L${n},Bot`;
      const slot: LayerSlot = { fileFunction, role: 'silk', index: side, name: `${stem}-component-${side === 0 ? 'top' : 'bottom'}.gbr` };
      const text = fabComponentLayer(board, side, () => newGerber(board, options, slot, stem, guid));
      if (text === null) continue;
      files.push({ name: slot.name, text });
      job.add(slot.name, fileFunction, 'Positive');
    }
  }
  if (options.ipcD356) {
    const name = `${stem}-ipc356.ipc`;
    files.push({ name, text: fabIpc356(board, stem, options.software, options.version) });
    job.add(name, 'Other,IPC-D-356A', 'Positive');
  }
  if (options.ipc2581) {
    const name = `${stem}.ipc2581.xml`;
    files.push({ name, text: fabIpc2581(board, stem, options.software, options.version, options.date) });
    job.add(name, 'Other,IPC-2581C', 'Positive');
  }

  if (options.job) files.push({ name: `${stem}.gbrjob`, text: job.text() });
  if (options.bom) files.push(fabBomFile(board.name, board.parts, options.fab));
  if (options.cpl) files.push({ name: `${stem}-CPL.csv`, text: cplCsv(fabCplRows(board, options), listStyle(options.fab)) });
  return files;
}
