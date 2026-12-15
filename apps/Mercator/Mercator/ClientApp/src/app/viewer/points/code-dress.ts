import { Color, colorByLayer, currentLayer, layerNameFrom, readKeyValues, STYLE_APP, type BlockRecord, type CadDocument, type Command, type Entity, type Insert, type Layer, type LineWeightType } from '@mintplayer/mercator-cad';
import { layerModeOf } from '@mintplayer/mercator-render';
import { insertScale, nearestLineWeight, parseColor, withSymbol } from '@mintplayer/mercator-snap';
import type { CodeFeatureRow } from '../../codes/code-rows';
import { modelPrintScaleOf } from '../styles/print-scale';
import type { StyleUses } from '../styles/style-uses';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import { newLayer } from './survey-setup';

// What a code's row gives what is drawn from it (docs/mercator_surveying_PRD.md D13, D15): its layer, colour, line width and
// line style, or its symbol. A row that leaves one of them out leaves it to the layer.

/** The ACI colour that is black on a light background and white on a dark one. */
const FOREGROUND = 7;

/**
 * A row's colour. Black and white are the foreground colour, which can be seen on every background. A colour of the AutoCAD
 * palette is its number there, because a plot style goes by those.
 */
export function codeColor(text: string | null): Color {
  const value = text === null ? null : parseColor(text);
  if (value === null) return colorByLayer;
  const color = new Color(value);
  if (!color.isTrueColor) return color;
  const { r, g, b } = color;
  if (r === g && g === b && (r === 0 || r === 255)) return Color.fromIndex(FOREGROUND);
  const indexed = Color.fromIndex(Color.approxIndex(r, g, b));
  return indexed.r === r && indexed.g === g && indexed.b === b ? indexed : color;
}

const layerNameOf = ({ layer }: CodeFeatureRow): string => (layer === null ? '' : layerNameFrom(layer));

/** The layers the codes draw on. `current` takes what has no layer of its own; undefined when no layer can be edited. */
export class CodeLayers {
  private readonly document: CadDocument;

  constructor(
    view: Opened,
    private readonly current: Layer | null | undefined,
  ) {
    this.document = view.builder.entities([]).document;
  }

  /** The name of the row's layer when nothing may be drawn on it, and otherwise null. A layer the drawing lacks is made. */
  lockedOf(row: CodeFeatureRow): string | null {
    const name = layerNameOf(row);
    if (name === '') return this.current === undefined ? (currentLayer(this.document)?.name ?? '0') : null;
    const layer = this.document.layers.get(name);
    return layer === null || layerModeOf(layer) === 'edit' ? null : layer.name;
  }
}

/** Makes the layers of these rows that the drawing lacks, each in the colour of the first row that draws on it. */
export function codeLayers(host: StylesHost, name: string, rows: Iterable<CodeFeatureRow>): Command {
  let command = emptyCommand(name);
  const { layers } = host.view.builder.entities([]).document;
  const made = new Set<string>();
  for (const row of rows) {
    const layer = layerNameOf(row);
    if (layer === '' || made.has(layer.toUpperCase()) || layers.get(layer) !== null) continue;
    made.add(layer.toUpperCase());
    const color = codeColor(row.color);
    command = joined(command, newLayer(host, name, layer, (record) => ({ ...record, color: { $t: 'Color', value: color.isByLayer ? FOREGROUND : color.value } })));
  }
  return command;
}

/** What of `uses` these rows need. */
export function usesOfRows({ builtIn, library }: StyleUses, rows: Iterable<CodeFeatureRow>): StyleUses {
  const keys = new Set([...rows].flatMap((row) => [row.lineStyle, row.symbol]));
  return {
    builtIn: builtIn.filter((name) => keys.has(name)),
    library: library.map((use) => ({ ...use, items: use.items.filter((item) => keys.has(item)) })).filter((use) => use.items.length > 0),
  };
}

export interface CodeDresser {
  /** Gives a line its row's layer, colour, width and line style. */
  line(line: Entity, row: CodeFeatureRow): void;
  /** Gives a point its row's symbol, layer and colour; with null it becomes a point without a symbol again. */
  point(insert: Insert, row: CodeFeatureRow | null): void;
}

/** What a point without a symbol of its own gets. */
export interface PlainPoint {
  readonly block: BlockRecord;
  readonly layer: Layer | null;
}

/**
 * `names` has what the items of the style drawings are called in this drawing (`applyStyleUses`). An item that is in no style
 * drawing any more is found by its own name, which its copy has.
 */
export function codeDresser(host: StylesHost, names: ReadonlyMap<string, string>, plain: PlainPoint): CodeDresser {
  const { layers, lineTypes, blockRecords } = host.view.builder.entities([]).document;
  const printScale = modelPrintScaleOf(host.view);
  const placed = (entity: Entity, row: CodeFeatureRow): void => {
    const own = layerNameOf(row) === '' ? null : layers.get(layerNameOf(row));
    // A point whose layer takes nothing stays on the current one; a line isn't drawn then.
    const layer = own !== null && layerModeOf(own) === 'edit' ? own : plain.layer;
    const color = codeColor(row.color);
    entity.layer = layer;
    entity.color = layer !== null && layer.color.equals(color) ? colorByLayer : color;
  };
  return {
    line: (line, row) => {
      placed(line, row);
      line.lineWeight = (row.lineWeight === null ? -1 : nearestLineWeight(row.lineWeight * 100)) as LineWeightType;
      line.lineType = row.lineStyle === null ? null : lineTypes.get(names.get(row.lineStyle) ?? row.lineStyle);
    },
    point: (insert, row) => {
      if (row === null) {
        withSymbol(insert, plain.block, 1, 0);
        insert.layer = plain.layer;
        insert.color = colorByLayer;
        return;
      }
      const block = row.symbol === null ? null : blockRecords.get(names.get(row.symbol) ?? row.symbol);
      if (block === null) withSymbol(insert, plain.block, 1);
      else withSymbol(insert, block, insertScale({ size: readKeyValues(block, STYLE_APP).get('size') === 'print' ? 'print' : 'world', printScale }, row.symbolSize ?? 1));
      placed(insert, row);
    },
  };
}
