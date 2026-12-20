import { signal } from '@angular/core';
import { PcbLayerRole } from '@mintplayer/mercator-cad';
import type { LayerState } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import translations from '../../../../../App_Data/translations.json';
import { VIEWER_COMMANDS } from '../viewer-commands';
import { CurrentLayer } from './current-layer';
import { defaultLayer, dimmedLayers, layerGroups, layerOfSide, layerOfTool, layersOfBoard, layerTitle, toolOnLayer, type LayerSpace } from './pcb-layers';

// docs/mercator_command_ui_PRD.md D32-D34: a board's layers by what they are for.

const layer = (name: string, role?: number, copper = -1): LayerState => ({ name, rgb: [200, 100, 40], mode: 'edit', ...(role === undefined ? {} : { pcb: { role, copper } }) });

/** A four-layer board's layers, in the order a design has them. */
const layers: LayerState[] = [
  { ...layer('Schematic', PcbLayerRole.Schematic), current: true },
  layer('F.Cu', PcbLayerRole.Copper, 0),
  layer('In2.Cu', PcbLayerRole.Copper, 2),
  layer('In1.Cu', PcbLayerRole.Copper, 1),
  layer('B.Cu', PcbLayerRole.Copper, 3),
  layer('F.SilkS', PcbLayerRole.SilkTop),
  layer('B.SilkS', PcbLayerRole.SilkBottom),
  layer('F.Mask', PcbLayerRole.MaskTop),
  layer('Edge.Cuts', PcbLayerRole.Outline),
  layer('Keepout', PcbLayerRole.KeepOut),
  layer('0'),
];
const texts = (translations as unknown as { app: Record<string, Record<string, string>> }).app;
const english = (key: string): string => texts[key.replace(/^app\./, '')]?.['en'] ?? `missing ${key}`;

describe('a layer’s plain name (D33)', () => {
  it('says what it is and where, and an inner layer its number', () => {
    const titles = layers.map((row) => layerTitle(row, 4)).map((title) => (title === null ? null : english(title.key).replace('{n}', String(title.n))));
    expect(titles).toEqual([
      'Schematic',
      'Copper, top',
      'Copper, inner 2',
      'Copper, inner 1',
      'Copper, bottom',
      'Silkscreen, top',
      'Silkscreen, bottom',
      'Solder mask, top',
      'Board outline',
      'Keep-out',
      null,
    ]);
  });
});

describe('the layer of a board turned over (docs/mercator_pcb_quality_PRD.md Q-D24)', () => {
  const other = (name: string, below: boolean, of: readonly LayerState[] = layers): string | null => layerOfSide(of, of.find((row) => row.name === name)!, below)?.name ?? null;

  it('is the same kind of layer on the side now seen', () => {
    expect([other('F.Cu', true), other('F.SilkS', true)]).toEqual(['B.Cu', 'B.SilkS']);
    expect([other('B.Cu', false), other('B.SilkS', false)]).toEqual(['F.Cu', 'F.SilkS']);
  });

  it('is none for a layer of that side already, of neither side, or that has no other', () => {
    expect([other('B.Cu', true), other('F.SilkS', false), other('In1.Cu', true), other('Edge.Cuts', true), other('0', true), other('F.Mask', true)]).toEqual([null, null, null, null, null, null]);
    expect(other('F.Cu', true, [layer('F.Cu', PcbLayerRole.Copper, 0)])).toBeNull();
  });
});

describe('the layer list’s groups (D33)', () => {
  const names = (space: LayerSpace): string[] => layerGroups(layers, space).map(({ key, folded, layers: rows }) => `${key === null ? '' : english(key)}${folded ? ' (folded)' : ''}: ${rows.map((row) => row.layer.name).join(' ')}`);

  it('are in the order of use on a board, copper from the top down, the rest folded', () => {
    expect(names('board')).toEqual(['Copper: F.Cu In1.Cu In2.Cu B.Cu', 'Outline: Edge.Cuts', 'Silkscreen: F.SilkS B.SilkS', 'Keep-out: Keepout', 'Other layers (folded): Schematic F.Mask 0']);
  });

  it('are the sheet’s own layers first on a sheet, and the drawing’s own order anywhere else', () => {
    expect(names('sheet')).toEqual(['On the sheet: Schematic 0', 'Board layers (folded): F.Cu In2.Cu In1.Cu B.Cu F.SilkS B.SilkS F.Mask Edge.Cuts Keepout']);
    expect(names('drawing')).toEqual([`: ${layers.map(({ name }) => name).join(' ')}`]);
  });

  it('keep each layer’s place in the drawing, which a change names it by', () => {
    for (const { index, layer: row } of layerGroups(layers, 'board').flatMap((group) => group.layers)) expect(layers[index]).toBe(row);
  });
});

// docs/mercator_multi_board_PRD.md D5: boards of one drawing with more or less copper than another.
describe('the layers of one board among several', () => {
  it('are its own copper, numbered from its top, and everything else as it is', () => {
    const own = layersOfBoard(layers, ['F.Cu', 'B.Cu']);
    expect(own.map(({ name }) => name)).toEqual(layers.map(({ name }) => name));
    expect(own.filter(({ pcb }) => pcb?.role === PcbLayerRole.Copper).map(({ name, pcb }) => [name, pcb!.copper])).toEqual([['F.Cu', 0], ['B.Cu', 1]]);
    expect(own.filter(({ absent }) => absent).map(({ name }) => name)).toEqual(['In2.Cu', 'In1.Cu']);
    expect(layersOfBoard(layers, null)).toBe(layers);
  });

  it('are the only ones in the list, with the bottom as its last copper', () => {
    const [copper] = layerGroups(layersOfBoard(layers, ['F.Cu', 'B.Cu']), 'board');
    expect(copper.layers.map(({ index, layer: { name }, title }) => [index, name, english(title!.key)])).toEqual([[1, 'F.Cu', 'Copper, top'], [4, 'B.Cu', 'Copper, bottom']]);
  });
});

describe('the current layer (D32)', () => {
  it('is the top copper on a board and the schematic’s on a sheet, and the drawing’s own elsewhere', () => {
    expect(defaultLayer(layers, 'board')?.name).toBe('F.Cu');
    expect(defaultLayer(layers, 'sheet')?.name).toBe('Schematic');
    expect(defaultLayer([layer('0'), { ...layer('Walls'), current: true }], 'drawing')?.name).toBe('Walls');
  });

  it('is remembered by the board and the sheets apart, and falls back when its layer goes', () => {
    const [all, space] = [signal<readonly LayerState[]>(layers), signal<LayerSpace>('board')];
    const current = new CurrentLayer(all, space);
    current.choose('B.Cu');
    space.set('sheet');
    expect(current.state()?.name).toBe('Schematic');
    space.set('board');
    expect(current.state()?.name).toBe('B.Cu');
    expect(current.change()).toEqual({ key: 'layer', value: 'B.Cu' });
    all.set(layers.filter(({ name }) => name !== 'B.Cu'));
    expect(current.state()?.name).toBe('F.Cu');
  });

  it('changes nothing about new shapes in an ordinary drawing until one is chosen', () => {
    const current = new CurrentLayer(signal<readonly LayerState[]>([{ ...layer('0'), current: true }, layer('Walls')]), signal<LayerSpace>('drawing'));
    expect(current.change()).toBeNull();
    current.choose('Walls');
    expect(current.change()).toEqual({ key: 'layer', value: 'Walls' });
    current.reset();
    expect(current.change()).toBeNull();
  });

  it('steps aside for a tool that needs another layer', () => {
    const [silk, bottom] = [layers.find(({ name }) => name === 'F.SilkS')!, layers.find(({ name }) => name === 'B.Cu')!];
    expect(layerOfTool('pcbOutline', layers, silk)?.name).toBe('Edge.Cuts');
    expect(layerOfTool('pcbRoute', layers, silk)?.name).toBe('F.Cu');
    expect(layerOfTool('pcbRoute', layers, bottom)?.name).toBe('B.Cu');
    expect(layerOfTool('circle', layers, silk)?.name).toBe('F.SilkS');
    expect(layerOfTool(null, layers, silk)?.name).toBe('F.SilkS');
  });
});

describe('what a layer draws (D34)', () => {
  const on = (name: string, command: string) => toolOnLayer(command, layers.find((row) => row.name === name)?.pcb);

  it('makes a line on copper a track, and a filled shape a copper area', () => {
    for (const command of ['line', 'polyline']) expect(on('B.Cu', command)).toMatchObject({ run: 'pcbRoute' });
    for (const command of ['rectangle', 'polygon', 'plane']) expect(on('F.Cu', command)).toMatchObject({ run: 'pcbZone' });
    expect(on('F.Cu', 'circle')).toBeNull();
    expect(on('F.Cu', 'pcbRoute')).toBeNull();
  });

  it('makes areas alone on the keep-out layer, and refuses a fill on the outline', () => {
    expect(on('Keepout', 'rectangle')).toMatchObject({ run: 'pcbKeepOut' });
    expect(on('Keepout', 'line')).toHaveProperty('refuse');
    expect(on('Edge.Cuts', 'plane')).toHaveProperty('refuse');
    for (const command of ['line', 'arc', 'circle', 'rectangle']) expect(on('Edge.Cuts', command)).toBeNull();
  });

  it('leaves the silkscreen and layers without a meaning alone', () => {
    for (const name of ['F.SilkS', 'Schematic', '0']) for (const command of ['line', 'rectangle', 'plane']) expect(on(name, command)).toBeNull();
  });

  it('names commands and texts that exist', () => {
    const ids = new Set(VIEWER_COMMANDS.map((command) => command.id));
    const tools = ['line', 'polyline', 'rectangle', 'polygon', 'plane', 'circle'].flatMap((command) => layers.map(({ pcb }) => ({ command, tool: toolOnLayer(command, pcb) })));
    expect(tools.filter(({ command }) => !ids.has(command))).toEqual([]);
    for (const { tool } of tools) {
      if (tool === null) continue;
      if ('run' in tool) expect(ids).toContain(tool.run);
      expect(english('run' in tool ? tool.say : tool.refuse)).not.toContain('missing');
    }
  });
});

describe('dimming (D33)', () => {
  it('keeps the current layer and takes the others towards the background', () => {
    const dimmed = dimmedLayers(layers, 'F.Cu', [0, 0, 0]);
    expect(dimmed.find(({ name }) => name === 'F.Cu')!.rgb).toEqual([200, 100, 40]);
    expect(dimmed.find(({ name }) => name === 'B.Cu')!.rgb).toEqual([50, 25, 10]);
  });
});
