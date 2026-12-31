// Spike S3: a design with instruments through DXF and DWG and back; and what a page of before the instruments makes of it.
import * as Cad from '@mintplayer/mercator-cad';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const cad = Cad as any; const OLD = process.argv[2] === 'old';
const revive = (_: string, x: any): any => (x && typeof x === 'object' && '$big' in x ? BigInt(x.$big) : x && typeof x === 'object' && '$map' in x ? new Map(x.$map) : x);
const load = (): any => { const r = JSON.parse(readFileSync('../sheet-scripts/records.json', 'utf8'), revive); return { ...r, records: new Map(r.records) }; };
const all = (d: any): any[] => d.blockRecords.entries().flatMap((b: any) => [...b.entities]);
const show = (label: string, d: any): void => { const names = new Map<string, number>(); for (const e of all(d)) names.set(e.objectName(), (names.get(e.objectName()) ?? 0) + 1); console.log(`${label}: ${all(d).length} entities (${[...names].map(([k, n]) => `${n} ${k}`).join(', ')}); instruments: ${all(d).filter((e) => 'kind' in e && 'level' in e).map((e) => `${e.name} kind ${e.kind} level ${e.level} at ${e.location.x},${e.location.y}`).join('; ') || 'none'}`); };
if (!OLD) {
  const document = cad.fromRecords(load()); show('Records', document);
  console.log(`Export functions: ${Object.keys(cad).filter((k) => /^(export|write)/i.test(k)).join(' ')}`);
  for (const format of ['dxf', 'dwg']) {
    try { const whole = cad.fromRecords(load()); const bytes = (format === 'dxf' ? cad.writeDocumentDxf(whole) : cad.writeDocumentDwg(whole)).data; writeFileSync(`../sheet-scripts/design.${format}`, bytes); const back = cad.readCadFile(bytes); show(`Back from ${format.toUpperCase()}`, back.document); console.log(`   notes: ${back.notifications.slice(0, 3).map((n: any) => n.message).join(' | ') || 'none'}`); } catch (error: any) { console.log(`${format}: ${String(error.message).slice(0, 300)}`); }
  }
} else {
  try { const document = cad.fromRecords(load()); show('An older page, from records', document); } catch (error: any) { console.log(`An older page, from records: REFUSES: ${String(error.message).slice(0, 300)}`); }
  for (const format of ['dxf', 'dwg']) if (existsSync(`../sheet-scripts/design.${format}`)) { try { show(`An older page, from ${format.toUpperCase()}`, cad.readCadFile(new Uint8Array(readFileSync(`../sheet-scripts/design.${format}`))).document); } catch (error: any) { console.log(`An older page, ${format}: REFUSES ${String(error.message).slice(0, 200)}`); } }
}
process.exit(0);
