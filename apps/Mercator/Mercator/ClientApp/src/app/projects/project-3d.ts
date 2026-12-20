import { inRow } from '@mintplayer/mercator-enclosure';
import type { AssemblyWish, NamedDrawing } from '../viewer/assembly/assembly-model';
import type { Assembly } from '../viewer/assembly/assembly.protocol';
import { implementationName } from '../viewer/pcb/board-names';
import type { ProjectMember, ProjectOverview, ProjectPlace } from './project-page';

// The project in 3D (docs/mercator_multi_board_PRD.md D36): which of its documents are read for it, and where its enclosures and loose boards stand.

const named = ({ key, id, name }: ProjectMember): NamedDrawing => ({ key, id, name: name ?? '' });

/** The ways a design is built, for the choice between them; none for one that is built in one way. */
export interface DesignChoice {
  readonly key: string;
  readonly name: string;
  readonly implementations: readonly { readonly id: number; readonly name: string }[];
}

/** The designs that are built in several ways. */
export function choicesOf({ members }: ProjectOverview, text: (key: string) => string): DesignChoice[] {
  return members.flatMap((member) => {
    if (member.kind !== 'pcbDesign' || !member.available) return [];
    const names = new Map((member.design?.boards ?? []).map(({ implementation, implementationName: name }) => [implementation, name]));
    const ids = [...names.keys()].sort((a, b) => a - b);
    return ids.length < 2 ? [] : [{ key: member.key, name: member.name ?? '', implementations: ids.map((id, at) => ({ id, name: implementationName(text, names.get(id)!, at) })) }];
  });
}

/** What is read and shown: the designs, and the drawings with one of their boards in them or that give one its edge. One implementation of each design. */
export function wishOf({ members, links }: ProjectOverview, chosen: ReadonlyMap<string, number>): AssemblyWish {
  const designs = members.filter(({ kind, available }) => kind === 'pcbDesign' && available);
  const ids = new Set(designs.map(({ id }) => id));
  const enclosures = members.filter(
    ({ id, kind, available }) =>
      kind === 'drawing' &&
      available &&
      links.some((link) => (link.kind === 'reference' && link.holderId === id && link.sourceId !== null && ids.has(link.sourceId)) || (link.kind === 'boardOutline' && link.sourceId === id && ids.has(link.holderId))),
  );
  const implementations = Object.fromEntries(
    designs.flatMap(({ key, design }) => {
      const built = (design?.boards ?? []).map(({ implementation }) => implementation);
      const one = chosen.get(key);
      const shown = one !== undefined && built.includes(one) ? one : built.length === 0 ? undefined : Math.min(...built);
      return shown === undefined ? [] : [[key, shown]];
    }),
  );
  // D50: the project's Assembly tree lists what each design's checks find, so the assembly worker checks every design.
  return { enclosures: enclosures.map(named), designs: designs.map(named), others: designs.map(({ key }) => key), implementations, lit: {}, open: null, checks: designs.map(({ key }) => key) };
}

/** How far each thing stands from where its own drawing has it: where the user left it, or in the row, beside what a cable joins it to. */
export function movesOf({ units, cables }: Assembly, places: readonly ProjectPlace[]): ReadonlyMap<string, readonly [number, number]> {
  const at = new Map(places.map(({ unit, x, y }) => [unit, [x, y] as const]));
  const joined = cables.flatMap(({ ends }) => ends.slice(1).map((end, i): [string, string] => [ends[i].unit, end.unit])).filter(([a, b]) => a !== b);
  return inRow(
    units.map(({ key, box }) => ({ key, box, at: at.get(key) ?? null })),
    joined,
  );
}

/**
 * Where everything stands once one thing was moved. The others keep the place they have now, also those that nobody moved yet: a row that closes
 * up behind what was taken out of it would move what the user didn't touch.
 */
export function placesAfter({ units }: Assembly, moves: ReadonlyMap<string, readonly [number, number]>, moved: string, by: readonly [number, number]): ProjectPlace[] {
  return units.map(({ key, box }) => {
    const [x, y] = key === moved ? by : (moves.get(key) ?? [0, 0]);
    return { unit: key, x: box[0] + x, y: box[1] + y };
  });
}
