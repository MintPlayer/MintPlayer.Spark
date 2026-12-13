import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { cutAround, cutAroundToArea, cutEqual, cutParallel, cutParallelToArea, dividedRings, hasArea, nearestSide, type ParcelCorner, type ParcelCut, type Part } from '@mintplayer/mercator-survey';
import { isArea, isOption, isPoint, type CommandIo, type CommandOption, type CommandRun } from './command-session';
import type { ModifyCommand } from './modify-commands';
import type { SelectedEntity } from './selection';

// The parcel commands (docs/mercator_surveying_PRD.md D23, D24): dividing a parcel to an area, and the form with the parcels'
// areas, corners and files.

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const TURN = option('divideTurn', 'T');
const EQUAL = option('divideEqual', 'E');
const PARALLEL = option('divideParallel', 'P');

/** The form PARCELS shows, by the name the page knows it by. */
export const PARCELS_DIALOG = 'parcels';

/** What the PARCELS form is about: the shapes that were chosen. The page reads them from the drawing. */
export interface ParcelsDialogData {
  readonly entities: readonly SelectedEntity[];
}

/** The outline of a part, as the closed shapes it would become. */
const outline = (part: Part): Draft[] =>
  part.rings.map((ring): Draft => ({ kind: 'polyline', vertices: ring.map((c) => [c.x, c.y, c.bulge] as const), closed: true }));

/** The dividing line and the part it cuts off. */
const showCut = (cut: ParcelCut | null): Draft[] => (cut === null ? [] : [{ kind: 'xline', through: cut.line.point, direction: cut.line.direction }, ...outline(cut.cutOff)]);

interface ChosenParcel {
  readonly entity: SelectedEntity;
  readonly corners: readonly ParcelCorner[];
  /** The side the click was nearest: it moves. */
  readonly side: number;
}

/** A closed shape and its side: an open one is refused with a message and asked again. Null when the command is ended. */
async function askParcel(io: CommandIo): Promise<ChosenParcel | null> {
  for (;;) {
    const picked = await io.object({ prompt: 'divideParcelShape' });
    if (picked === null || !('id' in picked)) return null;
    const chain = picked.shape;
    if (chain === undefined || chain === null || !chain.closed) {
      io.say('divideParcelOpen');
      continue;
    }
    const corners = chain.segments.map((s): ParcelCorner => ({ x: s.a[0], y: s.a[1], bulge: s.bulge }));
    return { entity: { handle: picked.id, cell: picked.cell }, corners, side: nearestSide(corners, picked.point) };
  }
}

/**
 * DIVIDEPARCEL (D23): pick a closed shape near the side that moves. The dividing line then follows the pointer, parallel to that
 * side, and the area of the part it cuts off stands beside the pointer. A click takes the place, a number typed is the area
 * (in the user's unit squared) and is met exactly. Turn goes around a point instead, Equal makes equal parts. The shape becomes
 * a closed shape for every part, as one step.
 */
const divideParcelRun: CommandRun = async (io) => {
  const chosen = await askParcel(io);
  if (chosen === null) return;
  const { entity, corners, side } = chosen;
  const commit = (parts: readonly Part[]): void => io.modify('divideParcel', [entity], { kind: 'divide', rings: dividedRings(corners, parts) });
  // Where the pointer was last, for a typed area that several lines give: the one nearest the pointer is taken.
  let pointer: Vec2 = [corners[0].x, corners[0].y];
  let pivot: Vec2 | null = null;
  for (;;) {
    const around = pivot;
    const cutAt = (cursor: Vec2): ParcelCut | null => (around === null ? cutParallel(corners, side, cursor) : cutAround(corners, side, around, cursor));
    const answer = await io.area({
      prompt: around === null ? 'divideLine' : 'divideLineAround',
      enter: true,
      options: around === null ? [TURN, EQUAL] : [PARALLEL],
      area: (cursor) => cutAt(cursor)?.cutOff.area ?? null,
      preview: (cursor) => {
        pointer = cursor;
        return showCut(cutAt(cursor));
      },
    });
    if (isOption(answer, 'divideTurn')) {
      const at = await io.point({ prompt: 'divideTurnPoint' });
      if (!isPoint(at)) return;
      pivot = at;
      continue;
    }
    if (isOption(answer, 'divideParallel')) {
      pivot = null;
      continue;
    }
    if (isOption(answer, 'divideEqual')) {
      const count = await io.count({ prompt: 'divideParts', min: 2, max: 100 });
      if (typeof count !== 'number') return;
      const equal = cutEqual(corners, side, count);
      if (!equal.ok) {
        io.say('divideNoSolution');
        continue;
      }
      commit(equal.parts);
      return;
    }
    if (isArea(answer)) {
      const result = around === null ? cutParallelToArea(corners, side, answer.area) : cutAroundToArea(corners, side, around, answer.area, pointer);
      if (!result.ok) {
        io.say(result.reason === 'area-too-large' ? 'divideAreaTooLarge' : 'divideNoSolution');
        continue;
      }
      commit([result.cut.cutOff, result.cut.rest]);
      return;
    }
    if (!isPoint(answer)) return;
    const cut = cutAt(answer);
    // A line outside the parcel, or along its edge, cuts nothing: say so, and ask again.
    if (cut === null || !hasArea(cut.cutOff) || !hasArea(cut.rest)) {
      io.say('divideNothing');
      continue;
    }
    commit([cut.cutOff, cut.rest]);
    return;
  }
};

/**
 * PARCELS (D24): the closed shapes chosen, then one form with the parcels, their areas and corners, the area report and the
 * cadastral coordinate file. It draws nothing, so it needs no lease.
 */
const parcelsRun: CommandRun = async (io) => {
  const entities = await io.select({ prompt: 'selectParcels' });
  if (entities.length === 0) return;
  const data: ParcelsDialogData = { entities };
  await io.dialog({ prompt: 'parcels', dialog: PARCELS_DIALOG, data });
};

/** The parcel commands, as the registry takes them. */
export const PARCEL_COMMANDS: readonly ModifyCommand[] = [
  { id: 'divideParcel', group: 'survey', aliases: [], run: divideParcelRun },
  { id: 'parcels', group: 'survey', aliases: [], run: parcelsRun },
];
