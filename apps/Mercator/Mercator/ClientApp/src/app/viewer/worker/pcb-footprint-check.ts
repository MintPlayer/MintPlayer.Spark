import { LwPolyline, PcbLayerRole, type CadDocument } from '@mintplayer/mercator-cad';
import { drc, DrcSeverity } from '@mintplayer/mercator-pcb';
import type { PcbMarker } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { readBoard, ownerEntities } from './pcb-board-items';
import { drcBoard, drcRules } from './pcb-board-view';
import { markerKey } from './pcb-check';
import { courtyardAroundPads } from './pcb-courtyard';

// The checks of a footprint drawing (docs/mercator_pcb_followups_PRD.md D18, #896): DRC's footprint-level passes, silkscreen to pad and
// silkscreen width, run on the footprint as a board of one part, and the courtyard around the pads.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The DRC codes a footprint is checked for; the rest of DRC is about a board. */
const FOOTPRINT_CODES: ReadonlySet<string> = new Set(['silkOverPad', 'silkWidth']);

/** The footprint's markers, errors first; none when the drawing is no footprint. */
export async function pcbFootprintCheck(host: StylesHost, document: CadDocument): Promise<PcbMarker[]> {
  const design = document.header.pcb;
  const space = document.modelSpace();
  if (design === null || design.kind !== 'Footprint' || space === null) return [];
  const owner = hex(space.handle);
  // The footprint's own entities are the board's items: its pads (a pad of the board's own), and its silkscreen by layer role.
  const model = await readBoard(host, document, null);
  const courtyards: { id: number; part: number; designator: string; side: number; points: number[] }[] = [];
  let next = Math.max(0, ...model.handleOf.keys()) + 1;
  const handleOf = new Map(model.handleOf);
  for (const [handle, { entity }] of await ownerEntities(host, owner)) {
    const role = entity.layer?.pcb?.role;
    if ((role !== PcbLayerRole.CourtyardTop && role !== PcbLayerRole.CourtyardBottom) || !(entity instanceof LwPolyline) || entity.vertices.length < 3) continue;
    const id = next++;
    handleOf.set(id, handle);
    courtyards.push({ id, part: 1, designator: '', side: role === PcbLayerRole.CourtyardTop ? 0 : 1, points: entity.vertices.flatMap((vertex) => [vertex.location.x, vertex.location.y]) });
  }
  const excluded = new Map(design.exclusions.map((exclusion) => [exclusion.key, exclusion.reason]));
  const marker = (code: string, severity: 'error' | 'warning', x: number, y: number, args: readonly string[], ids: readonly number[]): PcbMarker => {
    const key = markerKey(code, '', x, y, [...args]);
    return { code, severity, sheet: '', board: null, owner, x, y, args: [...args], handles: [...new Set(ids.map((id) => handleOf.get(id)).filter((handle): handle is string => handle !== undefined))], key, excluded: excluded.get(key) ?? null };
  };

  const out: PcbMarker[] = [];
  const board = drcBoard({ ...model, courtyards }, new Map(), design);
  for (const found of drc(board, drcRules(design, model.board))) {
    if (!FOOTPRINT_CODES.has(found.code)) continue;
    // A pad of the footprint has no designator, so DRC names it "-1": the message says "a pad of 1".
    const args = found.code === 'silkOverPad' ? found.args.map((arg, i) => (i === 0 ? arg.replace(/^-/, '') : arg)) : found.args;
    out.push(marker(found.code, found.severity === DrcSeverity.Error ? 'error' : 'warning', found.x, found.y, args, found.items));
  }
  const pads = model.pads.map((pad) => ({ id: pad.id, number: pad.number, x: pad.x, y: pad.y, w: pad.w, h: pad.h, round: pad.round, polygon: pad.polygon }));
  for (const found of courtyardAroundPads(pads, courtyards)) out.push(marker(found.code, 'warning', found.x, found.y, found.args, found.pad === null ? [] : [found.pad]));
  return [...out.filter((m) => m.severity === 'error'), ...out.filter((m) => m.severity !== 'error')];
}
