import type { FabPart } from './fab-board';

// What a fab's parts list needs to know of a part, found under the names that libraries give it (docs/mercator_pcb_quality_PRD.md §4.7 Q-D35): KiCad's
// and JLCPCB's "LCSC", EAGLE's "MF" and "OC_FARNELL", EasyEDA's "Manufacturer Part" and "Supplier Part".

const NAMES = {
  mpn: ['mpn', 'manufacturer part number', 'manufacturer_part_number', 'manufacturer part', 'mfg part #', 'mfr part #', 'mfr. part #', 'mfr part number', 'mfpn', 'part number'],
  manufacturer: ['manufacturer', 'manufacturer_name', 'manufacturer name', 'mfr', 'mfg', 'mf'],
  description: ['description', 'desc'],
  supplier: ['supplier', 'vendor'],
  supplierNumber: ['supplier part', 'supplier part number', 'spn', 'vendor part number'],
} as const;

/** The shops whose own number a part often has, the European ones first. */
const SHOPS: readonly (readonly [shop: string, names: readonly string[]])[] = [
  ['Farnell', ['farnell', 'oc_farnell', 'farnell part #', 'farnell part number']],
  ['Mouser', ['mouser', 'mouser part #', 'mouser part number']],
  ['Digi-Key', ['digi-key', 'digikey', 'digi-key part #', 'digi-key part number', 'digikey part number', 'digi-key_pn']],
  ['LCSC', ['lcsc #', 'lcsc', 'lcsc part #', 'lcsc part', 'lcsc part number', 'jlcpcb part #']],
];

export interface PartFields {
  readonly mpn: string;
  readonly manufacturer: string;
  readonly description: string;
  /** LCSC's number, which JLCPCB takes; empty when there is none. */
  readonly lcsc: string;
  /** A shop that has the part, and its number there. */
  readonly supplier: string;
  readonly supplierNumber: string;
}

export function partFields(part: Pick<FabPart, 'parameters' | 'component' | 'value'>): PartFields {
  const given = new Map(Object.entries(part.parameters).map(([name, value]) => [name.trim().toLowerCase(), value.trim()]));
  const first = (names: readonly string[]): string => {
    for (const name of names) {
      const value = given.get(name) ?? '';
      // EAGLE's own libraries have "unknown" where a number was never filled in.
      if (value !== '' && value.toLowerCase() !== 'unknown') return value;
    }
    return '';
  };
  const supplier = first(NAMES.supplier);
  const theirs = first(NAMES.supplierNumber);
  const lcsc = first(SHOPS.find(([shop]) => shop === 'LCSC')![1]) || (supplier.toLowerCase() === 'lcsc' ? theirs : '');
  const shop = supplier !== '' && theirs !== '' ? ([supplier, theirs] as const) : (SHOPS.map(([name, names]) => [name, name === 'LCSC' ? lcsc : first(names)] as const).find(([, number]) => number !== '') ?? ['', '']);
  const named = part.component === part.value ? part.value : `${part.component} ${part.value}`.trim();
  return { mpn: first(NAMES.mpn), manufacturer: first(NAMES.manufacturer), description: first(NAMES.description) || named, lcsc, supplier: shop[0], supplierNumber: shop[1] };
}
