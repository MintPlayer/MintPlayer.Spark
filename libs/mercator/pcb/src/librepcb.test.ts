import { describe, expect, it } from 'vitest';
import { PackAssembly, PackLayerRole, PackPadKind, PackPadShape, PackShapeKind } from './generated/pack';
import { LibrepcbReader } from './generated/librepcb';

// LibrePCB's libraries into the pack format (Mercator.Pcb/pg/librepcb.pg; docs/mercator_pcb_PRD.md D8, §5.4 L4, spike S13).
//
// The resistor fixtures are real elements of LibrePCB's official library (CC0-1.0), github.com/LibrePCB-Libraries/LibrePCB_Base.lplib:
// symbol "Resistor EU" (sym/75372c18-...), component "Resistor" (cmp/ef80cd5e-...), device "Resistor 2012 (0805)" (dev/078650d3-...)
// and package "RESC2012 (0805)" (pkg/2d00d07c-..., its two density levels, each cut to what the assertions read). The others are
// written by hand in the same format.

const BASE = 'LibrePCB Base';

const RES_SYMBOL = `(librepcb_symbol 75372c18-3ba4-42e8-b3b2-2eb5039d441e
 (name "Resistor EU")
 (description "Resistor European (IEC 60617)")
 (keywords "resistor,resistance")
 (grid_interval 2.54)
 (pin 2e4f8b10-ad5a-443e-b408-e183efaa4758 (name "1")
  (position -5.08 0.0) (rotation 0.0) (length 2.0)
  (name_position 3.27 0.0) (name_rotation 0.0) (name_height 2.5)
  (name_align left center)
 )
 (pin 2731f213-ee20-4eb0-a18b-ad97d9fea7a0 (name "2")
  (position 5.08 0.0) (rotation 180.0) (length 2.0)
  (name_position 3.27 0.0) (name_rotation 0.0) (name_height 2.5)
  (name_align left center)
 )
 (polygon 0ac20b9b-7198-4f0e-aa93-f081914d8f92 (layer sym_outlines)
  (width 0.254) (fill false) (grab_area true)
  (vertex (position -3.08 -1.016) (angle 0.0))
  (vertex (position -3.08 1.016) (angle 0.0))
  (vertex (position 3.08 1.016) (angle 0.0))
  (vertex (position 3.08 -1.016) (angle 0.0))
  (vertex (position -3.08 -1.016) (angle 0.0))
 )
 (polygon 2488680f-7098-402d-bbfb-9ec187e2c93f (layer sym_hidden_grab_areas)
  (width 0.0) (fill true) (grab_area true)
  (vertex (position 0.0 2.54) (angle 0.0))
  (vertex (position 3.81 2.54) (angle 0.0))
  (vertex (position 3.81 -2.54) (angle 0.0))
 )
 (text bab382bd-43f9-4a5e-ab62-6af84bd669f8 (layer sym_names) (height 2.54)
  (align left bottom) (position -3.08 1.016) (rotation 0.0) (lock false)
  (value "{{NAME}}")
 )
 (text c7fc8f16-1080-48e4-a232-7deb0dd96624 (layer sym_values) (height 2.54)
  (align left top) (position -3.08 -1.016) (rotation 0.0) (lock false)
  (value "{{VALUE}}")
 )
)`;

const RES_COMPONENT = `(librepcb_component ef80cd5e-2689-47ee-8888-31d04fc99174
 (name "Resistor")
 (name (locale "de_DE") "Widerstand")
 (description "Ordinary fixed resistor")
 (description (locale "de_DE") "Gewöhnlicher Festwiderstand")
 (keywords "resistor,resistance")
 (default_value "{{RESISTANCE}}")
 (prefix "R")
 (attribute "RESISTANCE" (type resistance) (unit ohm) (value ""))
 (signal 3452d36e-1ce8-4b7c-8e5b-90c2e4929ed8 (name "1") (role passive)
  (required true) (negated false) (clock false) (forced_net "")
 )
 (signal ad623f98-9e73-49c3-9404-f7cfa99d17cd (name "2") (role passive)
  (required true) (negated false) (clock false) (forced_net "")
 )
 (variant a5995314-f535-45d4-8bd8-2d0b8a0dc42a (norm "IEC 60617")
  (name "European")
  (description "")
  (gate 5988c66a-f507-487e-9b40-486502e8c9bd
   (symbol 75372c18-3ba4-42e8-b3b2-2eb5039d441e)
   (position 0.0 0.0) (rotation 0.0) (required true) (suffix "")
   (pin 2731f213-ee20-4eb0-a18b-ad97d9fea7a0 (signal ad623f98-9e73-49c3-9404-f7cfa99d17cd) (text none))
   (pin 2e4f8b10-ad5a-443e-b408-e183efaa4758 (signal 3452d36e-1ce8-4b7c-8e5b-90c2e4929ed8) (text none))
  )
 )
 (variant d16e1f44-16af-4773-a310-de370f744548 (norm "IEEE 315")
  (name "American")
  (description "")
  (gate 169660fd-968a-4d3e-83f5-47f973b4ecd8
   (symbol 11111111-8dab-4a6c-a672-274c5bf09b68)
   (position 0.0 0.0) (rotation 0.0) (required true) (suffix "")
  )
 )
)`;

const RES_DEVICE = `(librepcb_device 078650d3-483c-4b9e-a848-b14f1aad2edc
 (name "Resistor 2012 (0805)")
 (description "Generic SMD resistor 2012 (imperial 0805).")
 (keywords "2012,0805,r,resistor,resistance,smd,smt")
 (component ef80cd5e-2689-47ee-8888-31d04fc99174)
 (package 2d00d07c-bfc1-4a96-a1cb-195c5ff93db9)
 (pad 79ee45af-e972-4d1d-8866-88585eb544f9 (optional false)
  (signal ad623f98-9e73-49c3-9404-f7cfa99d17cd)
 )
 (pad af8c5acf-1aca-4567-90cf-1de3ecb6f642 (optional false)
  (signal 3452d36e-1ce8-4b7c-8e5b-90c2e4929ed8)
 )
 (approved no_parts)
)`;

const RES_FOOTPRINT_B = `
 (footprint e8596efa-bd51-4063-87aa-a44fa5640576
  (name "Density Level B (median protrusion)")
  (description "")
  (pad 79ee45af-e972-4d1d-8866-88585eb544f9 (side top) (shape roundrect)
   (position 0.975 0.0) (rotation 0.0) (size 0.75 1.25) (radius 0.0)
   (stop_mask auto) (solder_paste auto) (clearance 0.0) (function standard)
   (package_pad 79ee45af-e972-4d1d-8866-88585eb544f9)
  )
  (pad af8c5acf-1aca-4567-90cf-1de3ecb6f642 (side top) (shape roundrect)
   (position -0.975 0.0) (rotation 0.0) (size 0.75 1.25) (radius 0.0)
   (stop_mask auto) (solder_paste auto) (clearance 0.0) (function standard)
   (package_pad af8c5acf-1aca-4567-90cf-1de3ecb6f642)
  )
  (polygon 37b4838c-a7f8-451d-905e-3706384b4ddc (layer top_documentation)
   (width 0.0) (fill true) (grab_area false)
   (vertex (position -1.0 0.625) (angle 0.0))
   (vertex (position -0.6 0.625) (angle 0.0))
   (vertex (position -0.6 -0.625) (angle 0.0))
   (vertex (position -1.0 -0.625) (angle 0.0))
   (vertex (position -1.0 0.625) (angle 0.0))
  )
  (polygon c646d954-1eff-45d5-8341-d1a963a6ba55 (layer top_documentation)
   (width 0.25) (fill false) (grab_area false)
   (vertex (position -0.6 0.5) (angle 0.0))
   (vertex (position 0.6 0.5) (angle 0.0))
  )
  (polygon d2cbc4ed-54fa-4688-81a8-864bf307b91f (layer top_legend)
   (width 0.25) (fill false) (grab_area false)
   (vertex (position -0.325 0.75) (angle 0.0))
   (vertex (position 0.325 0.75) (angle 0.0))
  )
  (polygon aef23079-ded8-4325-b423-60ae42cf7f02 (layer top_package_outlines)
   (width 0.0) (fill false) (grab_area false)
   (vertex (position -1.0 0.625) (angle 0.0))
   (vertex (position 1.0 0.625) (angle 0.0))
   (vertex (position 1.0 -0.625) (angle 0.0))
   (vertex (position -1.0 -0.625) (angle 0.0))
  )
  (polygon e73a126b-d0fe-4120-9400-d302fc8b754f (layer top_courtyard)
   (width 0.0) (fill false) (grab_area false)
   (vertex (position -1.6 0.875) (angle 0.0))
   (vertex (position 1.6 0.875) (angle 0.0))
   (vertex (position 1.6 -0.875) (angle 0.0))
   (vertex (position -1.6 -0.875) (angle 0.0))
  )
  (stroke_text 4950b973-32f3-4283-a608-5ba302ece963 (layer top_names)
   (height 1.0) (stroke_width 0.2) (letter_spacing auto) (line_spacing auto)
   (align center bottom) (position 0.0 1.425) (rotation 0.0) (lock false)
   (auto_rotate true) (mirror false) (value "{{NAME}}")
  )
  (stroke_text bb6f494d-576b-4b13-b10c-fd0781c5b8c3 (layer top_values)
   (height 1.0) (stroke_width 0.2) (letter_spacing auto) (line_spacing auto)
   (align center top) (position 0.0 -1.425) (rotation 0.0) (lock false)
   (auto_rotate true) (mirror false) (value "{{VALUE}}")
  )
 )`;

const RES_FOOTPRINT_A = `
 (footprint 75d2f5cb-4920-4f04-a83d-21bd28174f10
  (name "Density Level A (max protrusion)")
  (description "")
  (pad 79ee45af-e972-4d1d-8866-88585eb544f9 (side top) (shape roundrect)
   (position 1.075 0.0) (rotation 0.0) (size 0.95 1.35) (radius 0.0)
   (stop_mask auto) (solder_paste auto) (clearance 0.0) (function standard)
   (package_pad 79ee45af-e972-4d1d-8866-88585eb544f9)
  )
  (pad af8c5acf-1aca-4567-90cf-1de3ecb6f642 (side top) (shape roundrect)
   (position -1.075 0.0) (rotation 0.0) (size 0.95 1.35) (radius 0.0)
   (stop_mask auto) (solder_paste auto) (clearance 0.0) (function standard)
   (package_pad af8c5acf-1aca-4567-90cf-1de3ecb6f642)
  )
 )`;

function resPackage(footprints: string): string {
  return `(librepcb_package 2d00d07c-bfc1-4a96-a1cb-195c5ff93db9
 (name "RESC2012 (0805)")
 (description "Generic chip resistor 2012 (imperial 0805).")
 (keywords "2012,0805,r,resistor,chip,generic")
 (assembly_type smt)
 (pad af8c5acf-1aca-4567-90cf-1de3ecb6f642 (name "1"))
 (pad 79ee45af-e972-4d1d-8866-88585eb544f9 (name "2"))${footprints}
)`;
}

function feedResistor(reader: LibrepcbReader, library = BASE): string[] {
  return [
    reader.addSymbol(RES_SYMBOL, library),
    reader.addPackage(resPackage(RES_FOOTPRINT_B + RES_FOOTPRINT_A), library),
    reader.addComponent(RES_COMPONENT, library),
    reader.addDevice(RES_DEVICE, library),
  ];
}

describe('LibrepcbReader: the resistor of the Base library', () => {
  const reader = new LibrepcbReader();
  reader.setVersion(BASE, '0.4.4');
  const reasons = feedResistor(reader);
  const result = reader.finish();
  const lib = result[0].library;

  it('reads every file and tags the library', () => {
    expect(reasons).toEqual(['', '', '', '']);
    expect(result.length).toBe(1);
    expect(result[0].skipped.length).toBe(0);
    expect(lib.source).toBe('librepcb');
    expect(lib.licence).toBe('CC0-1.0');
    expect(lib.name).toBe(BASE);
    expect(lib.version).toBe('0.4.4');
  });

  it('turns the symbol\'s pins around: where it meets the body, pointing out of it', () => {
    const symbol = lib.symbols[0];
    expect(symbol.name).toBe('Resistor EU');
    expect(symbol.keywords).toBe('resistor,resistance');
    expect(symbol.pins.length).toBe(2);
    const [one, two] = symbol.pins;
    // LibrePCB: position (-5.08, 0) is the free end, the pin runs 2 mm to the right into the body.
    expect(one.number).toBe('1');
    expect(one.name).toBe('1');
    expect(one.x).toBeCloseTo(-3.08, 9);
    expect(one.y).toBeCloseTo(0, 9);
    expect(one.length).toBe(2);
    expect(one.rotation).toBeCloseTo(Math.PI, 9);
    expect(one.showNumber).toBe(false);
    expect(two.x).toBeCloseTo(3.08, 9);
    expect(two.rotation).toBeCloseTo(0, 9);
  });

  it('draws the symbol on the schematic role with placeholders, and drops the hidden grab areas', () => {
    const shapes = lib.symbols[0].shapes;
    const lines = shapes.filter((s: any) => s.kind === PackShapeKind.Line);
    expect(lines.length).toBe(4);
    expect(lines.every((s: any) => s.role === PackLayerRole.Schematic && s.width === 0.254)).toBe(true);
    expect(shapes.filter((s: any) => s.kind === PackShapeKind.Polygon).length).toBe(0);
    const texts = shapes.filter((s: any) => s.kind === PackShapeKind.Text);
    expect(texts.map((t: any) => t.text)).toEqual(['{Designator}', '{Value}']);
    expect(texts[0].alignX).toBe(-1);
    expect(texts[0].alignY).toBe(-1);
    expect(texts[1].alignY).toBe(1);
    expect(texts[0].points[0]).toBeCloseTo(-3.08, 9);
  });

  it('makes one footprint per footprint of the package, named by package and footprint', () => {
    expect(lib.footprints.map((f: any) => f.name)).toEqual([
      'RESC2012 (0805)_Density Level B (median protrusion)',
      'RESC2012 (0805)_Density Level A (max protrusion)',
    ]);
    const b = lib.footprints[0];
    expect(b.assembly).toBe(PackAssembly.Smd);
    expect(b.keywords).toBe('2012,0805,r,resistor,chip,generic');
    expect(b.pads.length).toBe(2);
    const first = b.pads[0];
    // The pad names of the package are the numbers.
    expect(first.number).toBe('2');
    expect(first.kind).toBe(PackPadKind.Smd);
    expect(first.shape).toBe(PackPadShape.Rect);
    expect(first.x).toBe(0.975);
    expect(first.sizeX).toBe(0.75);
    expect(first.sizeY).toBe(1.25);
    expect(first.inheritMask).toBe(true);
    expect(first.inheritPaste).toBe(true);
    expect(b.pads[1].number).toBe('1');
    expect(lib.footprints[1].pads[0].x).toBe(1.075);
  });

  it('puts the footprint\'s graphics on roles by layer', () => {
    const shapes = lib.footprints[0].shapes;
    const byRole = (role: number) => shapes.filter((s: any) => s.role === role);
    expect(byRole(PackLayerRole.CourtyardTop).length).toBe(4);
    expect(byRole(PackLayerRole.SilkTop).filter((s: any) => s.kind === PackShapeKind.Line).length).toBe(1);
    const fab = byRole(PackLayerRole.FabTop);
    // A filled polygon, a stroke, the open outline closed into four lines, and the {Value} text.
    expect(fab.filter((s: any) => s.kind === PackShapeKind.Polygon).length).toBe(1);
    expect(fab.filter((s: any) => s.kind === PackShapeKind.Line).length).toBe(1 + 4);
    expect(fab.filter((s: any) => s.kind === PackShapeKind.Text).map((t: any) => t.text)).toEqual(['{Value}']);
    expect(byRole(PackLayerRole.SilkTop).filter((s: any) => s.kind === PackShapeKind.Text).map((t: any) => t.text)).toEqual(['{Designator}']);
    const polygon = fab.find((s: any) => s.kind === PackShapeKind.Polygon)!;
    // The repeated first vertex is dropped.
    expect(polygon.points.length).toBe(8);
    expect(polygon.filled).toBe(true);
    const name = byRole(PackLayerRole.SilkTop).find((s: any) => s.kind === PackShapeKind.Text)!;
    expect(name.alignX).toBe(0);
    expect(name.alignY).toBe(-1);
    expect(name.height).toBe(1);
    expect(name.width).toBe(0.2);
  });

  it('makes the component of the first variant, with its parameters and the device\'s footprints and pin-to-pad map', () => {
    expect(lib.components.length).toBe(1);
    const c = lib.components[0];
    expect(c.name).toBe('Resistor');
    expect(c.prefix).toBe('R');
    expect(c.description).toBe('Ordinary fixed resistor');
    expect(c.keywords).toBe('resistor,resistance');
    expect(c.parameters.map((p: any) => [p.name, p.value])).toEqual([
      ['Value', '{RESISTANCE}'],
      ['RESISTANCE', ''],
    ]);
    expect(c.gates.length).toBe(1);
    expect(c.gates[0].name).toBe('');
    expect(c.gates[0].symbol).toBe('LibrePCB Base:Resistor EU');
    expect(c.footprints.map((f: any) => f.footprint)).toEqual([
      'LibrePCB Base:RESC2012 (0805)_Density Level B (median protrusion)',
      'LibrePCB Base:RESC2012 (0805)_Density Level A (max protrusion)',
    ]);
    const map = c.footprints[0].pinPads.map((m: any) => [m.gate, m.pin, [...m.pads]]);
    expect(map).toEqual([
      ['', '2', ['2']],
      ['', '1', ['1']],
    ]);
  });

  it('maps a footprint only to the pads it has: a package pad a footprint leaves out lands nowhere there', () => {
    // As LibrePCB's TO-220AB: the package declares TAB, and none of its footprints places it.
    const onePad = RES_FOOTPRINT_A
      .replace('75d2f5cb-4920-4f04-a83d-21bd28174f10', '5a1e0a3c-6d0b-4c34-9d5e-0f3f8f6b0a11')
      .replace('Density Level A (max protrusion)', 'One pad')
      .replace(/ \(pad 79ee45af[\s\S]*?\n  \)\n/, '');
    const reader = new LibrepcbReader();
    reader.addSymbol(RES_SYMBOL, BASE);
    reader.addPackage(resPackage(RES_FOOTPRINT_B + onePad), BASE);
    reader.addComponent(RES_COMPONENT, BASE);
    reader.addDevice(RES_DEVICE, BASE);
    const c = reader.finish()[0].library.components[0];

    const both = c.footprints[0].pinPads.map((m: any) => [m.pin, [...m.pads]]);
    expect(both).toEqual([['2', ['2']], ['1', ['1']]]);
    // Each choice keeps the device it comes from (D14).
    expect(c.footprints.map((f: any) => f.device)).toEqual(['Resistor 2012 (0805)', 'Resistor 2012 (0805)']);
    expect(c.footprints[1].footprint).toBe('LibrePCB Base:RESC2012 (0805)_One pad');
    expect(c.footprints[1].pinPads.map((m: any) => [m.pin, [...m.pads]])).toEqual([['1', ['1']]]);
  });
});

function symbolWith(uuid: string, name: string, pins: string, shapes = ''): string {
  return `(librepcb_symbol ${uuid}\n (name "${name}")\n (description "")\n (keywords "")\n${pins}\n${shapes}\n)`;
}

function pin(uuid: string, name: string, x: number, y: number, rotation: number, length: number): string {
  return ` (pin ${uuid} (name "${name}")\n  (position ${x} ${y}) (rotation ${rotation}) (length ${length})\n  (name_position 3.81 0.0) (name_rotation 0.0) (name_height 2.5)\n  (name_align left center)\n )`;
}

describe('LibrepcbReader: symbols', () => {
  it('converts pins at every angle and numbers duplicate names', () => {
    const reader = new LibrepcbReader();
    const text = symbolWith(
      '00000000-0000-4000-8000-000000000001',
      'Quad',
      [
        pin('a0000000-0000-4000-8000-000000000001', 'S', 2.54, -5.08, 90, 2.54),
        pin('a0000000-0000-4000-8000-000000000002', 'D', 2.54, 5.08, -90, 2.54),
        pin('a0000000-0000-4000-8000-000000000003', 'GND', -2.54, -2.54, 0, 2.54),
        pin('a0000000-0000-4000-8000-000000000004', 'GND', -2.54, 2.54, 45, 2),
        pin('a0000000-0000-4000-8000-000000000005', '', 0, 0, 180, 1),
      ].join('\n'),
    );
    expect(reader.addSymbol(text, 'L')).toBe('');
    const pins = reader.finish()[0].library.symbols[0].pins;
    expect(pins[0].x).toBeCloseTo(2.54, 9);
    expect(pins[0].y).toBeCloseTo(-2.54, 9);
    expect(pins[0].rotation).toBeCloseTo(-Math.PI / 2, 9);
    expect(pins[1].y).toBeCloseTo(2.54, 9);
    expect(pins[1].rotation).toBeCloseTo(Math.PI / 2, 9);
    expect(pins.map((p: any) => p.number)).toEqual(['S', 'D', 'GND#1', 'GND#2', '?5']);
    expect(pins.map((p: any) => p.name)).toEqual(['S', 'D', 'GND', 'GND', '']);
    expect(pins[3].x).toBeCloseTo(-2.54 + 2 * Math.SQRT1_2, 9);
    expect(pins[3].y).toBeCloseTo(2.54 + 2 * Math.SQRT1_2, 9);
    expect(pins[3].rotation).toBeCloseTo(-3 * Math.PI / 4, 9);
  });

  it('keeps an arc as an Arc shape when open and flattens it when filled', () => {
    const reader = new LibrepcbReader();
    const shapes = ` (polygon 11111111-0000-4000-8000-000000000001 (layer sym_outlines)
  (width 0.2) (fill false) (grab_area false)
  (vertex (position 1.0 0.0) (angle 180.0))
  (vertex (position -1.0 0.0) (angle 0.0))
 )
 (polygon 11111111-0000-4000-8000-000000000002 (layer sym_outlines)
  (width 0.2) (fill true) (grab_area false)
  (vertex (position 1.0 0.0) (angle -180.0))
  (vertex (position -1.0 0.0) (angle 0.0))
  (vertex (position 1.0 0.0) (angle 0.0))
 )
 (circle 11111111-0000-4000-8000-000000000003 (layer sym_outlines)
  (width 0.0) (fill true) (grab_area true) (diameter 0.72) (position 2.54 -2.54)
 )
 (text 11111111-0000-4000-8000-000000000004 (layer sym_values) (height 2.54)
  (align right top) (position 0.0 0.0) (rotation 90.0) (lock false)
  (value "{{MPN or DEVICE}} {{OTHER}}")
 )`;
    expect(reader.addSymbol(symbolWith('00000000-0000-4000-8000-000000000002', 'Round', '', shapes), 'L')).toBe('');
    const out = reader.finish()[0].library.symbols[0].shapes;
    const arc = out.find((s: any) => s.kind === PackShapeKind.Arc)!;
    expect(arc.points[0]).toBeCloseTo(0, 9);
    expect(arc.points[1]).toBeCloseTo(0, 9);
    expect(arc.radius).toBeCloseTo(1, 9);
    // Counter-clockwise from (1, 0) to (-1, 0): the upper half.
    expect(arc.startAngle).toBeCloseTo(0, 9);
    expect(arc.endAngle).toBeCloseTo(Math.PI, 9);
    const polygon = out.find((s: any) => s.kind === PackShapeKind.Polygon)!;
    // Clockwise: the lower half, in steps of at most 10 degrees.
    expect(polygon.points.length).toBeGreaterThan(2 * 18);
    const lowest = Math.min(...polygon.points.filter((_: number, i: number) => i % 2 === 1));
    expect(lowest).toBeCloseTo(-1, 2);
    const circle = out.find((s: any) => s.kind === PackShapeKind.Circle)!;
    expect(circle.radius).toBeCloseTo(0.36, 9);
    expect(circle.filled).toBe(true);
    const text = out.find((s: any) => s.kind === PackShapeKind.Text)!;
    expect(text.text).toBe('{MPN or DEVICE} {OTHER}');
    expect(text.rotation).toBeCloseTo(Math.PI / 2, 9);
    expect(text.alignX).toBe(1);
    expect(text.alignY).toBe(1);
  });
});

function component(uuid: string, name: string, signals: string, gates: string): string {
  return `(librepcb_component ${uuid}
 (name "${name}")
 (description "")
 (keywords "")
 (default_value "{{MPN or DEVICE}}")
 (prefix "Q")
${signals}
 (variant 0f000000-0000-4000-8000-000000000001 (norm "")
  (name "default")
  (description "")
${gates}
 )
)`;
}

function signal(uuid: string, name: string): string {
  return ` (signal ${uuid} (name "${name}") (role passive)\n  (required true) (negated false) (clock false) (forced_net "")\n )`;
}

function pad(uuid: string, extra: string): string {
  return `  (pad ${uuid} (side top) (shape roundrect)\n   (position 0.0 0.0) (rotation 0.0) (size 1.0 1.0) (radius 0.0)\n   (stop_mask auto) (solder_paste auto) (clearance 0.0) (function standard)\n   (package_pad ${uuid})${extra}\n  )`;
}

describe('LibrepcbReader: a part with two gates', () => {
  const S = '00000000-0000-4000-8000-0000000000a1';
  const P = '00000000-0000-4000-8000-0000000000b1';
  const C = '00000000-0000-4000-8000-0000000000c1';
  const D = '00000000-0000-4000-8000-0000000000d1';
  const pinS = 'a0000000-0000-4000-8000-000000000001';
  const pinG = 'a0000000-0000-4000-8000-000000000002';
  const sig = (n: number) => `5160000${n}-0000-4000-8000-000000000000`;
  const padId = (n: number) => `9ad0000${n}-0000-4000-8000-000000000000`;

  const reader = new LibrepcbReader();
  const reasons = [
    reader.addSymbol(symbolWith(S, 'FET', [pin(pinS, 'S', 0, -2.54, 90, 2.54), pin(pinG, 'G', -2.54, 0, 0, 2.54)].join('\n')), 'L'),
    reader.addPackage(
      `(librepcb_package ${P}
 (name "SOT-363")
 (description "")
 (keywords "")
 (assembly_type smt)
${[1, 2, 3, 4, 5].map((n) => ` (pad ${padId(n)} (name "${n}"))`).join('\n')}
 (footprint f0000000-0000-4000-8000-000000000001
  (name "default")
  (description "")
${[1, 2, 3, 4, 5].map((n) => pad(padId(n), '')).join('\n')}
 )
)`,
      'L',
    ),
    reader.addComponent(
      component(
        C,
        'Dual FET',
        [signal(sig(1), 'S1'), signal(sig(2), 'G1'), signal(sig(3), 'S2'), signal(sig(4), 'G2')].join('\n'),
        [
          `  (gate 6a000000-0000-4000-8000-000000000001 (symbol ${S}) (position 0.0 0.0) (rotation 0.0) (required true) (suffix "A")\n   (pin ${pinS} (signal ${sig(1)}) (text none))\n   (pin ${pinG} (signal ${sig(2)}) (text none))\n  )`,
          `  (gate 6a000000-0000-4000-8000-000000000002 (symbol ${S}) (position 0.0 -12.7) (rotation 0.0) (required true) (suffix "B")\n   (pin ${pinS} (signal ${sig(3)}) (text none))\n   (pin ${pinG} (signal ${sig(4)}) (text none))\n  )`,
        ].join('\n'),
      ),
      'L',
    ),
    reader.addDevice(
      `(librepcb_device ${D}
 (name "BC-Dual")
 (description "")
 (keywords "")
 (component ${C})
 (package ${P})
 (pad ${padId(1)} (optional false) (signal ${sig(1)}))
 (pad ${padId(2)} (optional false) (signal ${sig(2)}))
 (pad ${padId(3)} (optional false) (signal ${sig(3)}))
 (pad ${padId(4)} (optional false) (signal ${sig(4)}))
 (pad ${padId(5)} (optional true) (signal none))
)`,
      'L',
    ),
  ];
  const result = reader.finish();
  const lib = result[0].library;

  it('names the gates by their suffix and maps every gate\'s pins through its signals to pads', () => {
    expect(reasons).toEqual(['', '', '', '']);
    expect(result[0].skipped.length).toBe(0);
    const c = lib.components[0];
    expect(c.gates.map((g: any) => [g.name, g.symbol])).toEqual([
      ['A', 'L:FET'],
      ['B', 'L:FET'],
    ]);
    expect(c.parameters[0].value).toBe('{MPN or DEVICE}');
    expect(c.footprints.length).toBe(1);
    expect(c.footprints[0].footprint).toBe('L:SOT-363');
    expect(c.footprints[0].pinPads.map((m: any) => [m.gate, m.pin, [...m.pads]])).toEqual([
      ['A', 'S', ['1']],
      ['A', 'G', ['2']],
      ['B', 'S', ['3']],
      ['B', 'G', ['4']],
    ]);
  });

  it('leaves a device pad without a signal in no pin\'s pads, though the footprint keeps the pad', () => {
    const all = lib.components[0].footprints[0].pinPads.flatMap((m: any) => [...m.pads]);
    expect(all).not.toContain('5');
    expect(lib.footprints[0].pads.map((p: any) => p.number)).toEqual(['1', '2', '3', '4', '5']);
    // The single footprint of the package takes the package's own name.
    expect(lib.footprints[0].name).toBe('SOT-363');
  });
});

describe('LibrepcbReader: through-hole packages', () => {
  const P = '00000000-0000-4000-8000-0000000000b2';
  const padOf = (uuid: string, name: string) => ` (pad ${uuid} (name "${name}"))`;
  const slot = (uuid: string, d: number, v: string[]) =>
    `   (hole ${uuid} (diameter ${d})\n${v.map((p) => `    (vertex (position ${p}) (angle 0.0))`).join('\n')}\n   )`;
  const thtPad = (uuid: string, shape: string, position: string, size: string, radius: number, holes: string, extra = '') =>
    `  (pad ${uuid} (side top) (shape ${shape})\n   (position ${position}) (rotation 0.0) (size ${size}) (radius ${radius})\n   (stop_mask 0.05) (solder_paste off) (clearance 0.0) (function standard)\n   (package_pad ${uuid})${extra}\n${holes}\n  )`;
  const a = '1a000000-0000-4000-8000-000000000001';
  const b = '1a000000-0000-4000-8000-000000000002';
  const c = '1a000000-0000-4000-8000-000000000003';
  const d = '1a000000-0000-4000-8000-000000000004';

  const text = `(librepcb_package ${P}
 (name "Header")
 (description "A header")
 (keywords "")
 (assembly_type tht)
${padOf(a, '1')}
${padOf(b, '2')}
${padOf(c, '3')}
${padOf(d, '4')}
 (footprint f0000000-0000-4000-8000-000000000011
  (name "ok")
  (description "")
${thtPad(a, 'roundrect', '0.0 0.0', '1.7 1.7', 1.0, slot('b0000000-0000-4000-8000-000000000001', 1.0, ['0.0 0.0']))}
${thtPad(b, 'roundrect', '2.54 0.0', '1.7 2.4', 1.0, slot('b0000000-0000-4000-8000-000000000002', 1.0, ['0.0 0.0']))}
${thtPad(c, 'roundrect', '5.08 0.0', '1.8 3.0', 0.25, slot('b0000000-0000-4000-8000-000000000003', 1.0, ['0.0 -0.5', '0.0 0.5']))}
${thtPad(d, 'roundrect', '7.62 0.0', '3.0 1.8', 0.0, slot('b0000000-0000-4000-8000-000000000004', 1.0, ['-0.5 0.0', '0.5 0.0']))}
  (hole b0000000-0000-4000-8000-000000000005 (diameter 3.2)
   (stop_mask auto)
   (vertex (position -2.0 1.0) (angle 0.0))
  )
 )
 (footprint f0000000-0000-4000-8000-000000000012
  (name "bad slot")
  (description "")
${thtPad(a, 'roundrect', '0.0 0.0', '2.0 2.0', 0.0, slot('b0000000-0000-4000-8000-000000000006', 1.0, ['-0.5 -0.5', '0.5 0.5']))}
 )
 (footprint f0000000-0000-4000-8000-000000000013
  (name "two holes")
  (description "")
${thtPad(a, 'roundrect', '0.0 0.0', '2.0 2.0', 0.0, slot('b0000000-0000-4000-8000-000000000007', 1.0, ['0.0 0.0']) + '\n' + slot('b0000000-0000-4000-8000-000000000008', 1.0, ['1.0 0.0']))}
 )
)`;

  const reader = new LibrepcbReader();
  const reason = reader.addPackage(text, 'T');
  const result = reader.finish();
  const lib = result[0].library;

  it('reads the pads\' holes: round, slots along either axis, and a hole of its own', () => {
    expect(reason).toBe('');
    expect(lib.footprints.map((f: any) => f.name)).toEqual(['Header_ok']);
    const f = lib.footprints[0];
    expect(f.assembly).toBe(PackAssembly.ThroughHole);
    expect(f.pads.length).toBe(5);
    const [p1, p2, p3, p4, hole] = f.pads;
    expect(p1.kind).toBe(PackPadKind.ThroughHole);
    expect(p1.shape).toBe(PackPadShape.Round);
    expect(p1.drill).toBe(1);
    expect(p1.slotLength).toBe(0);
    expect(p1.bottom).toBe(false);
    // Unequal sides with a full radius are a stadium.
    expect(p2.shape).toBe(PackPadShape.Oblong);
    expect(p2.x).toBe(2.54);
    // The pack's slot lies along the pad's x axis: a slot along y turns the pad a quarter turn and swaps its sides.
    expect(p3.slotLength).toBeCloseTo(2, 9);
    expect(p3.rotation).toBeCloseTo(Math.PI / 2, 9);
    expect(p3.sizeX).toBe(3);
    expect(p3.sizeY).toBe(1.8);
    expect(p3.shape).toBe(PackPadShape.RoundRect);
    expect(p3.cornerRatio).toBeCloseTo(0.125, 9);
    expect(p4.slotLength).toBeCloseTo(2, 9);
    expect(p4.rotation).toBe(0);
    expect(p4.shape).toBe(PackPadShape.Rect);
    // An offset mask, and no paste on a through-hole pad.
    expect(p4.inheritMask).toBe(false);
    expect(p4.maskExpansion).toBe(0.05);
    expect(p4.inheritPaste).toBe(true);
    expect(p4.pinInPaste).toBe(false);
    expect(hole.kind).toBe(PackPadKind.Hole);
    expect(hole.number).toBe('');
    expect(hole.drill).toBe(3.2);
    expect(hole.x).toBe(-2);
    expect(hole.y).toBe(1);
    expect(hole.inheritMask).toBe(true);
  });

  it('lists the footprints it cannot convert, with why, and keeps the rest of the package', () => {
    expect(result[0].skipped.map((s: any) => [s.library, s.kind, s.name])).toEqual([
      ['T', 'footprint', 'Header_bad slot'],
      ['T', 'footprint', 'Header_two holes'],
    ]);
    expect(result[0].skipped[0].reason).toContain('slot at 45');
    expect(result[0].skipped[1].reason).toContain('more than one hole');
  });
});

describe('LibrepcbReader: pad details', () => {
  const P = '00000000-0000-4000-8000-0000000000b3';
  const text = `(librepcb_package ${P}
 (name "Odd")
 (description "")
 (keywords "")
 (assembly_type mixed)
 (pad 2a000000-0000-4000-8000-000000000001 (name "A1"))
 (footprint f0000000-0000-4000-8000-000000000021
  (name "x")
  (description "")
  (pad 2a000000-0000-4000-8000-000000000001 (side bottom) (shape custom)
   (position 1.0 2.0) (rotation 90.0) (size 1.3 0.8) (radius 0.0)
   (stop_mask 0.0) (solder_paste off) (clearance 0.0) (function edge_connector)
   (package_pad 2a000000-0000-4000-8000-000000000001)
   (vertex (position -1.0 -0.5) (angle 0.0))
   (vertex (position 1.0 -0.5) (angle 0.0))
   (vertex (position 1.0 0.5) (angle 0.0))
   (vertex (position -1.0 0.5) (angle 0.0))
  )
  (pad 2a000000-0000-4000-8000-000000000002 (side top) (shape roundrect)
   (position 0.0 0.0) (rotation 0.0) (size 1.0 1.0) (radius 1.0)
   (stop_mask 0.5) (solder_paste off) (clearance 0.5) (function global_fiducial)
   (package_pad none)
  )
  (polygon 3a000000-0000-4000-8000-000000000001 (layer bot_courtyard)
   (width 0.0) (fill false) (grab_area false)
   (vertex (position 0.0 0.0) (angle 0.0))
   (vertex (position 1.0 0.0) (angle 0.0))
   (vertex (position 1.0 1.0) (angle 0.0))
  )
  (polygon 3a000000-0000-4000-8000-000000000002 (layer top_glue)
   (width 0.0) (fill true) (grab_area false)
   (vertex (position 0.0 0.0) (angle 0.0))
   (vertex (position 1.0 0.0) (angle 0.0))
   (vertex (position 1.0 1.0) (angle 0.0))
  )
  (polygon 3a000000-0000-4000-8000-000000000003 (layer brd_cutouts)
   (width 0.0) (fill false) (grab_area false)
   (vertex (position 0.0 0.0) (angle 0.0))
   (vertex (position 1.0 0.0) (angle 0.0))
   (vertex (position 1.0 1.0) (angle 0.0))
  )
  (circle 3a000000-0000-4000-8000-000000000004 (layer bot_legend)
   (width 0.2) (fill false) (grab_area false) (diameter 4.0) (position 0.0 0.0)
  )
  (zone 4a000000-0000-4000-8000-000000000001
   (no_copper false) (no_planes false) (no_exposure true) (no_devices false)
   (top true) (inner false) (bottom false)
   (vertex (position 0.0 0.0) (angle 0.0))
   (vertex (position 2.0 0.0) (angle 0.0))
   (vertex (position 2.0 2.0) (angle 0.0))
  )
 )
)`;
  const reader = new LibrepcbReader();
  const reason = reader.addPackage(text, 'T');
  const result = reader.finish();
  const f = result[0].library.footprints[0];

  it('reads a bottom edge pad with a custom outline, and masks and paste', () => {
    expect(reason).toBe('');
    expect(result[0].skipped.length).toBe(0);
    const [edge, fiducial] = f.pads;
    expect(edge.kind).toBe(PackPadKind.EdgeConnector);
    expect(edge.bottom).toBe(true);
    expect(edge.shape).toBe(PackPadShape.Custom);
    expect([...edge.outline]).toEqual([-1, -0.5, 1, -0.5, 1, 0.5, -1, 0.5]);
    expect(edge.rotation).toBeCloseTo(Math.PI / 2, 9);
    expect(edge.number).toBe('A1');
    expect(edge.inheritMask).toBe(false);
    expect(edge.maskExpansion).toBe(0);
    // Paste off is an opening shrunk to nothing: half the smaller side.
    expect(edge.inheritPaste).toBe(false);
    expect(edge.pasteExpansion).toBeCloseTo(-0.4, 9);
    expect(fiducial.shape).toBe(PackPadShape.Round);
    expect(fiducial.number).toBe('');
    expect(fiducial.maskExpansion).toBe(0.5);
  });

  it('puts the layers on their roles and closes outlines but not lines', () => {
    const count = (role: number, kind: number) => f.shapes.filter((s: any) => s.role === role && s.kind === kind).length;
    // An open courtyard of three vertices is a triangle.
    expect(count(PackLayerRole.CourtyardBottom, PackShapeKind.Line)).toBe(3);
    expect(count(PackLayerRole.Outline, PackShapeKind.Line)).toBe(3);
    expect(count(PackLayerRole.KeepOut, PackShapeKind.Line)).toBe(3);
    expect(count(PackLayerRole.SilkBottom, PackShapeKind.Circle)).toBe(1);
    // The glue layer has no role: it is not drawn.
    expect(f.shapes.filter((s: any) => s.kind === PackShapeKind.Polygon).length).toBe(0);
    expect(f.assembly).toBe(PackAssembly.Mixed);
  });
});

describe('LibrepcbReader: names', () => {
  it('names two elements of one name by the order of their UUIDs, whatever the order they were fed in', () => {
    const feed = (order: string[]) => {
      const reader = new LibrepcbReader();
      for (const id of order) {
        expect(reader.addSymbol(symbolWith(id, 'Same', ''), 'L')).toBe('');
      }
      return reader.finish()[0].library.symbols.map((s: any) => s.name);
    };
    const low = '00000000-0000-4000-8000-000000000001';
    const mid = '00000000-0000-4000-8000-000000000002';
    const high = '00000000-0000-4000-8000-000000000003';
    expect(feed([high, low, mid])).toEqual(['Same', 'Same (2)', 'Same (3)']);
    expect(feed([low, mid, high])).toEqual(['Same', 'Same (2)', 'Same (3)']);
  });

  it('refers to the renamed element by its new name', () => {
    const reader = new LibrepcbReader();
    const lowS = '00000000-0000-4000-8000-000000000001';
    const highS = '00000000-0000-4000-8000-000000000002';
    const p = (u: string, n: string) => pin(u, n, 0, 0, 0, 1);
    reader.addSymbol(symbolWith(highS, 'Same', p('a0000000-0000-4000-8000-000000000001', 'X')), 'L');
    reader.addSymbol(symbolWith(lowS, 'Same', p('a0000000-0000-4000-8000-000000000001', 'X')), 'L');
    reader.addComponent(
      component(
        '00000000-0000-4000-8000-0000000000c9',
        'C',
        '',
        `  (gate 6a000000-0000-4000-8000-000000000001 (symbol ${highS}) (position 0.0 0.0) (rotation 0.0) (required true) (suffix "")\n   (pin a0000000-0000-4000-8000-000000000001 (signal none) (text none))\n  )`,
      ),
      'L',
    );
    const lib = reader.finish()[0].library;
    expect(lib.components[0].gates[0].symbol).toBe('L:Same (2)');
    // A component without devices has no footprints.
    expect(lib.components[0].footprints.length).toBe(0);
  });
});

describe('LibrepcbReader: what does not convert', () => {
  const S = '00000000-0000-4000-8000-0000000000a9';
  const missing = '99999999-0000-4000-8000-000000000001';
  const gate = (symbol: string) =>
    `  (gate 6a000000-0000-4000-8000-000000000001 (symbol ${symbol}) (position 0.0 0.0) (rotation 0.0) (required true) (suffix "")\n  )`;

  it('lists a component whose symbol was never added, naming the UUID', () => {
    const reader = new LibrepcbReader();
    expect(reader.addComponent(component('00000000-0000-4000-8000-0000000000c2', 'Lost', '', gate(missing)), 'L')).toBe('');
    const result = reader.finish();
    expect(result[0].library.components.length).toBe(0);
    expect(result[0].skipped.length).toBe(1);
    expect(result[0].skipped[0].kind).toBe('component');
    expect(result[0].skipped[0].name).toBe('Lost');
    expect(result[0].skipped[0].reason).toContain(missing);
  });

  it('lists a device whose component or package is missing, and a pad that is not in the package', () => {
    const reader = new LibrepcbReader();
    const P = '00000000-0000-4000-8000-0000000000b9';
    const C = '00000000-0000-4000-8000-0000000000c9';
    reader.addSymbol(symbolWith(S, 'S', pin('a0000000-0000-4000-8000-000000000001', 'X', 0, 0, 0, 1)), 'L');
    reader.addComponent(component(C, 'C', '', gate(S)), 'L');
    reader.addPackage(
      `(librepcb_package ${P}\n (name "P")\n (description "")\n (keywords "")\n (assembly_type smt)\n (pad 9ad00001-0000-4000-8000-000000000000 (name "1"))\n (footprint f0000000-0000-4000-8000-000000000031\n  (name "f")\n  (description "")\n${pad('9ad00001-0000-4000-8000-000000000000', '')}\n )\n)`,
      'L',
    );
    const dev = (n: string, comp: string, pkg: string, pads: string) =>
      `(librepcb_device ${n}\n (name "Dev ${n.slice(-1)}")\n (description "")\n (keywords "")\n (component ${comp})\n (package ${pkg})\n${pads}\n)`;
    reader.addDevice(dev('d0000000-0000-4000-8000-000000000001', missing, P, ''), 'L');
    reader.addDevice(dev('d0000000-0000-4000-8000-000000000002', C, missing, ''), 'L');
    reader.addDevice(dev('d0000000-0000-4000-8000-000000000003', C, P, ' (pad 9ad0ffff-0000-4000-8000-000000000000 (optional false) (signal none))'), 'L');
    reader.addDevice(dev('d0000000-0000-4000-8000-000000000004', C, P, ' (pad 9ad00001-0000-4000-8000-000000000000 (optional false) (signal none))'), 'L');
    const result = reader.finish();
    const reasons = result[0].skipped.map((s: any) => s.reason);
    expect(reasons.length).toBe(3);
    expect(reasons[0]).toContain(missing);
    expect(reasons[1]).toContain(missing);
    expect(reasons[2]).toContain('9ad0ffff');
    // The fourth device is fine and gives the component its footprint.
    expect(result[0].library.components[0].footprints.map((f: any) => f.footprint)).toEqual(['L:P']);
    expect(result[0].library.components[0].footprints[0].pinPads.length).toBe(0);
  });

  it('keeps two devices of one package as two choices, each under its own name (D14)', () => {
    const reader = new LibrepcbReader();
    const P = '00000000-0000-4000-8000-0000000000b8';
    const C = '00000000-0000-4000-8000-0000000000c8';
    reader.addSymbol(symbolWith(S, 'S', pin('a0000000-0000-4000-8000-000000000001', 'X', 0, 0, 0, 1)), 'L');
    reader.addComponent(component(C, 'C', '', gate(S)), 'L');
    reader.addPackage(
      `(librepcb_package ${P}\n (name "P")\n (description "")\n (keywords "")\n (assembly_type smt)\n (pad 9ad00001-0000-4000-8000-000000000000 (name "1"))\n (footprint f0000000-0000-4000-8000-000000000031\n  (name "f")\n  (description "")\n${pad('9ad00001-0000-4000-8000-000000000000', '')}\n )\n)`,
      'L',
    );
    const dev = (n: string, name: string) =>
      `(librepcb_device ${n}\n (name "${name}")\n (description "")\n (keywords "")\n (component ${C})\n (package ${P})\n (pad 9ad00001-0000-4000-8000-000000000000 (optional false) (signal none))\n)`;
    reader.addDevice(dev('d0000000-0000-4000-8000-000000000011', 'LED red'), 'L');
    reader.addDevice(dev('d0000000-0000-4000-8000-000000000012', 'LED green'), 'L');
    const choices = reader.finish()[0].library.components[0].footprints;
    expect(choices.map((f: any) => [f.footprint, f.device])).toEqual([
      ['L:P', 'LED red'],
      ['L:P', 'LED green'],
    ]);
  });

  it('answers malformed input with a reason, lists it and never throws', () => {
    const reader = new LibrepcbReader();
    expect(reader.addSymbol('(((', 'L')).toContain('not readable');
    expect(reader.addSymbol('', 'L')).toContain('not readable');
    expect(reader.addSymbol('(librepcb_package 00000000-0000-4000-8000-000000000001 (name "x"))', 'L')).toContain('not a librepcb_symbol');
    expect(reader.addPackage('(librepcb_package)', 'L')).toBe('has no UUID');
    expect(reader.addComponent('(librepcb_component 00000000-0000-4000-8000-000000000001)', 'L')).toBe('has no name');
    expect(reader.addDevice('(librepcb_device 00000000-0000-4000-8000-000000000001 (name "d")) trailing', 'L')).toContain('not readable');
    // A symbol with nothing in it, and a component with no variant, still convert.
    expect(reader.addSymbol('(librepcb_symbol 00000000-0000-4000-8000-000000000009 (name "Empty"))', 'L')).toBe('');
    expect(reader.addSymbol('(librepcb_symbol 00000000-0000-4000-8000-000000000009 (name "Empty"))', 'L')).toContain('twice');
    expect(reader.addComponent('(librepcb_component 00000000-0000-4000-8000-0000000000c8 (name "Bare"))', 'L')).toBe('');
    const result = reader.finish();
    expect(result.length).toBe(1);
    expect(result[0].skipped.length).toBe(7);
    expect(result[0].skipped.every((s: any) => s.library === 'L' && s.reason !== '')).toBe(true);
    expect(result[0].library.symbols.map((s: any) => s.name)).toEqual(['Empty']);
    expect(result[0].library.components[0].prefix).toBe('U');
    expect(result[0].library.components[0].gates.length).toBe(0);
  });

  it('finishes with nothing fed', () => {
    expect(new LibrepcbReader().finish().length).toBe(0);
  });
});

describe('LibrepcbReader: several libraries', () => {
  const A = 'LibrePCB Base';
  const B = 'Diodes Incorporated';
  const deviceB = `(librepcb_device 0d000000-0000-4000-8000-000000000001
 (name "Resistor 0805 Special")
 (description "A special resistor")
 (keywords "special")
 (component ef80cd5e-2689-47ee-8888-31d04fc99174)
 (package 2d00d07c-bfc1-4a96-a1cb-195c5ff93db9)
 (pad 79ee45af-e972-4d1d-8866-88585eb544f9 (optional false) (signal 3452d36e-1ce8-4b7c-8e5b-90c2e4929ed8))
 (pad af8c5acf-1aca-4567-90cf-1de3ecb6f642 (optional false) (signal ad623f98-9e73-49c3-9404-f7cfa99d17cd))
)`;

  function run(deviceFirst: boolean) {
    const reader = new LibrepcbReader();
    const reasons: string[] = [];
    if (deviceFirst) {
      reasons.push(reader.addDevice(deviceB, B));
    }
    reasons.push(...feedResistor(reader, A));
    if (!deviceFirst) {
      reasons.push(reader.addDevice(deviceB, B));
    }
    return { reasons, result: reader.finish() };
  }

  it('resolves a device of one library against the component and package of another', () => {
    const { reasons, result } = run(false);
    expect(reasons).toEqual(['', '', '', '', '']);
    expect(result.length).toBe(2);
    expect(result[0].library.name).toBe(A);
    expect(result[1].library.name).toBe(B);
    expect(result[1].library.source).toBe('librepcb');
    expect(result[1].library.licence).toBe('CC0-1.0');
    // The device has no elements of its own besides itself: the component of its own library.
    expect(result[1].library.symbols.length).toBe(0);
    expect(result[1].library.footprints.length).toBe(0);
    expect(result[1].skipped.length).toBe(0);
    expect(result[1].library.components.length).toBe(1);
    const c = result[1].library.components[0];
    expect(c.name).toBe('Resistor 0805 Special');
    expect(c.description).toBe('A special resistor');
    expect(c.keywords).toBe('special');
    expect(c.prefix).toBe('R');
    expect(c.parameters[0].value).toBe('{RESISTANCE}');
    expect(c.gates[0].symbol).toBe('LibrePCB Base:Resistor EU');
    expect(c.footprints[0].footprint).toBe('LibrePCB Base:RESC2012 (0805)_Density Level B (median protrusion)');
    // This device wires the signals the other way round: pin 1 (signal 1) is on pad 2.
    expect(c.footprints[0].pinPads.map((m: any) => [m.pin, [...m.pads]])).toEqual([
      ['2', ['1']],
      ['1', ['2']],
    ]);
    // The device of library B does not touch the Base library's own component: it keeps its own device's two footprints.
    expect(result[0].library.components[0].footprints.length).toBe(2);
  });

  it('gives the same result whatever the order of feeding, and orders the libraries by first feed', () => {
    const { reasons, result } = run(true);
    expect(reasons.every((r) => r === '')).toBe(true);
    expect(result.map((r: any) => r.library.name)).toEqual([B, A]);
    expect(result[0].library.components[0].footprints[0].footprint).toBe('LibrePCB Base:RESC2012 (0805)_Density Level B (median protrusion)');
    expect(result[1].library.components[0].footprints.length).toBe(2);
  });

  it('lists a device whose library was never fed', () => {
    const reader = new LibrepcbReader();
    reader.addDevice(deviceB, B);
    const result = reader.finish();
    expect(result[0].library.components.length).toBe(0);
    expect(result[0].skipped[0].reason).toContain('ef80cd5e-2689-47ee-8888-31d04fc99174');
  });
});

// A footprint's 3D model (#876): written by hand in LibrePCB's format, with made-up UUIDs.
const MODEL_PACKAGE = `(librepcb_package 11111111-1111-4111-8111-111111111111
 (name "TESTPKG")
 (description "")
 (keywords "")
 (assembly_type smt)
 (3d_model 22222222-2222-4222-8222-222222222222 (name "TESTPKG"))
 (footprint 33333333-3333-4333-8333-333333333333
  (name "reflow")
  (description "")
  (3d_position 0.5 -1.25 0.1) (3d_rotation 0.0 0.0 90.0)
  (3d_model 22222222-2222-4222-8222-222222222222)
 )
 (footprint 44444444-4444-4444-8444-444444444444
  (name "bare")
  (description "")
  (3d_position 0.0 0.0 0.0) (3d_rotation 0.0 0.0 0.0)
 )
)`;

describe('LibrepcbReader: the 3D model of a footprint', () => {
  const reader = new LibrepcbReader();
  const reason = reader.addPackage(MODEL_PACKAGE, BASE);
  const footprints = reader.finish()[0].library.footprints;

  it('keeps the model by its path in the library and the footprint\'s offset and rotation, and leaves its id to the pack build', () => {
    expect(reason).toBe('');
    const model = footprints[0].model!;
    expect(model.source).toBe('librepcb');
    expect(model.path).toBe('pkg/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.step');
    expect(model.sha256).toBe('');
    expect([model.offsetX, model.offsetY, model.offsetZ]).toEqual([0.5, -1.25, 0.1]);
    expect([model.rotateX, model.rotateY, model.rotateZ]).toEqual([0, 0, 90]);
    expect(model.scale).toBe(1);
  });

  it('gives a footprint that names no model none', () => {
    expect(footprints.length).toBe(2);
    expect(footprints[1].model).toBeNull();
  });
});

// #895 (D27, spike S7): a hand-written symbol shaped like LibrePCB Base's LED ((align left bottom) name and (align left top) value at
// 1.7 mm right of the origin, pins whose name sits inside the body), and the gate's (text none) / (text pin_name).
describe('LibrepcbReader: where a symbol\'s texts and pin names sit (#895)', () => {
  const S = '00000000-0000-4000-8000-0000000000e1';
  const C1 = '00000000-0000-4000-8000-0000000000e2';
  const C2 = '00000000-0000-4000-8000-0000000000e3';
  const pinC = 'a0000000-0000-4000-8000-0000000000e1';
  const pinA = 'a0000000-0000-4000-8000-0000000000e2';
  const sig = (n: number) => `5160000${n}-0000-4000-8000-0000000000e0`;
  const texts = `(text 3a49ee6c-f561-4fec-bb7b-9f879fc8eb01 (layer sym_names) (value "{{NAME}}")
  (align left bottom) (height 2.54) (position 1.7 0.0) (rotation 0.0)
 )
 (text 4df62c67-2d01-4825-9d2b-8e53858eb02 (layer sym_values) (value "{{VALUE}}")
  (align left top) (height 2.54) (position 1.7 0.0) (rotation 0.0)
 )`;
  const gate = (symbol: string, display: string) =>
    `  (gate 6a000000-0000-4000-8000-0000000000e1 (symbol ${symbol}) (position 0.0 0.0) (rotation 0.0) (required true) (suffix "")\n   (pin ${pinC} (signal ${sig(1)}) (text ${display}))\n   (pin ${pinA} (signal ${sig(2)}) (text ${display}))\n  )`;
  const symbol = () => symbolWith(S, 'LED', [pin(pinC, 'C', 0, -2.54, 90, 1.27), pin(pinA, 'A', 0, 2.54, -90, 1.27)].join('\n'), texts);
  const signals = [signal(sig(1), 'C'), signal(sig(2), 'A')].join('\n');
  const reader = new LibrepcbReader();
  reader.addSymbol(symbol(), 'L');
  reader.addComponent(component(C1, 'LED', signals, gate(S, 'none')), 'L');
  const lib = reader.finish()[0].library;

  it('keeps each text where LibrePCB puts it: the name above, the value below, clear of each other, both right of the origin', () => {
    const [name, value] = lib.symbols[0].shapes.filter((s: any) => s.kind === PackShapeKind.Text);
    expect(name.text).toBe('{Designator}');
    expect([name.alignX, name.alignY]).toEqual([-1, -1]);
    expect(value.text).toBe('{Value}');
    expect([value.alignX, value.alignY]).toEqual([-1, 1]);
    // A symbol's height is its font's size: capitals of 0.7 of it, 0.4 of it clear of the shared anchor.
    for (const [text, y] of [[name, 1.016], [value, -1.016]] as const) {
      expect(text.height).toBeCloseTo(1.778, 9);
      expect(text.points[0]).toBeCloseTo(1.7, 9);
      expect(text.points[1]).toBeCloseTo(y, 9);
    }
  });

  it('clears a turned text from its anchor along its own up', () => {
    const turned = new LibrepcbReader();
    turned.addSymbol(symbolWith(S, 'Turned', '', texts.replaceAll('(rotation 0.0)', '(rotation 90.0)')), 'L');
    const [name, value] = turned.finish()[0].library.symbols[0].shapes.filter((s: any) => s.kind === PackShapeKind.Text);
    expect(name.points[0]).toBeCloseTo(1.7 - 1.016, 9);
    expect(value.points[0]).toBeCloseTo(1.7 + 1.016, 9);
    expect([name.points[1], value.points[1]]).toEqual([0, 0]);
  });

  it('hides the pin names a gate\'s (text none) hides, as LibrePCB does', () => {
    expect(lib.symbols[0].pins.map((p: any) => p.showName)).toEqual([false, false]);
  });

  it('shows the pin names a gate asks for with (text pin_name)', () => {
    const shown = new LibrepcbReader();
    shown.addSymbol(symbol(), 'L');
    shown.addComponent(component(C2, 'LED', signals, gate(S, 'pin_name')), 'L');
    expect(shown.finish()[0].library.symbols[0].pins.map((p: any) => p.showName)).toEqual([true, true]);
  });
});
