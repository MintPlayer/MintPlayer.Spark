import { CodeNotes, usableCodes, usableWords, type CodeFeature, type CodeFile, type CodeItem, type CodeLineAction, type CodeStroke, type CodeWord } from './code-file';

// Trimble's code file, `.fxl` (docs/mercator_surveying_PRD.md D14, F13): XML, schema version 9. The structure and what a
// drawing made with it shows were measured on the offices' own files; nothing is copied from them.

export const isFxl = (text: string): boolean => /<FeatureCodingDefinitions[\s>]/u.test(text.slice(0, 4096));

const ACTIONS: Readonly<Record<string, CodeLineAction>> = { Start: 'Start', End: 'End', Close: 'Close', StartArc: 'ArcStart', EndArc: 'ArcEnd' };

/** A colour as the file has it, `AARRGGBB`: the layer's, or one of its own. White is black on paper. */
type FileColor = 'layer' | `#${string}`;

interface FileLayer {
  readonly color: FileColor;
  readonly lineStyle: string;
  readonly lineWeight: number | null;
}

/** The codes of a `.fxl`. Null when the text is not well formed, or is another XML. */
export function readFxl(text: string): CodeFile | null {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  const root = document.documentElement;
  if (document.getElementsByTagName('parsererror').length > 0 || root.localName !== 'FeatureCodingDefinitions') return null;
  const notes = new CodeNotes();

  const styles = new Map<string, CodeItem | 'solid'>();
  for (const element of within(root, 'LineStyleDefinitions', 'LineStyleDefinition')) {
    const style = lineStyleOf(element);
    styles.set(key(attribute(element, 'Name')), style);
    if (style !== 'solid' && textOf(childOf(element, 'PatternType')) === 'OneToPath') notes.add('stretched', style.name);
  }
  const symbols = new Map<string, CodeItem>();
  for (const element of within(root, 'SymbolDefinitions', 'SymbolDefinition')) {
    const drawn = symbolOf(element);
    const symbol = { ...drawn, strokes: homeStrokes(drawn.strokes) };
    symbols.set(key(symbol.name), symbol);
    if (symbol.strokes !== drawn.strokes) notes.add('strayed', symbol.name);
  }
  const layers = new Map<string, FileLayer>();
  for (const element of within(root, 'LayerDefinitions', 'LayerDefinition')) layers.set(key(property(element, 'Name')), layerOf(element));

  const words: CodeWord[] = [];
  for (const element of [...within(root, 'ControlCodeDefinitions', 'ControlCodeDefinition'), ...within(root, 'ControlCodeBlockDefinitions', 'ControlCodeBlockDefinition')]) {
    const [type, word] = [attribute(element, 'Type'), attribute(element, 'Code')];
    const action = element.localName === 'ControlCodeDefinition' ? ACTIONS[type] : undefined;
    if (action === undefined) notes.add('words', `${word} (${type})`);
    else words.push({ word, action });
  }

  const styleOf = (name: string, layer: FileLayer | undefined): string | null => {
    const own = key(name) === 'bylayer' || name === '' ? (layer?.lineStyle ?? '') : name;
    if (own === '' || key(own) === 'bylayer' || key(own) === 'continuous') return null;
    const style = styles.get(key(own));
    if (style === undefined) notes.add('missingItem', own);
    return style === undefined || style === 'solid' ? null : style.name;
  };

  const features: CodeFeature[] = [];
  const definitions = childOf(root, 'FeatureDefinitions');
  // A code that is a line and a point is a line: its points are drawn either way.
  for (const type of ['LineFeatureDefinition', 'PolygonFeatureDefinition', 'PointFeatureDefinition'] as const) {
    for (const element of childrenOf(definitions, type)) {
      const code = attribute(element, 'Code');
      const layerName = attribute(element, 'Layer');
      const layer = layers.get(key(layerName));
      const feature = { code, name: attribute(element, 'Name'), layer: layerName === '' ? null : layerName };
      if (childrenOf(childOf(element, 'Attributes')).length > 0) notes.add('attributes', code);

      if (type === 'PointFeatureDefinition') {
        const symbol = within(element, 'Symbols', 'Symbol')[0];
        const symbolName = property(symbol, 'SymbolName');
        const item = symbols.get(key(symbolName));
        if (symbolName !== '' && item === undefined) notes.add('missingItem', symbolName);
        const size = sizeOf(symbol);
        if (item !== undefined && size === null) notes.add('symbolSize', code);
        features.push({
          ...feature,
          kind: 'Point',
          color: colorOf([property(symbol, 'Color'), attribute(element, 'Color')], layer),
          lineWeight: null,
          lineStyle: null,
          symbol: item === undefined || item.strokes.length === 0 ? null : item.name,
          symbolSize: item === undefined || size === null || size === 1 ? null : size,
        });
        continue;
      }

      const area = type === 'PolygonFeatureDefinition';
      // A line feature names its style and its colour twice. Trimble draws the ones of the line inside it.
      const line = area ? undefined : within(element, 'Lines', 'Line')[0];
      if (area) notes.add('fill', code);
      features.push({
        ...feature,
        kind: area ? 'Area' : 'Line',
        color: colorOf([property(line, 'Color'), attribute(element, area ? 'BorderColor' : 'Color')], layer),
        lineWeight: layer?.lineWeight ?? null,
        lineStyle: styleOf(property(line, 'LineStyleName') || attribute(element, area ? 'BorderLineStyleName' : 'LineStyleName'), layer),
        symbol: null,
        symbolSize: null,
      });
    }
  }

  // All of them, also those no code uses yet: the surveyor can choose them for another code.
  const items = [...[...symbols.values()].filter((symbol) => symbol.strokes.length > 0), ...[...styles.values()].filter((style) => style !== 'solid')];
  return { writing: 'Spaced', features: usableCodes(features, notes), words: usableWords(words, notes), items, notes: notes.all() };
}

/** The kinds of attribute a code gives (docs/mercator_field_notes_PRD.md F23). */
export type CodeAttributeKind = 'list' | 'double' | 'integer' | 'string' | 'photo';

/** One attribute of a code, with its limits: each field is null when the file doesn't give it. */
export interface CodeAttribute {
  readonly name: string;
  readonly kind: CodeAttributeKind;
  readonly required: boolean;
  /** For a list: its items, in the file's order. */
  readonly items: readonly string[];
  readonly defaultValue: number | null;
  readonly lowest: number | null;
  readonly highest: number | null;
  readonly decimals: number | null;
  /** For a text: its longest length. */
  readonly longest: number | null;
}

const ATTRIBUTE_KINDS: Readonly<Record<string, CodeAttributeKind>> = {
  ListAttribute: 'list',
  DoubleAttribute: 'double',
  IntegerAttribute: 'integer',
  StringAttribute: 'string',
  PhotoAttribute: 'photo',
};

/**
 * The attributes of every code of a `.fxl`, by the code, each in the file's order (F23). A code without attributes is absent. Null when
 * the text is not well formed, or is another XML. A code given twice (as a point and as a line) keeps the attributes of its first.
 */
export function readFxlAttributes(text: string): ReadonlyMap<string, readonly CodeAttribute[]> | null {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  const root = document.documentElement;
  if (document.getElementsByTagName('parsererror').length > 0 || root.localName !== 'FeatureCodingDefinitions') return null;
  const out = new Map<string, readonly CodeAttribute[]>();
  for (const element of childrenOf(childOf(root, 'FeatureDefinitions'))) {
    if (!['PointFeatureDefinition', 'LineFeatureDefinition', 'PolygonFeatureDefinition'].includes(element.localName)) continue;
    const code = attribute(element, 'Code');
    const read = childrenOf(childOf(element, 'Attributes')).flatMap((definition): CodeAttribute[] => {
      const kind = ATTRIBUTE_KINDS[definition.localName];
      if (kind === undefined) return [];
      return [
        {
          name: attribute(definition, 'Name'),
          kind,
          required: attribute(definition, 'EntryMethod') === 'Required',
          items: kind === 'list' ? childrenOf(childOf(definition, 'ListItems'), 'Item').map((item) => textOf(item)) : [],
          defaultValue: numberOf(attribute(definition, 'DefaultValue')),
          lowest: numberOf(attribute(definition, 'MinimumValue')),
          highest: numberOf(attribute(definition, 'MaximumValue')),
          decimals: numberOf(attribute(definition, 'NumberOfDecimals')),
          longest: numberOf(attribute(definition, 'MaximumLength')),
        },
      ];
    });
    if (read.length > 0 && !out.has(code)) out.set(code, read);
  }
  return out;
}

const key = (name: string): string => name.toLowerCase();

/** The first colour given that is not the layer's, else the layer's. */
function colorOf(given: readonly string[], layer: FileLayer | undefined): string | null {
  const color = given.map(fileColor).find((value) => value !== 'layer') ?? layer?.color ?? 'layer';
  return color === 'layer' ? null : color;
}

function fileColor(text: string): FileColor {
  const [, alpha, rgb] = /^([0-9a-f]{2})([0-9a-f]{6})$/iu.exec(text.trim()) ?? [];
  if (alpha === undefined || rgb === undefined || alpha.toLowerCase() === 'fe') return 'layer';
  return /^f{6}$/iu.test(rgb) ? '#000000' : `#${rgb.toLowerCase()}`;
}

function layerOf(element: Element): FileLayer {
  // Hundredths of a millimetre; 0 is the program's own width.
  const weight = numberOf(property(element, 'LineWeight'));
  return {
    color: fileColor(property(element, 'Color')),
    lineStyle: property(element, 'LineStyleName'),
    lineWeight: weight === null || weight <= 0 ? null : weight / 100,
  };
}

/** A fixed size, with the scale beside it; null when the surveyor types it. */
function sizeOf(symbol: Element | undefined): number | null {
  const size = numberOf(textOf(childOf(childOf(symbol, 'DimensionOneValue'), 'FixedValue')));
  if (size === null || size <= 0) return null;
  const scale = numberOf(textOf(childOf(childOf(symbol, 'Scale'), 'FixedValue')));
  return size * (scale === null || scale <= 0 ? 1 : scale);
}

const symbolOf = (element: Element): CodeItem => ({
  name: attribute(element, 'Name'),
  kind: 'symbol',
  strokes: childrenOf(element, 'Component').flatMap(strokesOf),
  length: 0,
});

/** How many times its own size a symbol may lie from its insertion point. */
const STRAYED = 10;

/**
 * The strokes of a symbol, centred on its insertion point when they were drawn nowhere near it. The offices' file has one at
 * 119 by 237 that is 1 wide: it was drawn at the place it was surveyed, and would be put hundreds of metres from its point.
 */
function homeStrokes(strokes: CodeItem['strokes']): CodeItem['strokes'] {
  if (strokes.length === 0) return strokes;
  const corners = strokes.flatMap(({ draft }) =>
    draft.kind === 'line'
      ? [draft.from, draft.to]
      : [
          [draft.center[0] - draft.radius, draft.center[1] - draft.radius] as const,
          [draft.center[0] + draft.radius, draft.center[1] + draft.radius] as const,
        ],
  );
  const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
  const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [x, y] = [(left + right) / 2, (bottom + top) / 2];
  if (Math.hypot(x, y) <= STRAYED * Math.max(right - left, top - bottom)) return strokes;
  const home = (point: readonly [number, number]): readonly [number, number] => [point[0] - x, point[1] - y];
  return strokes.map(({ draft, color }) => ({
    draft: draft.kind === 'line' ? { ...draft, from: home(draft.from), to: home(draft.to) } : { ...draft, center: home(draft.center) },
    color,
  }));
}

/** A line style, or that it is no more than a line. `EndLength` is the stroke's own length, which says nothing new. */
function lineStyleOf(element: Element): CodeItem | 'solid' {
  const patterns = childrenOf(element, 'Pattern');
  const length = Math.max(0, ...patterns.map((pattern) => numberOf(attribute(pattern, 'TotalLength')) ?? 0));
  const strokes = patterns.flatMap(strokesOf);
  if (length === 0 || strokes.length === 0 || textOf(childOf(element, 'PatternType')) === 'Default') return 'solid';
  const along = strokes.length === 1 ? strokes[0].draft : null;
  if (along?.kind === 'line' && along.from[1] === 0 && along.to[1] === 0 && Math.abs(along.to[0] - along.from[0]) >= length) return 'solid';
  return { name: attribute(element, 'Name'), kind: 'lineStyle', strokes, length };
}

function strokesOf(parent: Element): { draft: CodeStroke; color: number | null }[] {
  return childrenOf(parent).flatMap((element) => {
    const places = childrenOf(element, 'Location').map((location) => [numberOf(attribute(location, 'X')), numberOf(attribute(location, 'Y'))]);
    const [at, to] = places.map(([x, y]) => (x === null || x === undefined || y === null || y === undefined ? null : ([x, y] as const)));
    if (at === null || at === undefined) return [];
    const color = fileColor(attribute(element, 'Color'));
    const own = color.startsWith('#') ? parseInt(color.slice(1), 16) : null;
    if (element.localName === 'Line')
      return to === null || to === undefined || (at[0] === to[0] && at[1] === to[1]) ? [] : [{ draft: { kind: 'line', from: at, to }, color: own }];
    if (element.localName !== 'Arc') return [];
    const [radius, start, delta] = ['Radius', 'StartAngle', 'DeltaAngle'].map((name) => numberOf(property(element, name)));
    if (radius === null || start === null || delta === null || radius <= 0 || delta === 0) return [];
    return [{ draft: arcOf(at, radius, start, delta), color: own }];
  });
}

/** An arc from its start angle over a signed sweep, both in degrees; 360 of them is a circle. */
function arcOf(center: readonly [number, number], radius: number, start: number, delta: number): CodeStroke {
  if (Math.abs(delta) >= 359.99) return { kind: 'circle', center, radius };
  const radians = (degrees: number): number => ((((degrees % 360) + 360) % 360) * Math.PI) / 180;
  return { kind: 'arc', center, radius, start: radians(Math.min(start, start + delta)), end: radians(Math.max(start, start + delta)) };
}

const childrenOf = (element: Element | undefined, name?: string): Element[] =>
  element === undefined ? [] : [...element.children].filter((child) => name === undefined || child.localName === name);
const childOf = (element: Element | undefined, name: string): Element | undefined => childrenOf(element, name)[0];
const within = (element: Element, parent: string, name: string): Element[] => childrenOf(childOf(element, parent), name);
const attribute = (element: Element | undefined, name: string): string => element?.getAttribute(name)?.trim() ?? '';
const textOf = (element: Element | undefined): string => element?.textContent.trim() ?? '';

/** A value the files write as a child element in one place and as an attribute in another. */
const property = (element: Element | undefined, name: string): string => textOf(childOf(element, name)) || attribute(element, name);

function numberOf(text: string): number | null {
  const value = Number(text);
  return text === '' || !Number.isFinite(value) ? null : value;
}
