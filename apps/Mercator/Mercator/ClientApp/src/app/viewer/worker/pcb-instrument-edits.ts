import { INSTRUMENT_PREFIX, INSTRUMENT_SETTINGS, instrumentSetting, PcbInstrument, setInstrumentSetting, type Command, type Operation } from '@mintplayer/mercator-cad';
import { nextDesignator, type PcbInstrumentOp } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';
import { sheetItems } from './pcb-sheet';

// The instruments of the simulation as objects of a sheet (docs/mercator_simulation_PRD.md D2, D4, D8): their names and their settings.

/** The longest text a setting takes: the words of a word generator are the longest. */
const LONGEST_SETTING = 4000;

type Put = Extract<Operation, { op: 'put' }>;
const isInstrumentPut = (operation: Operation): operation is Put => operation.op === 'put' && operation.record.$t === 'PcbInstrument';

/** The names of the instruments on all sheets, by handle. */
export async function instrumentNames(host: StylesHost): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const owner of host.view.sheetOwners) {
    for (const [handle, { entity }] of await sheetItems(host, owner)) if (entity instanceof PcbInstrument) names.set(handle, entity.designator);
  }
  return names;
}

/** The sheet an instrument stands on; null for one that is not there. Its window stays open while another sheet, or a board, is in front. */
export async function sheetOfInstrument(host: StylesHost, handle: string): Promise<string | null> {
  for (const owner of host.view.sheetOwners) if ((await sheetItems(host, owner)).get(handle)?.entity instanceof PcbInstrument) return owner;
  return null;
}

/**
 * A new instrument gets the next free name of its kind, however it came: drawn, copied, pasted or in an array. One that comes with a name that is free,
 * as after a cut, keeps it.
 */
export async function nameInstruments(host: StylesHost, command: Command): Promise<Command> {
  const old = new Set(command.inverses.flatMap((operation) => (operation.op === 'put' ? [operation.handle] : [])));
  const fresh = new Set(command.operations.filter((operation) => isInstrumentPut(operation) && !old.has(operation.handle)).map(({ handle }) => handle));
  if (fresh.size === 0) return command;
  const names = await instrumentNames(host);
  for (const operation of command.operations) {
    if (operation.op === 'remove') names.delete(operation.handle);
    else if (isInstrumentPut(operation)) names.set(operation.handle, fresh.has(operation.handle) ? '' : String(operation.record['designator'] ?? ''));
  }
  const used = new Set(names.values());
  const given = new Map<string, string>();
  const operations = command.operations.map((operation) => {
    if (!isInstrumentPut(operation) || !fresh.has(operation.handle)) return operation;
    const own = String(operation.record['designator'] ?? '');
    // A record leaves out what is as the class has it.
    const prefix = INSTRUMENT_PREFIX[Number(operation.record['kind'] ?? new PcbInstrument().kind) as keyof typeof INSTRUMENT_PREFIX] ?? 'X';
    const name = given.get(operation.handle) ?? (own !== '' && !used.has(own) ? own : nextDesignator(prefix, used));
    given.set(operation.handle, name);
    used.add(name);
    return name === own ? operation : { ...operation, record: { ...operation.record, designator: name } };
  });
  return { ...command, operations };
}

/** Another name or other settings for an instrument. False when that changes nothing, or it can't have them. */
export function changeInstrument(instrument: PcbInstrument, op: PcbInstrumentOp, names: ReadonlySet<string>): boolean {
  let changed = false;
  const name = op.designator?.trim();
  if (name !== undefined && name !== '' && name !== instrument.designator && !names.has(name)) {
    instrument.designator = name;
    changed = true;
  }
  const known = INSTRUMENT_SETTINGS[instrument.kind] ?? {};
  for (const { name: setting, value } of op.settings ?? []) {
    if (!(setting in known) || value.length > LONGEST_SETTING || instrumentSetting(instrument, setting) === value) continue;
    setInstrumentSetting(instrument, setting, value);
    changed = true;
  }
  return changed;
}
