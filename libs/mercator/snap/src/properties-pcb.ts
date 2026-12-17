/* eslint-disable @typescript-eslint/no-explicit-any */
import { PcbPad, PcbPadKind, PcbPadShape, PcbPin, PcbPinType, XYZ } from '@mintplayer/mercator-cad';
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

const place = (key: string, axis: 0 | 1): PropertyDef =>
  number(
    key,
    (e: PcbPin | PcbPad) => (axis === 0 ? e.location.x : e.location.y),
    (e: PcbPin | PcbPad, v) => (e.location = new XYZ(axis === 0 ? v : e.location.x, axis === 1 ? v : e.location.y, e.location.z)),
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
    flag('padCastellated', (e: PcbPad) => e.castellated, (e: PcbPad, v) => (e.castellated = v)),
    flag('padPinInPaste', (e: PcbPad) => e.pinInPaste, (e: PcbPad, v) => (e.pinInPaste = v)),
    place('positionX', 0),
    place('positionY', 1),
  ],
};

/** The rows of a pin and a pad. */
export const PCB_GEOMETRY: readonly RowGeometry[] = [PIN, PAD];

/** The row keys of a pin and a pad that are lengths in the drawing's unit: the page shows and types them in the length unit. */
export const PCB_LENGTH_ROWS: readonly string[] = ['pinLength', 'padSizeX', 'padSizeY', 'padDrill', 'padSlotLength', 'padMaskExpansion', 'padPasteExpansion'];
