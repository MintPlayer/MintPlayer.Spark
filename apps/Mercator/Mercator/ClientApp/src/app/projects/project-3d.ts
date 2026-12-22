import { inRow, type Box2 } from '@mintplayer/mercator-enclosure';
import { mat4Multiply, mat4RotateZ, mat4Translate, type Mat4 } from '@mintplayer/mercator-view3d';
import type { AssemblyWish, NamedDrawing } from '../viewer/assembly/assembly-model';
import type { Assembly } from '../viewer/assembly/assembly.protocol';
import { implementationName } from '../viewer/pcb/board-names';
import type { ProjectMember, ProjectOverview, ProjectPlace } from './project-page';

// The project in 3D (docs/mercator_multi_board_PRD.md D36, docs/mercator_3d_views_PRD.md D27): which of its documents are read for it, and where its
// enclosures, its loose boards and its drawings without coordinates stand.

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

/** The drawings that are shown as they are: an enclosure's shows as its case. */
export function drawingsOf({ members }: ProjectOverview, { enclosures }: AssemblyWish): ProjectMember[] {
  const cases = new Set(enclosures.map(({ key }) => key));
  return members.filter(({ kind, key, available }) => kind === 'drawing' && available && !cases.has(key));
}

/** Where a thing stands: its left front corner, how high its own height 0 is, and how far it is turned about that corner; in millimetres and degrees. */
export type Stand = Omit<ProjectPlace, 'unit'>;

const standOf = ({ x, y, z, turn }: ProjectPlace): Stand => ({ x, y, z, turn });

/** The enclosures and the loose boards: where the user left each, or in the row, beside what a cable joins it to. */
export function standsOf({ units, cables }: Assembly, places: readonly ProjectPlace[]): ReadonlyMap<string, Stand> {
  const at = new Map(places.map((place) => [place.unit, standOf(place)]));
  const joined = cables.flatMap(({ ends }) => ends.slice(1).map((end, i): [string, string] => [ends[i].unit, end.unit])).filter(([a, b]) => a !== b);
  const row = inRow(
    units.map(({ key, box }) => {
      const own = at.get(key);
      return { key, box, at: own === undefined ? null : ([own.x, own.y] as const) };
    }),
    joined,
  );
  return new Map(
    units.map(({ key, box }) => {
      const [x, y] = row.get(key) ?? [0, 0];
      return [key, at.get(key) ?? { x: box[0] + x, y: box[1] + y, z: 0, turn: 0 }];
    }),
  );
}

/**
 * The drawings that can't stand at their coordinates: where each was put, or in a row that goes the other way from 0 than the enclosures' row, so that neither moves the
 * other. `from`: where the leftmost drawing at its coordinates begins. `z`: how high a drawing's own height 0 is.
 */
export function besideRow(drawings: readonly { readonly key: string; readonly box: Box2; readonly z: number }[], places: readonly ProjectPlace[], from = 0): ReadonlyMap<string, Stand> {
  const at = new Map(places.map((place) => [place.unit, standOf(place)]));
  let left = Math.min(0, from, ...places.map(({ x }) => x));
  return new Map(
    drawings.map(({ key, box: [x0, y0, x1, y1], z }) => {
      const own = at.get(key);
      if (own !== undefined) return [key, own];
      const width = x1 - x0;
      left -= width + Math.max(30, width / 20);
      return [key, { x: left, y: (y0 - y1) / 2, z, turn: 0 }];
    }),
  );
}

/** From a thing's own drawing to where it stands. `stretch`: how many times larger heights are shown than they are. */
export function placeOf({ x, y, z, turn }: Stand, [left, front]: Box2, stretch: number): Mat4 {
  return mat4Multiply(mat4Translate(x, y, z * stretch), mat4Multiply(mat4RotateZ((turn * Math.PI) / 180), mat4Translate(-left, -front, 0)));
}

/**
 * Where everything stands once one thing was moved. The others keep the place they have now, also those that nobody moved yet: a row that closes
 * up behind what was taken out of it would move what the user didn't touch.
 */
export const placesAfter = (stands: ReadonlyMap<string, Stand>, moved: string, to: Stand): ProjectPlace[] => [...stands].map(([unit, stand]) => ({ unit, ...(unit === moved ? to : stand) }));
