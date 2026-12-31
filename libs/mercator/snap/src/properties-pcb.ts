/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Insert, PcbInstrument, PcbJunction, PcbLabel, PcbLabelKind, PcbNoConnect, PcbPad, PcbPadKind, PcbPadShape, PcbPin, PcbPinType, PcbPowerStyle, PcbVia, XYZ, type AttributeEntity, type Entity,
} from '@mintplayer/mercator-cad';

/** The attribute tag a placed gate shows its designator in (as `pcb-place.ts` makes it). */
const DESIGNATOR_TAG = 'DESIGNATOR';

/** The attribute that shows a placed part's value (PCB PRD D19). */
const VALUE_TAG = 'VALUE';
import { setOwnValue, showValue } from './pcb-placeholders';
import type { PropertyKind, PropertyValue } from './properties';
import type { PropertyDef, RowGeometry } from './properties-annotation';

// The property rows of a symbol's pin and a footprint's pad (docs/mercator_pcb_PRD.md §5.4 L6, D18). The panel is Spark's MercatorShape,
// which has one attribute per row key (properties-model.test.ts): the keys here, and the lookups of the three enumerations, are listed in
// that model. An enumeration is a text row, whose value is the lookup's key (the member's name).

const finite = (v: PropertyValue): v is number => typeof v === 'number' && Number.isFinite(v);
const nonNegative = (v: PropertyValue): v is number => finite(v) && v >= 0;
const positive = (v: PropertyValue): v is number => finite(v) && v > 0;

const number = (key: string, get: (e: any) => number, set: (e: any, v: number) => void, valid: (v: PropertyValue) => v is number = finite): PropertyDef => ({
  key,
  kind: 'number',
  get,
  set: (e, v) => (valid(v) ? (set(e, v), true) : false),
});

const angle = (key: string, get: (e: any) => number, set: (e: any, v: number) => void): PropertyDef => ({
  key,
  kind: 'angle',
  get,
  set: (e, v) => (finite(v) ? (set(e, v), true) : false),
});

const flag = (key: string, get: (e: any) => boolean, set: (e: any, v: boolean) => void): PropertyDef => ({
  key,
  kind: 'bool',
  get,
  set: (e, v) => (typeof v === 'boolean' ? (set(e, v), true) : false),
});

const text = (key: string, get: (e: any) => string, set: (e: any, v: string) => void): PropertyDef => ({
  key,
  kind: 'text',
  get,
  set: (e, v) => (typeof v === 'string' ? (set(e, v), true) : false),
});

/** The members' names of an enumeration, by value. */
const namesOf = (members: Readonly<Record<string, number>>): readonly string[] => {
  const names: string[] = [];
  for (const [name, value] of Object.entries(members)) names[value] = name;
  return names;
};

/** The pad kinds, shapes and pin types as the panel's lookups list them: the member's name, by value. */
export const PCB_PAD_KINDS: readonly string[] = namesOf(PcbPadKind);
export const PCB_PAD_SHAPES: readonly string[] = namesOf(PcbPadShape);
export const PCB_PIN_TYPES: readonly string[] = namesOf(PcbPinType);

/** An enumeration row: the member's name, and back to its value (a name that is none is refused). */
const choice = (key: string, names: readonly string[], get: (e: any) => number, set: (e: any, v: number) => void): PropertyDef => ({
  key,
  kind: 'text' as PropertyKind,
  get: (e) => names[get(e)] ?? '',
  set: (e, v) => {
    const at = typeof v === 'string' ? names.indexOf(v) : -1;
    if (at < 0) return false;
    set(e, at);
    return true;
  },
});

type Located = { location: XYZ };

const place = (key: string, axis: 0 | 1): PropertyDef =>
  number(
    key,
    (e: Located) => (axis === 0 ? e.location.x : e.location.y),
    (e: Located, v) => (e.location = new XYZ(axis === 0 ? v : e.location.x, axis === 1 ? v : e.location.y, e.location.z)),
  );

const PIN: RowGeometry = {
  name: 'MERCATOR_PCB_PIN',
  test: (e) => e instanceof PcbPin,
  defs: [
    text('pinNumber', (e: PcbPin) => e.number, (e: PcbPin, v) => (e.number = v)),
    text('pinName', (e: PcbPin) => e.name, (e: PcbPin, v) => (e.name = v)),
    choice('pinType', PCB_PIN_TYPES, (e: PcbPin) => e.pinType, (e: PcbPin, v) => (e.pinType = v)),
    number('pinLength', (e: PcbPin) => e.length, (e: PcbPin, v) => (e.length = v), positive),
    angle('pinRotation', (e: PcbPin) => e.rotation, (e: PcbPin, v) => (e.rotation = v)),
    flag('pinShowName', (e: PcbPin) => e.showName, (e: PcbPin, v) => (e.showName = v)),
    flag('pinShowNumber', (e: PcbPin) => e.showNumber, (e: PcbPin, v) => (e.showNumber = v)),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

const PAD: RowGeometry = {
  name: 'MERCATOR_PCB_PAD',
  test: (e) => e instanceof PcbPad,
  defs: [
    text('padNumber', (e: PcbPad) => e.number, (e: PcbPad, v) => (e.number = v)),
    choice('padKind', PCB_PAD_KINDS, (e: PcbPad) => e.kind, (e: PcbPad, v) => (e.kind = v)),
    choice('padShape', PCB_PAD_SHAPES, (e: PcbPad) => e.shape, (e: PcbPad, v) => (e.shape = v)),
    number('padSizeX', (e: PcbPad) => e.sizeX, (e: PcbPad, v) => (e.sizeX = v), positive),
    number('padSizeY', (e: PcbPad) => e.sizeY, (e: PcbPad, v) => (e.sizeY = v), positive),
    number('padCornerRatio', (e: PcbPad) => e.cornerRatio, (e: PcbPad, v) => (e.cornerRatio = v), (v): v is number => finite(v) && v >= 0 && v <= 0.5),
    angle('padRotation', (e: PcbPad) => e.rotation, (e: PcbPad, v) => (e.rotation = v)),
    number('padDrill', (e: PcbPad) => e.drill, (e: PcbPad, v) => (e.drill = v), nonNegative),
    number('padSlotLength', (e: PcbPad) => e.slotLength, (e: PcbPad, v) => (e.slotLength = v), nonNegative),
    flag('padBottom', (e: PcbPad) => e.bottom, (e: PcbPad, v) => (e.bottom = v)),
    number('padMaskExpansion', (e: PcbPad) => e.maskExpansion, (e: PcbPad, v) => (e.maskExpansion = v)),
    flag('padInheritMask', (e: PcbPad) => e.inheritMask, (e: PcbPad, v) => (e.inheritMask = v)),
    number('padPasteExpansion', (e: PcbPad) => e.pasteExpansion, (e: PcbPad, v) => (e.pasteExpansion = v)),
    flag('padInheritPaste', (e: PcbPad) => e.inheritPaste, (e: PcbPad, v) => (e.inheritPaste = v)),
    flag('padPlated', (e: PcbPad) => e.plated, (e: PcbPad, v) => (e.plated = v)),
    flag('padCastellated', (e: PcbPad) => e.castellated, (e: PcbPad, v) => (e.castellated = v)),
    flag('padPinInPaste', (e: PcbPad) => e.pinInPaste, (e: PcbPad, v) => (e.pinInPaste = v)),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

const layerNumber = (v: PropertyValue): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;

/** A via (docs/mercator_pcb_quality_PRD.md Q-D10). Its layers are numbered from the top, 1 first; an empty last one is the bottom, whatever the board has. */
const VIA: RowGeometry = {
  name: 'PCB_VIA',
  test: (e) => e instanceof PcbVia,
  defs: [
    number('viaDiameter', (e: PcbVia) => e.diameter, (e: PcbVia, v) => (e.diameter = v), positive),
    number('viaDrill', (e: PcbVia) => e.drill, (e: PcbVia, v) => (e.drill = v), positive),
    {
      key: 'viaFromLayer',
      kind: 'number',
      get: (e: PcbVia) => e.fromCopper + 1,
      set: (e: PcbVia, v) => {
        if (!layerNumber(v) || (e.toCopper >= 0 && v > e.toCopper)) return false;
        e.fromCopper = v - 1;
        return true;
      },
    },
    {
      key: 'viaToLayer',
      kind: 'number',
      get: (e: PcbVia) => (e.toCopper < 0 ? '' : e.toCopper + 1),
      set: (e: PcbVia, v) => {
        if (v !== '' && (!layerNumber(v) || v - 1 <= e.fromCopper)) return false;
        e.toCopper = v === '' ? -1 : (v as number) - 1;
        return true;
      },
    },
    flag('viaTented', (e: PcbVia) => e.tented, (e: PcbVia, v) => (e.tented = v)),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

/** A label's kind and a power port's glyph as the panel's lookups list them (§5.5 C1). */
export const PCB_LABEL_KINDS: readonly string[] = namesOf(PcbLabelKind);
export const PCB_POWER_STYLES: readonly string[] = namesOf(PcbPowerStyle);

const JUNCTION: RowGeometry = {
  name: 'MERCATOR_PCB_JUNCTION',
  test: (e) => e instanceof PcbJunction,
  defs: [
    number('junctionDiameter', (e: PcbJunction) => e.diameter, (e: PcbJunction, v) => (e.diameter = v), positive),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

const NO_CONNECT: RowGeometry = {
  name: 'MERCATOR_PCB_NO_CONNECT',
  test: (e) => e instanceof PcbNoConnect,
  defs: [
    number('noConnectSize', (e: PcbNoConnect) => e.size, (e: PcbNoConnect, v) => (e.size = v), positive),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

const LABEL: RowGeometry = {
  name: 'MERCATOR_PCB_LABEL',
  test: (e) => e instanceof PcbLabel,
  defs: [
    // A label without a name joins nothing by name; it is refused.
    { key: 'labelName', kind: 'text', get: (e: PcbLabel) => e.name, set: (e: PcbLabel, v) => (typeof v === 'string' && v.trim() !== '' ? ((e.name = v.trim()), true) : false) },
    choice('labelKind', PCB_LABEL_KINDS, (e: PcbLabel) => e.kind, (e: PcbLabel, v) => (e.kind = v)),
    choice('labelStyle', PCB_POWER_STYLES, (e: PcbLabel) => e.style, (e: PcbLabel, v) => (e.style = v)),
    angle('labelRotation', (e: PcbLabel) => e.rotation, (e: PcbLabel, v) => (e.rotation = v)),
    number('labelHeight', (e: PcbLabel) => e.height, (e: PcbLabel, v) => (e.height = v), positive),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

/** An instrument of the simulation; its settings are in its panel (docs/mercator_simulation_PRD.md D36). */
const INSTRUMENT: RowGeometry = {
  name: 'MERCATOR_PCB_INSTRUMENT',
  test: (e) => e instanceof PcbInstrument,
  defs: [
    { key: 'instrumentName', kind: 'text', get: (e: PcbInstrument) => e.designator, set: (e: PcbInstrument, v) => (typeof v === 'string' && v.trim() !== '' ? ((e.designator = v.trim()), true) : false) },
    angle('instrumentRotation', (e: PcbInstrument) => e.rotation, (e: PcbInstrument, v) => (e.rotation = v)),
    flag('instrumentMirrored', (e: PcbInstrument) => e.mirrored, (e: PcbInstrument, v) => (e.mirrored = v)),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

const isPart = (e: Entity): boolean => e instanceof Insert && e.pcb?.part !== null && e.pcb?.part !== undefined;

/** The attribute that shows a placed gate's value; undefined for anything else, and for a symbol without a value text. */
const valueOf = (e: Entity): AttributeEntity | undefined => (isPart(e) ? (e as Insert).attributes.find((attribute) => attribute.tagName.toUpperCase() === VALUE_TAG) : undefined);

/**
 * A placed gate's own rows (§5.5 C6, D19), among the INSERT's: its designator, which its DESIGNATOR attribute follows (with the gate's
 * letter: U1A), its value, which its VALUE attribute shows (#942) and the part keeps as its own (#944), and its footprint, the block of one of the component's packages. A designator
 * cannot be empty, nor can a footprint be taken away here: the ERC names a part without one.
 */
export const PCB_PART_ROWS: readonly PropertyDef[] = [
  {
    key: 'partDesignator',
    kind: 'text',
    applies: isPart,
    get: (e: Insert) => e.pcb?.part?.designator ?? '',
    set: (e: Insert, v) => {
      const part = e.pcb?.part;
      if (part === null || part === undefined || typeof v !== 'string' || v.trim() === '') return false;
      const old = part.designator;
      part.designator = v.trim();
      for (const attribute of e.attributes) {
        if (attribute.tagName.toUpperCase() !== DESIGNATOR_TAG) continue;
        // The gate's letter the attribute shows after the designator (U1A) stays; a part of one gate shows none.
        const shown = part.designator + (attribute.value.startsWith(old) ? attribute.value.slice(old.length) : '');
        attribute.value = shown;
        if (attribute.mText !== null) attribute.mText.value = shown;
      }
      return true;
    },
  },
  {
    key: 'partValue',
    kind: 'text',
    applies: (e: Entity) => valueOf(e) !== undefined,
    get: (e: Insert) => valueOf(e)?.value ?? '',
    set: (e: Insert, v) => {
      if (valueOf(e) === undefined || typeof v !== 'string') return false;
      showValue(e, v);
      setOwnValue(e.pcb!.part!, v);
      return true;
    },
  },
  {
    key: 'partFootprint',
    kind: 'text',
    applies: isPart,
    get: (e: Insert) => e.pcb?.part?.footprint ?? '',
    set: (e: Insert, v) => {
      const part = e.pcb?.part;
      if (part === null || part === undefined || typeof v !== 'string' || v.trim() === '') return false;
      part.footprint = v.trim();
      return true;
    },
  },
];

/** An attribute a placed gate has a row of its own for (`PCB_PART_ROWS`), its designator or its value: the attribute rows leave it out. */
export const isPartText = (entity: Entity, tag: string): boolean => isPart(entity) && [DESIGNATOR_TAG, VALUE_TAG].includes(tag.toUpperCase());

/** The rows of a pin, a pad and a via, and of the schematic's junction, no-connect flag, label and instrument. */
export const PCB_GEOMETRY: readonly RowGeometry[] = [PIN, PAD, VIA, JUNCTION, NO_CONNECT, LABEL, INSTRUMENT];

/** The row keys of the PCB shapes that are lengths in the drawing's unit: the page shows and types them in the length unit. */
export const PCB_LENGTH_ROWS: readonly string[] = [
  'pinLength', 'padSizeX', 'padSizeY', 'padDrill', 'padSlotLength', 'padMaskExpansion', 'padPasteExpansion', 'junctionDiameter', 'noConnectSize',
  'labelHeight', 'viaDiameter', 'viaDrill',
];
