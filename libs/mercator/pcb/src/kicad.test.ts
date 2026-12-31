import { describe, expect, it } from 'vitest';
import { readKicadFootprint, readKicadSymbolFiles, readKicadSymbols } from './generated/kicad';
import { PackAssembly, PackLayerRole, PackPadKind, PackPadShape, PackPinType, PackShapeKind } from './generated/pack';

// KiCad's libraries into the pack format (Mercator.Pcb/pg/kicad.pg; docs/mercator_pcb_PRD.md §5.4 L3, D8, S11). Every fixture here
// is written by hand from KiCad's published file-format documentation: no KiCad library file is in this repository (CC-BY-SA).

const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 6);

const RESISTOR = `(kicad_symbol_lib (version 20241209) (generator "test") (generator_version "10.0")
  (symbol "R" (pin_numbers (hide yes)) (pin_names (offset 0) (hide yes)) (in_bom yes) (on_board yes)
    (property "Reference" "R" (at 2.032 0 90) (effects (font (size 1.27 1.27))))
    (property "Value" "10k" (at 0 0 90) (effects (font (size 1.27 1.27))))
    (property "Footprint" "Resistor_SMD:R_0603_1608Metric" (at -1.778 0 90) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "Datasheet" "~" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "Description" "Resistor" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "ki_keywords" "R res resistor" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "Tolerance" "1%" (at 3 0 0) (effects (font (size 1.27 1.27))))
    (property "Sim.Device" "R" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (symbol "R_0_1"
      (rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none))))
    (symbol "R_1_1"
      (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27))))))
  )
)`;

const OPAMP = `(kicad_symbol_lib (version 20241209) (generator "test")
  (symbol "OPA2" (in_bom yes) (on_board yes)
    (property "Reference" "U" (at 0 8 0) (effects (font (size 1.27 1.27))))
    (property "Value" "OPA2" (at 0 -8 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "Datasheet" "https://example.com/opa2.pdf" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (symbol "OPA2_0_1"
      (polyline (pts (xy -5.08 5.08) (xy 5.08 0) (xy -5.08 -5.08) (xy -5.08 5.08)) (stroke (width 0.254) (type default)) (fill (type background))))
    (symbol "OPA2_1_1"
      (pin input line (at -7.62 2.54 0) (length 2.54) (name "+" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin input line (at -7.62 -2.54 0) (length 2.54) (name "-" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin output line (at 7.62 0 180) (length 2.54) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27))))))
    (symbol "OPA2_1_2"
      (rectangle (start -1 -1) (end 1 1) (stroke (width 0.1) (type default)) (fill (type none))))
    (symbol "OPA2_2_1"
      (pin input line (at -7.62 2.54 0) (length 2.54) (name "+" (effects (font (size 1.27 1.27)))) (number "5" (effects (font (size 1.27 1.27)))))
      (pin input line (at -7.62 -2.54 0) (length 2.54) (name "-" (effects (font (size 1.27 1.27)))) (number "6" (effects (font (size 1.27 1.27)))))
      (pin output line (at 7.62 0 180) (length 2.54) (name "~" (effects (font (size 1.27 1.27)))) (number "7" (effects (font (size 1.27 1.27))))))
    (symbol "OPA2_3_1"
      (pin power_in line (at 0 7.62 270) (length 2.54) (name "V+" (effects (font (size 1.27 1.27)))) (number "8" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 0 -7.62 90) (length 2.54) (name "V-" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27))))))
  )
)`;

const DERIVED = `(kicad_symbol_lib (version 20241209) (generator "test")
  (symbol "R_US" (extends "R")
    (property "Reference" "R" (at 2.032 0 90) (effects (font (size 1.27 1.27))))
    (property "Value" "R_US" (at 0 0 90) (effects (font (size 1.27 1.27))))
    (property "ki_keywords" "R res US" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes))))
  (symbol "R"
    (property "Reference" "R" (at 2.032 0 90) (effects (font (size 1.27 1.27))))
    (property "Value" "R" (at 0 0 90) (effects (font (size 1.27 1.27))))
    (property "Footprint" "Resistor_SMD:R_0603_1608Metric" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (symbol "R_1_1"
      (pin passive line (at 0 3.81 270) (length 1.27) (name "~") (number "1"))
      (pin passive line (at 0 -3.81 90) (length 1.27) (name "~") (number "2"))))
  (symbol "Orphan" (extends "Nowhere")
    (property "Reference" "X" (at 0 0 0) (effects (font (size 1.27 1.27))))
    (property "Value" "Orphan" (at 0 0 0) (effects (font (size 1.27 1.27)))))
)`;

const GND = `(kicad_symbol_lib (version 20241209) (generator "test")
  (symbol "GND" (power) (pin_names (offset 0) (hide yes)) (in_bom no) (on_board yes)
    (property "Reference" "#PWR" (at 0 -6.35 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "Value" "GND" (at 0 -3.81 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "Foo:Bar" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (symbol "GND_0_1"
      (polyline (pts (xy 0 0) (xy 0 -1.27) (xy 1.27 -1.27) (xy 0 -2.54) (xy -1.27 -1.27) (xy 0 -1.27)) (stroke (width 0) (type default)) (fill (type none))))
    (symbol "GND_1_1"
      (pin power_in line (at 0 0 270) (length 0) hide (name "GND" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27))))))
  )
)`;

const SHAPES = `(kicad_symbol_lib (version 20241209) (generator "test")
  (symbol "Misc"
    (property "Reference" "X" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "Value" "Misc" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (symbol "Misc_0_1"
      (circle (center 1 2) (radius 3) (stroke (width 0.1) (type default)) (fill (type outline)))
      (arc (start 1 0) (mid 0 1) (end -1 0) (stroke (width 0.1) (type default)) (fill (type none)))
      (bezier (pts (xy 0 0) (xy 1 1) (xy 2 1) (xy 3 0)) (stroke (width 0.1) (type default)) (fill (type none)))
      (text "hello" (at 4 5 900) (effects (font (size 2 2)) (justify right top))))
    (symbol "Misc_1_1"
      (pin free line (at 0 0 0) (length 1) (name "A") (number "1"))
      (pin open_collector line (at 0 1 0) (length 1) (name "B") (number "2"))
      (pin no_connect line (at 0 2 0) (length 1) (name "C") (number "3"))
      (pin tri_state line (at 0 3 0) (length 1) (name "D") (number "4"))
      (pin bidirectional line (at 0 4 0) (length 1) (name "E") (number "5"))
      (pin power_out line (at 0 5 0) (length 1) (name "F") (number "6"))
      (pin open_emitter line (at 0 6 0) (length 1) (name "G") (number "7"))))
)`;

describe('readKicadSymbols', () => {
  it('gives the Sim fields of a symbol, hidden as they are', () => {
    const text = `(kicad_symbol_lib (version 20241209)
      (symbol "Q"
        (property "Reference" "Q" (at 0 0 0))
        (property "Sim.Device" "NPN" (at 0 0 0) (effects (hide yes)))
        (property "Sim.Pins" "1=C 2=B 3=E" (at 0 0 0) (effects (hide yes)))))`;

    const [simulation] = readKicadSymbols(text, 'Mine').simulations;

    expect(simulation.name).toBe('Q');
    expect(simulation.fields.map(({ name, value }) => [name, value])).toEqual([['Sim.Device', 'NPN'], ['Sim.Pins', '1=C 2=B 3=E']]);
    expect(readKicadSymbols(RESISTOR, 'Device').simulations.length).toBe(0);
  });

  it('reads a resistor: component, symbol, texts, pins and the footprint map', () => {
    const { library, skipped } = readKicadSymbols(RESISTOR, 'Device');
    expect(skipped.length).toBe(0);
    expect(library.source).toBe('kicad');
    expect(library.licence).toBe('CC-BY-SA-4.0');
    expect(library.name).toBe('Device');
    expect(library.symbols.length).toBe(1);
    expect(library.components.length).toBe(1);

    const component = library.components[0];
    expect(component.name).toBe('R');
    expect(component.prefix).toBe('R');
    expect(component.description).toBe('Resistor');
    expect(component.keywords).toBe('R res resistor');
    expect(component.datasheet).toBe('');
    expect(component.gates.length).toBe(1);
    expect(component.gates[0].name).toBe('R');
    expect(component.gates[0].symbol).toBe('Device:R');
    expect(component.parameters.map((p) => `${p.name}=${p.value}`)).toEqual(['Value=10k', 'Tolerance=1%']);
    expect(component.footprints.length).toBe(1);
    expect(component.footprints[0].footprint).toBe('Resistor_SMD:R_0603_1608Metric');
    expect(component.footprints[0].pinPads.map((m) => `${m.gate}:${m.pin}>${m.pads.join(',')}`)).toEqual(['R:1>1', 'R:2>2']);

    const symbol = library.symbols[0];
    expect(symbol.name).toBe('R');
    const rect = symbol.shapes.find((s) => s.kind === PackShapeKind.Rect)!;
    expect(rect.role).toBe(PackLayerRole.Schematic);
    expect(rect.filled).toBe(false);
    near(rect.width, 0.254);
    expect([...rect.points]).toEqual([-1.016, -2.54, 1.016, 2.54]);

    const texts = symbol.shapes.filter((s) => s.kind === PackShapeKind.Text);
    expect(texts.map((t) => t.text)).toEqual(['{Designator}', '{Value}', '{Tolerance}']);
    near(texts[0].points[0], 2.032);
    near(texts[0].rotation, Math.PI / 2);
    expect(texts.some((t) => t.text.includes('Sim'))).toBe(false);

    expect(symbol.pins.length).toBe(2);
    const [p1, p2] = symbol.pins;
    // Pin 1: free end (0, 3.81), rotation 270, length 1.27: it meets the body at y = 2.54 and points up to the free end.
    expect(p1.number).toBe('1');
    expect(p1.name).toBe('');
    near(p1.x, 0);
    near(p1.y, 2.54);
    near(p1.rotation, Math.PI / 2);
    near(p1.length, 1.27);
    expect(p1.pinType).toBe(PackPinType.Passive);
    expect(p1.showName).toBe(false);
    expect(p1.showNumber).toBe(false);
    near(p2.y, -2.54);
    near(p2.rotation, (3 * Math.PI) / 2);
  });

  it('makes one symbol per unit, with the common unit in each, and leaves the alternate body out', () => {
    const { library, skipped } = readKicadSymbols(OPAMP, 'Amplifier');
    expect(skipped.length).toBe(0);
    expect(library.symbols.map((s) => s.name)).toEqual(['OPA2_A', 'OPA2_B', 'OPA2_C']);
    const component = library.components[0];
    expect(component.prefix).toBe('U');
    expect(component.datasheet).toBe('https://example.com/opa2.pdf');
    expect(component.gates.map((g) => `${g.name}=${g.symbol}`)).toEqual(['A=Amplifier:OPA2_A', 'B=Amplifier:OPA2_B', 'C=Amplifier:OPA2_C']);

    const [a, b, c] = library.symbols;
    for (const s of [a, b, c]) {
      const triangle = s.shapes.filter((x) => x.kind === PackShapeKind.Polygon);
      expect(triangle.length).toBe(1);
      expect(triangle[0].filled).toBe(true);
      expect(triangle[0].points.length).toBe(6);
      expect(s.shapes.some((x) => x.kind === PackShapeKind.Rect)).toBe(false);
    }
    expect(a.pins.map((p) => p.number)).toEqual(['3', '2', '1']);
    expect(b.pins.map((p) => p.number)).toEqual(['5', '6', '7']);
    expect(c.pins.map((p) => p.number)).toEqual(['8', '4']);

    const plus = a.pins[0];
    near(plus.x, -5.08);
    near(plus.y, 2.54);
    near(plus.rotation, Math.PI);
    expect(plus.pinType).toBe(PackPinType.Input);
    expect(plus.name).toBe('+');
    expect(plus.showName).toBe(true);
    expect(plus.showNumber).toBe(true);
    const out = a.pins[2];
    near(out.x, 5.08);
    near(out.rotation, 0);
    expect(out.pinType).toBe(PackPinType.Output);
    const vplus = c.pins[0];
    expect(vplus.pinType).toBe(PackPinType.PowerIn);
    near(vplus.y, 5.08);

    const value = a.shapes.find((s) => s.text === '{Value}')!;
    expect(value.alignX).toBe(-1);
    expect(value.alignY).toBe(0);

    const map = component.footprints[0].pinPads.map((m) => `${m.gate}:${m.pin}`);
    expect(map).toEqual(['A:3', 'A:2', 'A:1', 'B:5', 'B:6', 'B:7', 'C:8', 'C:4']);
  });

  it('resolves extends against the parent in the same file, and lists a missing parent', () => {
    const { library, skipped } = readKicadSymbols(DERIVED, 'Device');
    const us = library.components.find((c) => c.name === 'R_US')!;
    expect(us).toBeDefined();
    expect(us.keywords).toBe('R res US');
    expect(us.parameters[0].value).toBe('R_US');
    expect(us.footprints[0].footprint).toBe('Resistor_SMD:R_0603_1608Metric');
    const symbol = library.symbols.find((s) => s.name === 'R_US')!;
    expect(symbol.pins.length).toBe(2);
    near(symbol.pins[0].y, 2.54);

    expect(skipped.length).toBe(1);
    expect(skipped[0].name).toBe('Orphan');
    expect(skipped[0].kind).toBe('symbol');
    expect(skipped[0].reason).toContain('Nowhere');
    expect(library.components.some((c) => c.name === 'Orphan')).toBe(false);
  });

  it('reads a .kicad_symdir library together, so a symbol extends a parent in another file', () => {
    // KiCad's own library keeps one symbol per file since KiCad 10: R_US.kicad_sym extends R in R.kicad_sym.
    const header = '(kicad_symbol_lib (version 20241209) (generator "test")';
    const [derivedText, parentText] = DERIVED.split('  (symbol "R"\n');
    const usFile = `${derivedText})`;
    const rFile = `${header}\n  (symbol "R"\n${parentText.split('  (symbol "Orphan"')[0]})`;

    const alone = readKicadSymbolFiles([usFile], 'Device');
    expect(alone.library.components.length).toBe(0);
    expect(alone.skipped[0].reason).toContain('not in the library');

    const { library, skipped } = readKicadSymbolFiles([usFile, rFile], 'Device');
    expect(skipped).toEqual([]);
    expect(library.components.map((c) => c.name).sort()).toEqual(['R', 'R_US']);
    expect(library.symbols.find((s) => s.name === 'R_US')!.pins.length).toBe(2);
  });

  it('converts a power symbol as a component without footprints, with no text for a hidden property', () => {
    const { library, skipped } = readKicadSymbols(GND, 'power');
    expect(skipped.length).toBe(0);
    const gnd = library.components[0];
    expect(gnd.prefix).toBe('#PWR');
    expect(gnd.footprints.length).toBe(0);
    const symbol = library.symbols[0];
    expect(symbol.shapes.filter((s) => s.kind === PackShapeKind.Text).map((s) => s.text)).toEqual(['{Value}']);
    expect(symbol.shapes.filter((s) => s.kind === PackShapeKind.Line).length).toBe(5);
    const pin = symbol.pins[0];
    expect(pin.pinType).toBe(PackPinType.PowerIn);
    near(pin.x, 0);
    near(pin.y, 0);
    expect(pin.showName).toBe(false);
    expect(pin.showNumber).toBe(false);
  });

  it('reads circles, arcs, beziers, texts and every pin type', () => {
    const { library, skipped } = readKicadSymbols(SHAPES, 'Misc');
    expect(skipped.length).toBe(0);
    const s = library.symbols[0];
    const circle = s.shapes.find((x) => x.kind === PackShapeKind.Circle)!;
    expect([...circle.points]).toEqual([1, 2]);
    expect(circle.radius).toBe(3);
    expect(circle.filled).toBe(true);
    // A symbol keeps its y: start (1, 0), mid (0, 1), end (-1, 0) runs counter-clockwise from 0 to pi about the origin.
    const arc = s.shapes.find((x) => x.kind === PackShapeKind.Arc)!;
    near(arc.points[0], 0);
    near(arc.points[1], 0);
    near(arc.radius, 1);
    near(arc.startAngle, 0);
    near(arc.endAngle, Math.PI);
    expect(s.shapes.filter((x) => x.kind === PackShapeKind.Line).length).toBe(12);
    const text = s.shapes.find((x) => x.kind === PackShapeKind.Text)!;
    expect(text.text).toBe('hello');
    near(text.rotation, Math.PI / 2);
    near(text.height, 2);
    expect(text.alignX).toBe(1);
    expect(text.alignY).toBe(1);
    expect(s.pins.map((p) => p.pinType)).toEqual([
      PackPinType.Unspecified,
      PackPinType.OpenCollector,
      PackPinType.NotConnected,
      PackPinType.TriState,
      PackPinType.Bidirectional,
      PackPinType.PowerOut,
      PackPinType.OpenEmitter,
    ]);
  });

  it('never throws on malformed input, and says why', () => {
    for (const bad of ['', '(kicad_symbol_lib (symbol "R"', 'just text', '(footprint "x")', ')(']) {
      const { library, skipped } = readKicadSymbols(bad, 'Broken');
      expect(skipped.length).toBe(1);
      expect(skipped[0].reason.length).toBeGreaterThan(0);
      expect(skipped[0].library).toBe('Broken');
      expect(library.licence).toBe('CC-BY-SA-4.0');
      expect(library.symbols.length).toBe(0);
    }
    const unnamed = readKicadSymbols('(kicad_symbol_lib (symbol))', 'Broken');
    expect(unnamed.skipped.length).toBe(1);
    // A symbol with nothing in it still converts.
    const empty = readKicadSymbols('(kicad_symbol_lib (symbol "E"))', 'Broken');
    expect(empty.skipped.length).toBe(0);
    expect(empty.library.symbols.length).toBe(1);
  });
});

const R0603 = `(footprint "R_0603_1608Metric" (version 20240108) (generator "pcbnew") (generator_version "10.0") (layer "F.Cu")
  (descr "Resistor SMD 0603 (1608 Metric)")
  (tags "resistor")
  (property "Reference" "REF**" (at 0 -1.43 0) (layer "F.SilkS") (uuid "00000000-0000-4000-8000-000000000001") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "R_0603_1608Metric" (at 0 1.43 0) (layer "F.Fab") (uuid "00000000-0000-4000-8000-000000000002") (effects (font (size 1 1) (thickness 0.15))))
  (property "Datasheet" "" (at 0 0 0) (layer "F.Fab") (hide yes) (effects (font (size 1.27 1.27))))
  (property "Description" "" (at 0 0 0) (layer "F.Fab") (hide yes) (effects (font (size 1.27 1.27))))
  (attr smd)
  (fp_line (start -0.237258 -0.5225) (end 0.237258 -0.5225) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_rect (start -1.48 -0.73) (end 1.48 0.73) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))
  (fp_rect (start -0.8 -0.4125) (end 0.8 0.4125) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_circle (center 0 0) (end 0 0.3) (stroke (width 0.1) (type solid)) (fill yes) (layer "F.Fab"))
  (fp_arc (start 1 0) (mid 0 -1) (end -1 0) (stroke (width 0.1) (type solid)) (layer "F.SilkS"))
  (fp_arc (start -1 0) (mid 0 -1) (end 1 0) (stroke (width 0.1) (type solid)) (layer "B.SilkS"))
  (fp_poly (pts (xy 0 0) (xy 1 0) (xy 1 1)) (stroke (width 0.1) (type solid)) (fill yes) (layer "Edge.Cuts"))
  (fp_text user "\${REFERENCE}" (at 0 0) (unlocked yes) (layer "F.Fab") (uuid "00000000-0000-4000-8000-000000000003") (effects (font (size 0.4 0.4) (thickness 0.06))))
  (fp_text user "T=\${VALUE}" (at 0 2 90) (layer "User.1") (hide yes) (effects (font (size 0.4 0.4))))
  (fp_text user "label" (at 1 2 90) (layer "User.1") (effects (font (size 0.4 0.4)) (justify left bottom)))
  (zone (net 0) (net_name "") (layers "F.Cu"))
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25) (uuid "00000000-0000-4000-8000-000000000004"))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.2))
  (model "\${KICAD10_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))
)`;

const HEADER = `(footprint "PinHeader_1x02" (version 20240108) (generator "pcbnew") (layer "F.Cu") (descr "Through hole pin header") (tags "pin header")
  (attr through_hole)
  (solder_mask_margin 0.03)
  (property "Reference" "J" (at 0 -2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "PinHeader" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" thru_hole rect (at 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at 1 2.54 90) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole oval (at 0 5.08) (size 3 1.5) (drill oval 2 1) (layers "*.Cu" "*.Mask"))
  (pad "4" thru_hole oval (at 0 7.62) (size 1.5 3) (drill oval 1 2) (layers "*.Cu" "*.Mask"))
  (pad "" np_thru_hole circle (at 3 0) (size 1 1) (drill 1) (layers "*.Cu" "*.Mask"))
)`;

const SPECIAL_PADS = `(footprint "Specials" (version 20240108) (generator "pcbnew") (layer "F.Cu")
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "B.Cu" "B.Paste" "B.Mask") (solder_mask_margin 0.05) (solder_paste_margin -0.02))
  (pad "2" smd rect (at 2 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask"))
  (pad "3" smd trapezoid (at 4 0) (size 2 1) (rect_delta 0 0.4) (layers "F.Cu" "F.Paste" "F.Mask"))
  (pad "4" smd roundrect (at 6 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (chamfer_ratio 0.2) (chamfer top_left bottom_right))
  (pad "5" smd custom (at 8 0) (size 0.5 0.5) (layers "F.Cu") (options (clearance outline) (anchor circle))
    (primitives (gr_poly (pts (xy -1 -1) (xy 1 -1) (xy 1 1)) (width 0) (fill yes))))
  (pad "6" connect rect (at 10 0) (size 1 1) (layers "F.Cu" "F.Mask"))
  (pad "7" smd rect (at 12 0) (size 1 1) (layers "F.Paste"))
  (pad "8" smd rect (at 14 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (solder_paste_margin_ratio -0.1) (property pad_prop_castellated))
)`;

describe('readKicadFootprint', () => {
  it('reads an SMD footprint: layers by role, the y flip, placeholders and roundrect pads', () => {
    const { library, skipped } = readKicadFootprint(R0603, 'Resistor_SMD');
    expect(library.source).toBe('kicad');
    expect(library.licence).toBe('CC-BY-SA-4.0');
    expect(library.name).toBe('Resistor_SMD');
    expect(library.footprints.length).toBe(1);
    // The zone is the only thing left out, and it is listed (the 3D model is ignored on purpose).
    expect(skipped.map((s) => s.reason)).toEqual(['converted without a zone']);
    expect(skipped[0].name).toBe('R_0603_1608Metric');

    const fp = library.footprints[0];
    expect(fp.name).toBe('R_0603_1608Metric');
    expect(fp.description).toBe('Resistor SMD 0603 (1608 Metric)');
    expect(fp.keywords).toBe('resistor');
    expect(fp.assembly).toBe(PackAssembly.Smd);

    const texts = fp.shapes.filter((s) => s.kind === PackShapeKind.Text);
    expect(texts.map((t) => `${t.text}@${t.role}`)).toEqual([
      `{Designator}@${PackLayerRole.SilkTop}`,
      `{Value}@${PackLayerRole.FabTop}`,
      `{Designator}@${PackLayerRole.FabTop}`,
      `label@${PackLayerRole.User}`,
    ]);
    near(texts[0].points[1], 1.43);
    near(texts[1].points[1], -1.43);
    near(texts[0].height, 1);
    near(texts[0].width, 0.15);
    near(texts[3].rotation, Math.PI / 2);
    expect(texts[3].alignX).toBe(-1);
    expect(texts[3].alignY).toBe(-1);

    const line = fp.shapes.find((s) => s.kind === PackShapeKind.Line)!;
    expect(line.role).toBe(PackLayerRole.SilkTop);
    near(line.width, 0.12);
    near(line.points[1], 0.5225);
    near(line.points[3], 0.5225);

    const rects = fp.shapes.filter((s) => s.kind === PackShapeKind.Rect);
    expect(rects.map((r) => r.role)).toEqual([PackLayerRole.CourtyardTop, PackLayerRole.FabTop]);
    near(rects[0].points[1], 0.73);
    near(rects[0].points[3], -0.73);
    expect(rects[0].filled).toBe(false);

    const circle = fp.shapes.find((s) => s.kind === PackShapeKind.Circle)!;
    near(circle.radius, 0.3);
    expect(circle.filled).toBe(true);

    // y-down start (1, 0), mid (0, -1), end (-1, 0) is the upper half on screen: counter-clockwise from 0 to pi after the flip.
    const arcs = fp.shapes.filter((s) => s.kind === PackShapeKind.Arc);
    expect(arcs.length).toBe(2);
    expect(arcs[0].role).toBe(PackLayerRole.SilkTop);
    expect(arcs[1].role).toBe(PackLayerRole.SilkBottom);
    for (const arc of arcs) {
      near(arc.points[0], 0);
      near(arc.points[1], 0);
      near(arc.radius, 1);
      near(arc.startAngle, 0);
      near(arc.endAngle, Math.PI);
    }

    const poly = fp.shapes.find((s) => s.kind === PackShapeKind.Polygon)!;
    expect(poly.role).toBe(PackLayerRole.Outline);
    expect(poly.filled).toBe(true);
    expect([...poly.points]).toEqual([0, 0, 1, 0, 1, -1]);

    expect(fp.pads.length).toBe(2);
    const [p1, p2] = fp.pads;
    expect(p1.number).toBe('1');
    expect(p1.kind).toBe(PackPadKind.Smd);
    expect(p1.shape).toBe(PackPadShape.RoundRect);
    near(p1.cornerRatio, 0.25);
    near(p1.x, -0.825);
    near(p1.sizeX, 0.8);
    near(p1.sizeY, 0.95);
    expect(p1.bottom).toBe(false);
    expect(p1.inheritMask).toBe(true);
    expect(p1.inheritPaste).toBe(true);
    near(p2.cornerRatio, 0.2);
  });

  it('reads a through-hole footprint: rect pin 1, oval drills as slots, a mounting hole', () => {
    const { library, skipped } = readKicadFootprint(HEADER, 'Connector');
    expect(skipped.length).toBe(0);
    const fp = library.footprints[0];
    expect(fp.assembly).toBe(PackAssembly.ThroughHole);
    near(fp.maskExpansion, 0.03);
    expect(fp.inheritMask).toBe(false);
    expect(fp.inheritPaste).toBe(true);
    const [p1, p2, p3, p4, hole] = fp.pads;
    expect(p1.kind).toBe(PackPadKind.ThroughHole);
    expect(p1.shape).toBe(PackPadShape.Rect);
    near(p1.drill, 1);
    expect(p1.slotLength).toBe(0);
    expect(p2.shape).toBe(PackPadShape.Oblong);
    near(p2.y, -2.54);
    near(p2.rotation, Math.PI / 2);
    // A slot along x: the drill is its width and slotLength its length.
    near(p3.drill, 1);
    near(p3.slotLength, 2);
    near(p3.rotation, 0);
    near(p3.sizeX, 3);
    // A slot along y: the pad turns a quarter so that its x axis follows the slot, and its sizes swap.
    near(p4.drill, 1);
    near(p4.slotLength, 2);
    near(p4.rotation, Math.PI / 2);
    near(p4.sizeX, 3);
    near(p4.sizeY, 1.5);
    expect(hole.kind).toBe(PackPadKind.Hole);
    expect(hole.number).toBe('');
    near(hole.drill, 1);
    expect(fp.shapes.map((s) => s.text)).toEqual(['{Designator}', '{Value}']);
  });

  it('reads pads: bottom side, margins, trapezoid, chamfer, custom polygon, edge connector, aperture, castellated', () => {
    const { library, skipped } = readKicadFootprint(SPECIAL_PADS, 'Misc');
    expect(skipped.length).toBe(0);
    const pads = library.footprints[0].pads;
    expect(pads.length).toBe(8);

    expect(pads[0].bottom).toBe(true);
    near(pads[0].maskExpansion, 0.05);
    expect(pads[0].inheritMask).toBe(false);
    near(pads[0].pasteExpansion, -0.02);
    expect(pads[0].inheritPaste).toBe(false);
    expect(pads[1].bottom).toBe(false);

    expect(pads[2].shape).toBe(PackPadShape.Custom);
    const trapezoid = [...pads[2].outline];
    [-0.8, 0.5, -1.2, -0.5, 1.2, -0.5, 0.8, 0.5].forEach((v, i) => near(trapezoid[i], v));
    near(pads[2].sizeX, 2);

    expect(pads[3].shape).toBe(PackPadShape.Custom);
    const chamfered = [...pads[3].outline];
    expect(chamfered.length).toBe(12);
    [-0.3, 0.5, -0.5, 0.3, -0.5, -0.5, 0.3, -0.5, 0.5, -0.3, 0.5, 0.5].forEach((v, i) => near(chamfered[i], v));

    expect(pads[4].shape).toBe(PackPadShape.Custom);
    expect([...pads[4].outline]).toEqual([-1, 1, 1, 1, 1, -1]);

    expect(pads[5].kind).toBe(PackPadKind.EdgeConnector);
    expect(pads[6].kind).toBe(PackPadKind.Aperture);
    expect(pads[7].castellated).toBe(true);
    near(pads[7].pasteExpansion, -0.1);
  });

  it('skips a footprint whose pad it cannot convert, with the reason', () => {
    const lines = `(footprint "Odd" (layer "F.Cu")
      (pad "1" smd custom (at 0 0) (size 1 1) (layers "F.Cu") (primitives (gr_line (start 0 0) (end 1 1)) (gr_circle (center 0 0) (end 1 0))))
      (pad "2" smd rect (at 2 0) (size 1 1) (layers "F.Cu")))`;
    const a = readKicadFootprint(lines, 'Misc');
    expect(a.library.footprints.length).toBe(0);
    expect(a.skipped.length).toBe(1);
    expect(a.skipped[0].name).toBe('Odd');
    expect(a.skipped[0].kind).toBe('footprint');
    expect(a.skipped[0].reason).toContain("custom pad '1'");

    const several = `(footprint "Odd2" (pad "1" smd custom (at 0 0) (size 1 1) (layers "F.Cu")
      (primitives (gr_poly (pts (xy 0 0) (xy 1 0) (xy 1 1))) (gr_poly (pts (xy 2 2) (xy 3 2) (xy 3 3))))))`;
    expect(readKicadFootprint(several, 'Misc').skipped[0].reason).toContain('several');

    const shape = readKicadFootprint('(footprint "Odd3" (pad "1" smd blob (at 0 0) (size 1 1) (layers "F.Cu")))', 'Misc');
    expect(shape.skipped[0].reason).toContain('blob');
    const type = readKicadFootprint('(footprint "Odd4" (pad "1" weird rect (at 0 0) (size 1 1) (layers "F.Cu")))', 'Misc');
    expect(type.skipped[0].reason).toContain('weird');
  });

  it('lists an arc in the old form instead of dropping it silently, and still converts the footprint', () => {
    const old = `(footprint "Old" (layer "F.Cu") (fp_arc (start 0 0) (end 1 0) (angle 90) (layer "F.SilkS") (width 0.1)))`;
    const { library, skipped } = readKicadFootprint(old, 'Misc');
    expect(library.footprints.length).toBe(1);
    expect(skipped.length).toBe(1);
    expect(skipped[0].reason).toContain('old start, end and angle');
  });

  it('accepts a KiCad 5 module with its unquoted strings and its width tokens', () => {
    const v5 = `(module R_0603 (layer F.Cu) (tedit 5)
      (descr "old") (tags "t")
      (attr smd)
      (fp_text reference REF** (at 0 -1) (layer F.SilkS) (effects (font (size 1 1) (thickness 0.15))))
      (fp_text value R (at 0 1) (layer F.Fab) (effects (font (size 1 1) (thickness 0.15))))
      (fp_line (start -1 -1) (end 1 -1) (layer F.SilkS) (width 0.12))
      (pad 1 smd rect (at -1 0) (size 1 1) (layers F.Cu F.Paste F.Mask)))`;
    const { library, skipped } = readKicadFootprint(v5, 'Old');
    expect(skipped.length).toBe(0);
    const fp = library.footprints[0];
    expect(fp.name).toBe('R_0603');
    expect(fp.description).toBe('old');
    near(fp.shapes.find((s) => s.kind === PackShapeKind.Line)!.width, 0.12);
    expect(fp.shapes.filter((s) => s.kind === PackShapeKind.Text).map((s) => s.text)).toEqual(['{Designator}', '{Value}']);
    expect(fp.pads[0].number).toBe('1');
    expect(fp.pads[0].kind).toBe(PackPadKind.Smd);
  });

  it('keeps the model as the STEP of the same name, with the offset as it is and the angles turned (#876)', () => {
    const text = `(footprint "T_1" (layer "F.Cu") (attr smd)
      (model "\${KICAD10_3DMODEL_DIR}/Test_SMD.3dshapes/T_1.wrl" (offset (xyz 0.5 -1 0.25)) (scale (xyz 0.3937 0.3937 0.3937)) (rotate (xyz 90 0 -180))))`;
    const model = readKicadFootprint(text, 'Test_SMD').library.footprints[0].model!;
    expect(model.source).toBe('kicad');
    expect(model.path).toBe('Test_SMD.3dshapes/T_1.step');
    expect(model.sha256).toBe('');
    expect([model.offsetX, model.offsetY, model.offsetZ]).toEqual([0.5, -1, 0.25]);
    expect([model.rotateX, model.rotateY, model.rotateZ]).toEqual([-90, 0, 180]);
    expect(model.scale).toBe(1);
  });

  it('keeps no model for a footprint without one or one outside the library\'s 3D folder', () => {
    expect(readKicadFootprint('(footprint "T_2" (attr smd))', 'Test_SMD').library.footprints[0].model).toBeNull();
    const outside = '(footprint "T_3" (model "/home/me/T_3.step" (offset (xyz 0 0 0))))';
    expect(readKicadFootprint(outside, 'Test_SMD').library.footprints[0].model).toBeNull();
  });

  it('never throws on malformed input, and says why', () => {
    for (const bad of ['', '(footprint "R" (pad', 'nothing', '(kicad_symbol_lib)', '(footprint)', '())(']) {
      const { library, skipped } = readKicadFootprint(bad, 'Broken');
      expect(skipped.length).toBe(1);
      expect(skipped[0].kind).toBe('footprint');
      expect(skipped[0].reason.length).toBeGreaterThan(0);
      expect(library.licence).toBe('CC-BY-SA-4.0');
      expect(library.footprints.length).toBe(0);
    }
  });
});
