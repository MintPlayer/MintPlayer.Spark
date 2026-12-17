import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { packageLabel, parseKicadPackage, parseLibrepcbPackage, parsePackage } from './generated/packagename';

// The package of a footprint from its name (Mercator.Pcb/pg/packagename.pg; docs/mercator_pcb_followups_PRD.md D30, #904). The names
// are KiCad's and LibrePCB's own, as the pack index lists them (names only: no library file is in the repository).

function kicad(name: string) {
  const p = parseKicadPackage(name);
  return { key: p.key, kind: p.landKind, variant: p.variant, conflict: p.conflict };
}

function librepcb(name: string) {
  const p = parseLibrepcbPackage(name);
  return { key: p.key, kind: p.landKind, variant: p.variant, conflict: p.conflict };
}

describe('chip sizes: imperial and metric never meet', () => {
  it('reads KiCad chips with their kind', () => {
    expect(kicad('R_0805_2012Metric')).toEqual({ key: 'chip:0805', kind: 'resistor', variant: 'nominal', conflict: false });
    expect(kicad('C_0603_1608Metric').kind).toBe('capacitor');
    expect(kicad('L_1206_3216Metric').kind).toBe('inductor');
    expect(kicad('D_0402_1005Metric').kind).toBe('diode');
    expect(kicad('LED_0805_2012Metric').kind).toBe('led');
    expect(kicad('Fuse_1812_4532Metric').kind).toBe('fuse');
  });

  it('keeps KiCad C_01005_0402Metric (metric 0402) apart from the imperial 0402', () => {
    const tiny = kicad('C_01005_0402Metric');
    const normal = kicad('C_0402_1005Metric');
    expect(tiny.key).toBe('chip:01005');
    expect(normal.key).toBe('chip:0402');
    expect(tiny.key).not.toBe(normal.key);
  });

  it('merges a KiCad chip with LibrePCB\'s IPC name of the same size', () => {
    expect(librepcb('RESC2012 (0805)_Density Level B (median protrusion)').key).toBe(kicad('R_0805_2012Metric').key);
    expect(librepcb('RESC0402 (01005)_Density Level A (max protrusion)').key).toBe(kicad('R_01005_0402Metric').key);
    expect(librepcb('CAPC1005 (0402)_Density Level A (max protrusion)').key).toBe(kicad('C_0402_1005Metric').key);
    expect(librepcb('RESC0603 (0201)_Density Level A (max protrusion)').key).toBe(kicad('R_0201_0603Metric').key);
    // Two spellings of one size: KiCad 3640 is 9110, LibrePCB's 9210; 2512 is 6332 and 6432.
    expect(librepcb('CAPC9210 (3640)_Density Level B (median protrusion)').key).toBe(kicad('C_3640_9110Metric').key);
    expect(librepcb('RESC6432 (2512)_Density Level B (median protrusion)').key).toBe(kicad('R_2512_6332Metric').key);
  });

  it('flags a name whose imperial and metric codes disagree, and gives it no key', () => {
    expect(kicad('R_0402_0402Metric')).toEqual({ key: '', kind: '', variant: 'nominal', conflict: true });
    expect(librepcb('RESC0402 (0402)_Density Level B (median protrusion)').conflict).toBe(true);
    expect(librepcb('RESC0402 (0402)_Density Level B (median protrusion)').key).toBe('');
  });

  it('reads the variants', () => {
    expect(kicad('R_0603_1608Metric_Pad1.05x0.95mm_HandSolder').variant).toBe('hand-solder');
    expect(librepcb('RESC1608 (0603)_Density Level A (max protrusion)').variant).toBe('density-a');
    expect(librepcb('RESC1608 (0603)_Density Level C (min protrusion)').variant).toBe('density-c');
    expect(librepcb('RESC1608 (0603)').variant).toBe('nominal');
  });

  it('leaves a chip name it does not know without a key', () => {
    expect(kicad('R_Array_Convex_4x0402').key).toBe('');
    expect(kicad('LED_0603_1608Metric_ReverseMount_Hole1.8x2.4mm').key).toBe('');
    expect(kicad('C_0504_1311Metric').key).toBe('');
    expect(kicad('C_9999_9999Metric').key).toBe('');
    expect(kicad('C_Elec_6.3x5.4').key).toBe('');
  });
});

describe('the other standard families', () => {
  it('reads SOT-23', () => {
    expect(kicad('SOT-23').key).toBe('sot:23-3');
    expect(kicad('SOT-23-5').key).toBe('sot:23-5');
    expect(kicad('SOT-23_Handsoldering').variant).toBe('hand-solder');
    expect(librepcb('SOT23-3P95_230X110L50X40').key).toBe('sot:23-3');
    expect(librepcb('SOT23-5P95_230X110L50X40').key).toBe('sot:23-5');
    expect(kicad('SOT-23W').key).toBe('');
    expect(librepcb('SOT353-5P65_200X125L35X20').key).toBe('');
  });

  it('reads SOT-223 and SOT-89', () => {
    expect(kicad('SOT-223').key).toBe('sot:223');
    expect(librepcb('SOT223-4P230_650X350L100X70').key).toBe('sot:223');
    expect(kicad('SOT-89-3').key).toBe('sot:89');
  });

  it('merges a SOIC by pins, pitch and body width, where LibrePCB gives the span over the leads', () => {
    expect(kicad('SOIC-8_3.9x4.9mm_P1.27mm').key).toBe('soic:8:1270:3900');
    expect(librepcb('SOIC127P600X175-8_Density Level B (median protrusion)').key).toBe('soic:8:1270:3900');
    expect(kicad('SOIC-16W_7.5x12.8mm_P1.27mm').key).toBe('soic:16:1270:7500');
    expect(librepcb('SOIC127P1030X265-16_Density Level A (max protrusion)').key).toBe('soic:16:1270:7500');
    // A span that is no standard width stays its own key, and merges with nothing.
    expect(librepcb('SOIC127P762X270-14_Density Level C (min protrusion)').key).toBe('soic:14:1270:span7620');
    expect(kicad('SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.41x3.05mm_ThermalVias')).toEqual({
      key: 'soic:8:1270:3900:ep2410x3050',
      kind: '',
      variant: 'thermal-vias',
      conflict: false,
    });
  });

  it('merges a TSSOP by pins, pitch, width and length', () => {
    expect(kicad('TSSOP-16_4.4x5mm_P0.65mm').key).toBe('tssop:16:650:4400x5000');
    expect(librepcb('TSSOP16P65_500X640X120L100X30_Density Level B (median protrusion)').key).toBe('tssop:16:650:4400x5000');
    expect(kicad('SSOP-20_5.3x7.2mm_P0.65mm').key).toBe('ssop:20:650:5300x7200');
    expect(kicad('SSOP-8_3.95x5.21x3.27mm_P1.27mm').key).toBe('');
  });

  it('merges a DFN by pins, pitch, body and exposed pad, in either order of sides', () => {
    expect(kicad('DFN-8-1EP_2x3mm_P0.5mm_EP0.61x2.2mm').key).toBe('dfn:8:500:2000x3000:ep610x2200');
    expect(librepcb('DFN50P300X200X75-8T220X61_hand soldering').key).toBe('dfn:8:500:2000x3000:ep610x2200');
    expect(librepcb('DFN50P300X200X75-8T220X61_hand soldering').variant).toBe('hand-solder');
    expect(librepcb('DFN80P300X300X95-6_reflow')).toEqual({ key: 'dfn:6:800:3000x3000', kind: '', variant: 'reflow', conflict: false });
    expect(kicad('DFN-S-8-1EP_6x5mm_P1.27mm').key).toBe('');
    expect(kicad('QFN-28-1EP_4x4mm_P0.4mm_EP2.4x2.4mm').key).toBe('qfn:28:400:4000x4000:ep2400x2400');
  });

  it('reads QFPs, keeping body size and span over the leads apart', () => {
    expect(kicad('LQFP-64_14x14mm_P0.8mm').key).toBe('lqfp:64:800:14000x14000');
    expect(librepcb('LQFP65P1400X1400X140-52_Density Level A (max protrusion)').key).toBe('lqfp:52:650:span14000x14000');
    expect(kicad('TQFP-32_5x5mm_P0.5mm').key).toBe('tqfp:32:500:5000x5000');
  });

  it('reads DIP by pins and row spacing', () => {
    expect(kicad('DIP-8_W7.62mm').key).toBe('dip:8:7620');
    expect(kicad('DIP-24_W10.16mm_LongPads').variant).toBe('longpads');
    expect(kicad('DIP-24_18.0mmx34.29mm_W15.24mm_LongPads').key).toBe('');
    expect(librepcb('DIP762W55P254L2286H533Q18_compact').key).toBe('dip:18:7620');
    expect(librepcb('DIP-36 15.24mm').key).toBe('dip:36:15240');
  });

  it('reads TO-92 and TO-220', () => {
    expect(kicad('TO-92_Inline').key).toBe('to:92-3');
    expect(kicad('TO-220-3_Vertical').key).toBe('to:220-3');
    expect(kicad('TO-220-5_P3.4x3.7mm_StaggerOdd_Lead3.8mm_Vertical').key).toBe('to:220-5');
    expect(librepcb('TO-220AB_Vertical, Compact').key).toBe('to:220-3');
    expect(librepcb('TO-220AC_Horizontal, Compact').key).toBe('to:220-2');
    expect(librepcb('TO-92_Straight').key).toBe('to:92-3');
    expect(librepcb('TO-225AA_Vertical, Compact').key).toBe('');
    expect(kicad('TO-220F-3_Horizontal_TabDown').key).toBe('');
  });

  it('reads SOD diodes and pin headers', () => {
    expect(kicad('D_SOD-123')).toEqual({ key: 'sod:123', kind: 'diode', variant: 'nominal', conflict: false });
    expect(kicad('D_SOD-123F').key).toBe('');
    expect(kicad('PinHeader_1x04_P2.54mm_Vertical').key).toBe('pinheader:1x4:2540');
    expect(kicad('PinSocket_2x06_P2.54mm_Horizontal').key).toBe('pinsocket:2x6:2540');
    expect(kicad('PinHeader_1x06_P2.54mm_Vertical_SMD_Pin1Left').variant).toBe('vertical-smd-pin1left');
  });
});

describe('what has no key', () => {
  it('gives a name that is not a standard family no key, from any source', () => {
    for (const name of ['', '_', 'MountingHole_2.7mm_M2.5_DIN965', 'Connector_JST_SH_1x03', 'LOGO', 'ADAFRUIT_4048_default', 'CK_SDA10H1SB']) {
      expect(kicad(name).key).toBe('');
      expect(librepcb(name).key).toBe('');
    }
    expect(parsePackage('own', 'R_0805_2012Metric').key).toBe('');
    expect(parsePackage('kicad', 'R_0805_2012Metric').key).toBe('chip:0805');
    expect(parsePackage('librepcb', 'RESC2012 (0805)').key).toBe('chip:0805');
  });

  it('never throws on a damaged name', () => {
    for (const name of ['R_', 'R__', 'R_0805', 'R_0805_Metric', 'SOIC-', 'SOIC--8_x_P', 'QFN-8-1EP_4x4mm_P0.4mm_EP', 'DIP-8_W', 'TO-', 'TO--', 'PinHeader_', 'RESC', 'RESC2012 (', 'DFN50P', 'TSSOP', 'SOT', 'SOT23-', 'LQFP1P']) {
      expect(() => parseKicadPackage(name)).not.toThrow();
      expect(() => parseLibrepcbPackage(name)).not.toThrow();
      expect(parseKicadPackage(name).key).toBe('');
    }
  });
});

describe('the label of a row', () => {
  it('names a chip by both sizes and the others by their family', () => {
    expect(packageLabel('chip:0805')).toBe('0805 (2012 metric)');
    expect(packageLabel('chip:01005')).toBe('01005 (0402 metric)');
    expect(packageLabel('chip:3640')).toBe('3640 (9110 metric)');
    expect(packageLabel('sot:23-5')).toBe('SOT-23-5');
    expect(packageLabel('soic:8:1270:3900')).toBe('SOIC-8 (1.27 mm pitch, 3.9 mm)');
    expect(packageLabel('dip:8:7620')).toBe('DIP-8 (7.62 mm)');
    expect(packageLabel('pinheader:1x4:2540')).toBe('Pin header 1x4 (2.54 mm)');
  });
});

// Every footprint name of the pinned packs (the pack index at apps/Mercator/Mercator/packs, built by the Packs tool and gitignored):
// no name resolves two ways, and the same key is never made by two families. Skipped where the packs were not built.
describe('over the pack index', () => {
  const file = new URL('../../../../apps/Mercator/Mercator/packs/index.json.gz', import.meta.url);
  const present = existsSync(file);

  it.skipIf(!present)('has no conflict, and one family per key', () => {
    const index = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as { entries: { kind: string; source: string; name: string }[] };
    const families = new Map<string, Set<string>>();
    const imperialOf = new Map<string, Set<string>>();
    for (const entry of index.entries) {
      if (entry.kind !== 'footprint') continue;
      const p = parsePackage(entry.source, entry.name);
      expect(p.conflict, `${entry.source} ${entry.name}`).toBe(false);
      if (p.key === '') continue;
      const set = families.get(p.key) ?? new Set<string>();
      set.add(p.family);
      families.set(p.key, set);
      if (p.family === 'chip') {
        const set2 = imperialOf.get(entry.name) ?? new Set<string>();
        set2.add(p.key);
        imperialOf.set(entry.name, set2);
      }
    }
    for (const [key, set] of families) expect(set.size, key).toBe(1);
    // The chip that is the metric 0402 is its own key.
    expect(families.has('chip:01005')).toBe(true);
    expect(families.has('chip:0402')).toBe(true);
  });
});
