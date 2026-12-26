import { BANK, type BankFile, type BankInstrument, type Variant } from './manifest';

// Looking instruments up, and which size of one a device gets (PRD D41).

export const INSTRUMENTS: readonly BankInstrument[] = BANK.instruments;

const byId = new Map(INSTRUMENTS.map((i) => [i.id, i]));

export const findInstrument = (id: string): BankInstrument | undefined => byId.get(id);

/** What is known of a device; the fields are those of `navigator` and `screen`. */
export interface Device {
  /** Gigabytes, where the browser says. */
  readonly deviceMemory?: number;
  /** A finger rather than a mouse: `matchMedia('(pointer: coarse)')`. */
  readonly coarsePointer?: boolean;
  /** The shorter side of the screen in CSS pixels. */
  readonly shortSide?: number;
  readonly saveData?: boolean;
}

/** Phones, devices with little memory and people who save data get the small files. */
export function chooseVariant(device: Device): Variant {
  if (device.saveData === true) return 'small';
  if (device.deviceMemory !== undefined && device.deviceMemory < 4) return 'small';
  if (device.coarsePointer === true && device.shortSide !== undefined && device.shortSide < 600) return 'small';
  return 'medium';
}

/** `base` is where the bank is served, `/bank`. */
export function fileUrl(base: string, file: BankFile): string {
  return `${base.replace(/\/+$/, '')}/${file.file}`;
}
