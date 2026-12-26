import { noNetName } from '@mintplayer/mercator-pcb';
import type { PcbRepair } from '@mintplayer/mercator-snap';
import type { PcbMarker } from '../annotate/annotation.protocol';

// The Checks window's state (docs/mercator_pcb_PRD.md §5.5 C7): what a marker says, the counts and which markers show. Pure, so the
// spec tests it without a page.

/** What tells a check from the others: two boards can have the same one at the same place. */
export const markerId = ({ board, key }: Pick<PcbMarker, 'board' | 'key'>): string => `${board ?? ''}/${key}`;

/** A marker's code as its message key: `app.ercCode` and the code with a capital. */
export const markerKey = (code: string): string => `app.ercCode${code.charAt(0).toUpperCase()}${code.slice(1)}`;

/** The pin types a pin-type conflict names, as the pin form names them. */
const PIN_TYPE_ARGS = new Set([2, 3]);

/**
 * What a marker says, its `{0}`, `{1}` filled in: a net's names as one list, a pin type in the page's language, and copper on no net
 * in words (`noNetName`, followups PRD D4).
 */
export function markerText(marker: PcbMarker, t: (key: string) => string): string {
  const word = (arg: string, i: number): string => {
    if (marker.code === 'pinConflict' && PIN_TYPE_ARGS.has(i)) return t(`app.pcbPinType${arg}`);
    return marker.sheet === '' && arg === noNetName() ? t('app.pcbDrcNoNet') : arg;
  };
  const args = marker.code === 'multipleNames' ? [marker.args.join(', ')] : marker.args.map(word);
  return args.reduce<string>((text, value, i) => text.replaceAll(`{${i}}`, value), t(markerKey(marker.code)));
}

/** What a marker's board can have, as far as the repairs go by it. */
export interface RepairFacts {
  /** The board's maker can plate a component's hole. */
  readonly plates: boolean;
  /** Nobody said who makes the board. */
  readonly unknown: boolean;
}

/**
 * What the window offers to do about a check (docs/mercator_pcb_quality_PRD.md Q-D18, Q-D21d). A via comes first where a hole can't be plated
 * (docs/mercator_pcb_capabilities_PRD.md C-D18).
 */
export function repairsOf({ code }: Pick<PcbMarker, 'code'>, { plates }: Pick<RepairFacts, 'plates'>): readonly PcbRepair[] {
  if (code === 'padBodySide') return plates ? ['plateHoles', 'addVia', 'otherSide'] : ['addVia', 'otherSide'];
  if (code === 'thermalHoles') return plates ? ['plateHoles'] : [];
  return code === 'viaSize' ? ['viaSizes'] : [];
}

/** Whether a check comes from nobody having said who makes the board, whose holes then count as not plated (C-D26). */
export const wantsMaker = ({ code }: Pick<PcbMarker, 'code'>, { unknown }: Pick<RepairFacts, 'unknown'>): boolean => unknown && (code === 'padBodySide' || code === 'thermalHoles');

/** How many errors and warnings there are, and how many are excluded. */
export function markerCounts(markers: readonly PcbMarker[]): { errors: number; warnings: number; excluded: number } {
  let errors = 0;
  let warnings = 0;
  let excluded = 0;
  for (const marker of markers) {
    if (marker.excluded !== null) excluded += 1;
    else if (marker.severity === 'error') errors += 1;
    else warnings += 1;
  }
  return { errors, warnings, excluded };
}

/** The markers the list shows: the excluded ones only on request, and errors before warnings, each in the worker's order. */
export function visibleMarkers(markers: readonly PcbMarker[], showExcluded: boolean): PcbMarker[] {
  const shown = markers.filter((marker) => showExcluded || marker.excluded === null);
  return [...shown.filter((marker) => marker.severity === 'error'), ...shown.filter((marker) => marker.severity !== 'error')];
}
