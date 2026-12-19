import { Hatch, Layer, LwPolyline, LwPolylineVertex, PcbKeepOut, PcbLayer, PcbLayerRole, PcbShape, PcbVia, PcbZone, XY } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { applyProperties, matchesQuery, PCB_NET_PROPERTY, pcbItemType, QUICK_SELECT_TYPES, quickSelectProperties, quickSelectQueryProperties, selectionProperties, type PropertyTables } from './properties';

// Followups PRD D7 (#884): quick select finds a board's tracks, vias and pours, and asks for their net by its name.

const copper = Object.assign(new Layer('F.Cu'), { pcb: Object.assign(new PcbLayer(), { role: PcbLayerRole.Copper, copper: 0 }) });
const silk = Object.assign(new Layer('F.SilkS'), { pcb: Object.assign(new PcbLayer(), { role: PcbLayerRole.SilkTop }) });

const track = (net: number, layer: Layer = copper): LwPolyline => {
  const line = new LwPolyline();
  line.vertices = [[0, 0], [5, 0]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  line.layer = layer;
  line.pcb = Object.assign(new PcbShape(), { net });
  return line;
};

const via = (net: number): PcbVia => Object.assign(new PcbVia(), { pcb: Object.assign(new PcbShape(), { net }) });

const zone = (net: number): Hatch => Object.assign(new Hatch(), { layer: copper, pcb: Object.assign(new PcbShape(), { net, zone: new PcbZone() }) });

describe('quick select on a board', () => {
  it('knows a track, a via and a pour, and nothing else', () => {
    expect(pcbItemType(track(1))).toBe('PCB_TRACK');
    expect(pcbItemType(via(1))).toBe('PCB_VIA');
    expect(pcbItemType(zone(1))).toBe('PCB_ZONE');
    // A line on the silkscreen is no track, and a keep-out is no copper.
    expect(pcbItemType(track(0, silk))).toBeNull();
    const keepOut = track(0);
    keepOut.pcb!.keepOut = new PcbKeepOut();
    expect(pcbItemType(keepOut)).toBeNull();
  });

  it('offers the board items as types, and their Net to the dialog only', () => {
    expect(QUICK_SELECT_TYPES).toEqual(expect.arrayContaining(['PCB_TRACK', 'PCB_VIA', 'PCB_ZONE']));
    expect(quickSelectQueryProperties('PCB_TRACK').map((p) => p.key)).toContain(PCB_NET_PROPERTY);
    expect(quickSelectQueryProperties('LINE').map((p) => p.key)).not.toContain(PCB_NET_PROPERTY);
    // The sidebar's rows stay the shape's own: Net is a query's alone.
    expect(quickSelectProperties('PCB_TRACK').map((p) => p.key)).not.toContain(PCB_NET_PROPERTY);
  });

  it('selects by type, and by the net\'s name or #id', () => {
    const nets = new Map([[3, 'GND']]);
    expect(matchesQuery(track(3), { type: 'PCB_TRACK', property: null, operator: 'equals', value: '' }, nets)).toBe(true);
    expect(matchesQuery(via(3), { type: 'PCB_TRACK', property: null, operator: 'equals', value: '' }, nets)).toBe(false);
    const gnd = { type: null, property: PCB_NET_PROPERTY, operator: 'equals' as const, value: 'GND' };
    expect(matchesQuery(track(3), gnd, nets)).toBe(true);
    expect(matchesQuery(zone(3), gnd, nets)).toBe(true);
    expect(matchesQuery(track(4), gnd, nets)).toBe(false);
    expect(matchesQuery(track(4), { ...gnd, value: '#4' }, nets)).toBe(true);
    // An item on no net answers no net.
    expect(matchesQuery(track(0), { ...gnd, operator: 'contains', value: '' }, nets)).toBe(false);
  });
});

// docs/mercator_pcb_quality_PRD.md Q-D10.
describe("a via's rows", () => {
  const tables: PropertyTables = { layer: () => null, lineType: () => null };
  const set = (entity: PcbVia, key: string, value: string | number | boolean): void => void applyProperties(entity, [{ key, value }], tables);
  const shown = (entity: PcbVia) => Object.fromEntries(selectionProperties([entity]).filter(({ key }) => key.startsWith('via')).map(({ key, value }) => [key, value]));

  it('are its size, its hole, its layers from 1, and its solder mask', () => {
    expect(shown(via(1))).toEqual({ viaDiameter: 0.6, viaDrill: 0.3, viaFromLayer: 1, viaToLayer: '', viaTented: true });
  });

  it('change it, and keep the first layer above the last', () => {
    const one = via(1);
    set(one, 'viaDiameter', 3);
    set(one, 'viaDrill', 1);
    set(one, 'viaTented', false);
    set(one, 'viaToLayer', 2);
    expect(one).toMatchObject({ diameter: 3, drill: 1, tented: false, fromCopper: 0, toCopper: 1 });
    set(one, 'viaFromLayer', 2);
    set(one, 'viaToLayer', 1);
    set(one, 'viaDrill', 0);
    expect(one).toMatchObject({ drill: 1, fromCopper: 0, toCopper: 1 });
    set(one, 'viaToLayer', '');
    set(one, 'viaFromLayer', 2);
    expect(one).toMatchObject({ fromCopper: 1, toCopper: -1 });
  });
});
