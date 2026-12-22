// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { codeFileFingerprint, type CodeFeature, type CodeFile } from './code-file';
import { isFxl, readFxl, readFxlAttributes } from './fxl';

// Code files of the shape Trimble writes (docs/mercator_surveying_PRD.md F13), with made-up codes.

interface Made {
  readonly styles?: string;
  readonly symbols?: string;
  readonly layers?: string;
  readonly words?: string;
  readonly blocks?: string;
  readonly features?: string;
}

const file = ({ styles = '', symbols = '', layers = '', words = '', blocks = '', features = '' }: Made): string => `<?xml version="1.0" encoding="utf-8"?>
<FeatureCodingDefinitions SchemaVersion="9" xmlns="http://trimble.com/schema/fxl">
  <LineStyleDefinitions Version="3.0" xmlns="http://trimble.com/schema/linestyle">${styles}</LineStyleDefinitions>
  <SymbolDefinitions Version="2" xmlns="http://trimble.com/schema/symbol">${symbols}</SymbolDefinitions>
  <LayerDefinitions>${layers}</LayerDefinitions>
  <ControlCodeDefinitions>${words}</ControlCodeDefinitions>
  <ControlCodeBlockDefinitions>${blocks}</ControlCodeBlockDefinitions>
  <FeatureDefinitions>${features}</FeatureDefinitions>
</FeatureCodingDefinitions>`;

const read = (made: Made): CodeFile => readFxl(file(made))!;
const layer = (name: string, color: string, style = 'Continuous', weight = '0'): string =>
  `<LayerDefinition><Name>${name}</Name><Color>${color}</Color><LineStyleName>${style}</LineStyleName><LineWeight>${weight}</LineWeight></LayerDefinition>`;
const style = (name: string, patterns: string, type = 'PartToJoin'): string =>
  `<LineStyleDefinition Name="${name}"><Units Reference="Paper" Length="Metric" /><PatternType>${type}</PatternType>${patterns}</LineStyleDefinition>`;
const stroke = (x1: number, y1: number, x2: number, y2: number, color = 'Empty'): string =>
  `<Line Color="${color}" LineWeight="1"><Location X="${x1}" Y="${y1}" /><Location X="${x2}" Y="${y2}" /></Line>`;
const arc = (x: number, y: number, radius: number, start: number, delta: number): string =>
  `<Arc Color="Empty"><Location X="${x}" Y="${y}" /><Radius>${radius}</Radius><StartAngle>${start}</StartAngle><DeltaAngle>${delta}</DeltaAngle></Arc>`;
const pattern = (total: number, shape: string): string => `<Pattern TotalLength="${total}" EndLength="0.1">${shape}</Pattern>`;
const symbol = (name: string, shapes: string): string =>
  `<SymbolDefinition Name="${name}"><Units Reference="Paper" Length="Metric" /><Component Number="1" Name="a">${shapes}</Component><Component Number="2" Name="b" /></SymbolDefinition>`;
const placed = (name: string, size: string, color = 'FE000000'): string =>
  `<Symbols><Symbol><DimensionOneValue>${size}</DimensionOneValue><Color>${color}</Color><SymbolName>${name}</SymbolName><Scale><FixedValue>1</FixedValue></Scale></Symbol></Symbols>`;
const inside = (styleName: string, color: string): string => `<Lines><Line><Color>${color}</Color><LineStyleName>${styleName}</LineStyleName></Line></Lines>`;

const only = (file: CodeFile): CodeFeature => {
  expect(file.features).toHaveLength(1);
  return file.features[0];
};

describe('codeFileFingerprint (field data PRD D3)', () => {
  const coded = (features: string, words = '') => file({ features, words });
  const point = (code: string): string => `<PointFeatureDefinition Code="${code}" Name="Well" />`;

  it('is the same for a file that only looks otherwise, and another one when a code changes', async () => {
    const of = async (text: string): Promise<string> => codeFileFingerprint(readFxl(text)!);
    const first = await of(coded(point('we')));
    expect(first).toMatch(/^[0-9a-f]{64}$/u);
    expect(await of(coded(point('we')).replaceAll('><', '>\n    <'))).toBe(first);
    expect(await of(coded(point('wx')))).not.toBe(first);
  });
});

describe('readFxl', () => {
  it('knows its file, and refuses another XML', () => {
    expect(isFxl(file({}))).toBe(true);
    expect(isFxl('<JOBFile />')).toBe(false);
    expect(readFxl('<JOBFile />')).toBeNull();
    expect(readFxl('<FeatureCodingDefinitions><open></FeatureCodingDefinitions>')).toBeNull();
    expect(read({})).toEqual({ writing: 'Spaced', features: [], words: [], items: [], notes: [] });
  });

  it('takes the words it has an action for, and names the others', () => {
    const { words, notes } = read({
      words: ['Start s', 'End e', 'Close c', 'StartArc sa', 'EndArc ea', 'StartCircleEdge ci'].map((w) => `<ControlCodeDefinition Type="${w.split(' ')[0]}" Code="${w.split(' ')[1]}" />`).join(''),
      blocks: '<ControlCodeBlockDefinition Type="From1Point" Code="r1" />',
    });
    expect(words).toEqual([
      { word: 's', action: 'Start' },
      { word: 'e', action: 'End' },
      { word: 'c', action: 'Close' },
      { word: 'sa', action: 'ArcStart' },
      { word: 'ea', action: 'ArcEnd' },
    ]);
    expect(notes).toEqual([{ kind: 'words', of: ['ci (StartCircleEdge)', 'r1 (From1Point)'] }]);
  });

  it("gives a line the style and the colour of the line inside it, and the layer's where those are the layer's", () => {
    const styles = style('Fence', pattern(0.5, stroke(0, 0, 0.5, 0)) + pattern(0.5, stroke(0.25, -0.1, 0.25, 0.1))) + style('Dash', pattern(2, stroke(0, 0, 1, 0)));
    const layers = layer('Edge', 'FFFF8000', 'Dash', '20');
    const line = (attributes: string, body = ''): string => `<LineFeatureDefinition Code="wi" Name="Wire" Layer="Edge" ${attributes}>${body}</LineFeatureDefinition>`;
    const of = (features: string): CodeFeature => only(read({ styles, layers, features }));

    expect(of(line('Color="FF0000FF" LineStyleName="Dash"', inside('Fence', 'FF00FF00')))).toEqual({
      code: 'wi',
      name: 'Wire',
      kind: 'Line',
      layer: 'Edge',
      color: '#00ff00',
      lineWeight: 0.2,
      lineStyle: 'Fence',
      symbol: null,
      symbolSize: null,
    });
    // Nothing inside: the feature's own. The layer's inside: the feature's colour, the layer's style.
    expect(of(line('Color="FF0000FF" LineStyleName="Fence"'))).toMatchObject({ color: '#0000ff', lineStyle: 'Fence' });
    expect(of(line('Color="FF0000FF" LineStyleName="Fence"', inside('BYLAYER', 'FE000000')))).toMatchObject({ color: '#0000ff', lineStyle: 'Dash' });
    expect(of(line('Color="FE000000" LineStyleName="BYLAYER"'))).toMatchObject({ color: '#ff8000', lineStyle: 'Dash' });
    expect(of(line('Color="FE000000" LineStyleName="Continuous"'))).toMatchObject({ lineStyle: null });
    // White is black on paper.
    expect(of(line('Color="FFFFFFFF"'))).toMatchObject({ color: '#000000' });
  });

  it('has the line styles as strokes, also those no code uses, and none for a line that is drawn whole', () => {
    const { items, features, notes } = read({
      styles:
        style('Wave', pattern(0.5, stroke(0, 0, 0.1, 0, 'ff0000ff')) + pattern(0.5, arc(0.2, 0, 0.1, 180, -180)) + pattern(0.5, stroke(0.3, 0, 0.3, 0))) +
        style('Whole', pattern(1, stroke(0, 0, 1, 0))) +
        style('Plain', pattern(10000, stroke(0, 0, 10000, 0.1)), 'Default') +
        style('Empty', '') +
        style('Unused', pattern(1, stroke(0, 0, 0.5, 0)), 'OneToPath'),
      features: ['Wave', 'Whole', 'Plain', 'Empty', 'Gone'].map((name) => `<LineFeatureDefinition Code="${name}" Name="" LineStyleName="${name}" />`).join(''),
    });
    expect(features.map((f) => f.lineStyle)).toEqual(['Wave', null, null, null, null]);
    expect(features[0]).toMatchObject({ layer: null, color: null, lineWeight: null });
    expect(items).toEqual([
      {
        name: 'Wave',
        kind: 'lineStyle',
        length: 0.5,
        strokes: [
          { draft: { kind: 'line', from: [0, 0], to: [0.1, 0] }, color: 0x0000ff },
          // Clockwise from 180° over the top: counter-clockwise from 0° to 180°.
          { draft: { kind: 'arc', center: [0.2, 0], radius: 0.1, start: 0, end: Math.PI }, color: null },
        ],
      },
      { name: 'Unused', kind: 'lineStyle', length: 1, strokes: [{ draft: { kind: 'line', from: [0, 0], to: [0.5, 0] }, color: null }] },
    ]);
    expect(notes).toEqual([
      { kind: 'stretched', of: ['Unused'] },
      { kind: 'missingItem', of: ['Gone'] },
    ]);
  });

  it("gives a point its symbol, sized, in the symbol's colour", () => {
    const symbols = symbol('Well', arc(0, 0, 0.5, 0, 360) + stroke(-0.5, 0, 0.5, 0)) + symbol('Bare', '');
    const point = (code: string, body: string, attributes = ''): string => `<PointFeatureDefinition Code="${code}" Name="A well" Layer="Sewer" Color="FE000000" ${attributes}>${body}</PointFeatureDefinition>`;
    const { features, items, notes } = read({
      symbols,
      layers: layer('Sewer', 'FF00FFFF'),
      features:
        point('we', placed('Well', '<FixedValue>0.7</FixedValue>')) +
        point('wo', placed('Well', '<FixedValue>1</FixedValue>', 'FFFF00FF')) +
        point('wd', placed('Well', '<AttributeName>Diameter</AttributeName>') + '<Attributes><DoubleAttribute Name="Diameter" /></Attributes>') +
        point('ba', placed('Bare', '<FixedValue>2</FixedValue>')) +
        point('go', placed('Gone', '<FixedValue>1</FixedValue>')) +
        point('no', ''),
    });
    expect(features.map((f) => [f.code, f.kind, f.symbol, f.symbolSize, f.color])).toEqual([
      ['we', 'Point', 'Well', 0.7, '#00ffff'],
      ['wo', 'Point', 'Well', null, '#ff00ff'],
      ['wd', 'Point', 'Well', null, '#00ffff'],
      ['ba', 'Point', null, 2, '#00ffff'],
      ['go', 'Point', null, null, '#00ffff'],
      ['no', 'Point', null, null, '#00ffff'],
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: 'Well', kind: 'symbol', length: 0 });
    expect(items[0].strokes.map((s) => s.draft.kind)).toEqual(['circle', 'line']);
    expect(notes).toEqual([
      { kind: 'attributes', of: ['wd'] },
      { kind: 'symbolSize', of: ['wd'] },
      { kind: 'missingItem', of: ['Gone'] },
    ]);
  });

  it('centres a symbol that was drawn nowhere near its insertion point, and leaves one beside it', () => {
    const { items, notes } = read({ symbols: symbol('Away', arc(119, 237, 0.5, 0, 360) + stroke(118.5, 237, 119.5, 237)) + symbol('Beside', arc(2, 0, 0.5, 0, 360)) });
    expect(items.map((item) => [item.name, item.strokes.map((s) => s.draft)])).toEqual([
      [
        'Away',
        [
          { kind: 'circle', center: [0, 0], radius: 0.5 },
          { kind: 'line', from: [-0.5, 0], to: [0.5, 0] },
        ],
      ],
      ['Beside', [{ kind: 'circle', center: [2, 0], radius: 0.5 }]],
    ]);
    expect(notes).toEqual([{ kind: 'strayed', of: ['Away'] }]);
  });

  it('takes an area by its border, and a code that is a line and a point as the line', () => {
    const { features, notes } = read({
      features:
        '<PointFeatureDefinition Code="PO" Name="Pond, a point" /><PointFeatureDefinition Code="p o" Name="" /><PointFeatureDefinition Code="" Name="" />' +
        '<PolygonFeatureDefinition Code="po" Name="Pond" Layer="Water" BorderColor="FF0000FF" FillColor="FE000000" BorderLineStyleName="Continuous" />',
    });
    expect(features).toHaveLength(1);
    expect(features[0]).toMatchObject({ code: 'po', name: 'Pond', kind: 'Area', color: '#0000ff', lineStyle: null });
    expect(notes).toEqual([
      { kind: 'fill', of: ['po'] },
      { kind: 'duplicate', of: ['PO'] },
      { kind: 'unreadable', of: ['p o', ''] },
    ]);
  });
});

describe('readFxlAttributes (field notes PRD F23)', () => {
  const features = `
    <PointFeatureDefinition Code="we" Name="Well">
      <Attributes>
        <ListAttribute Name="Kind" EntryMethod="Optional"><ListItems><Item>Open</Item><Item>Closed</Item></ListItems></ListAttribute>
        <DoubleAttribute Name="Depth" Description="d" EntryMethod="Required" DefaultValue="1.5" MinimumValue="0" MaximumValue="9.5" NumberOfDecimals="2" />
        <IntegerAttribute Name="Count" EntryMethod="Required" DefaultValue="1" MinimumValue="0" MaximumValue="10" />
        <StringAttribute Name="Remark" EntryMethod="Optional" MaximumLength="20" />
        <PhotoAttribute Name="Picture" EntryMethod="Optional" />
      </Attributes>
    </PointFeatureDefinition>
    <LineFeatureDefinition Code="fe" Name="Fence"><Attributes /></LineFeatureDefinition>
    <PolygonFeatureDefinition Code="ar" Name="Area"><Attributes><StringAttribute Name="Owner" EntryMethod="Optional" MaximumLength="5" /></Attributes></PolygonFeatureDefinition>`;

  it('gives each code its attributes in the file order, with kind, list, limits and entry method', () => {
    const read = readFxlAttributes(file({ features }))!;
    expect([...read.keys()]).toEqual(['we', 'ar']);
    expect(read.get('we')!.map((a) => [a.name, a.kind, a.required])).toEqual([
      ['Kind', 'list', false],
      ['Depth', 'double', true],
      ['Count', 'integer', true],
      ['Remark', 'string', false],
      ['Picture', 'photo', false],
    ]);
    const [list, double, integer, string] = read.get('we')!;
    expect(list.items).toEqual(['Open', 'Closed']);
    expect([double.defaultValue, double.lowest, double.highest, double.decimals]).toEqual([1.5, 0, 9.5, 2]);
    expect([integer.defaultValue, integer.decimals, string.longest, string.items]).toEqual([1, null, 20, []]);
    expect(read.get('ar')![0]).toMatchObject({ kind: 'string', longest: 5 });
  });

  it('is null for text that is no code file', () => {
    expect(readFxlAttributes('<a><b></a>')).toBeNull();
    expect(readFxlAttributes('<JOBFile />')).toBeNull();
  });
});
