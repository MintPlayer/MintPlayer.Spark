import { composeSimilarity, mirrorAcross, rotationAbout, transformDraft, translation, type Draft, type Similarity } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { Arranger, setOut, type ArrangedPart, type ArrangeInput, type Arrangement, type ArrangePart, type Box } from '@mintplayer/mercator-pcb';
import type { CommandIo, CommandOption, CommandRun, ShownDrafts } from './command-session';

// Place all (docs/mercator_command_ui_PRD.md D45, D49, S7): the parts that wait for the board, or the selected ones, arranged on it, or set out in
// rows beside it. The result is shown first; nothing changes before Keep.

/** What PLACEALL asks of the page, which the worker answers. */
export const PCB_ARRANGE_DIALOG = 'pcbArrange';

export interface ArrangeRequest {
  /** The selected shapes: the parts among them are the ones to arrange, and without any it is those that wait. */
  readonly selected: readonly string[];
}

/** A part to arrange, with its footprint's outline from its own origin, as the side it is on shows it from above. */
export interface PartToArrange extends ArrangePart {
  readonly outline: readonly Draft[];
  /** The side it goes on (docs/mercator_pcb_quality_PRD.md Q-D23); without a word the top. */
  readonly bottom?: boolean;
  /** Something of it goes through the board: leads, or a peg. */
  readonly through?: boolean;
  /** For one that is on the board already: its footprint, and where its origin is. */
  readonly on?: { readonly handle: string; readonly at: Vec2 };
}

/** Something on the board that stays; `side` when it is on that side alone, with nothing through the board. */
export type StandingThere = ArrangeInput['fixed'][number] & { readonly side?: 'top' | 'bottom' };

/** The board as Place all takes it. */
export interface ArrangeFacts extends Omit<ArrangeInput, 'parts' | 'seed' | 'fixed'> {
  readonly parts: readonly PartToArrange[];
  readonly fixed: readonly StandingThere[];
  /** The box round all that is on the board, which the rows stand beside. */
  readonly beside: Box | null;
  /** The board does not follow its schematic now, so it takes no new parts. */
  readonly frozen?: boolean;
}

/** A part that waits, and where it goes. */
export interface BoardPlacement {
  readonly part: number;
  readonly at: Vec2;
  readonly rotation: number;
  readonly bottom: boolean;
}

/** A part on the board, and what moves it. */
export interface BoardMove {
  readonly handle: string;
  readonly matrix: Similarity;
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });
export const KEEP = option('keep', 'K');
export const DISCARD = option('discard', 'D');
const ANOTHER = option('another', 'A');
const BESIDE = option('beside', 'B');
const ON_BOARD = option('onBoard', 'O');
/** The key that turns one part over while it is placed (F). */
const OTHER_SIDE = option('otherSide', 'F');
export const STOP = option('stop', 'S');

const turn = (turns: number): number => (turns * Math.PI) / 2;
const placedBy = ({ x, y, turns }: ArrangedPart): Similarity => composeSimilarity(translation(x, y), rotationAbout([0, 0], turn(turns)));

/** A part's mirror about its own upright axis, which is what the board's other side is (D9). */
const OVER: Similarity = mirrorAcross([0, 0], [0, 1]);

/** A part on the other side of the board, as it is seen from above. */
export function turnedOver(part: PartToArrange): PartToArrange {
  const [x0, y0, x1, y1] = part.box;
  return {
    ...part,
    box: [-x1, y0, -x0, y1],
    pads: part.pads.map((pad) => ({ ...pad, x: -pad.x })),
    outline: part.outline.map((draft) => transformDraft(draft, OVER)),
    bottom: part.bottom !== true,
  };
}

/** What is in the parts' way: not what is on one side alone, when all of them go on the other and nothing of them comes through. */
export function inTheWay(parts: readonly PartToArrange[], fixed: readonly StandingThere[]): ArrangeInput['fixed'] {
  const sides = new Set(parts.map(({ bottom }) => (bottom === true ? 'bottom' : 'top')));
  if (sides.size !== 1 || parts.some(({ through }) => through === true)) return fixed;
  return fixed.map((there) => (there.side === undefined || sides.has(there.side) ? there : { ...there, box: null }));
}

/** Lets the page draw between two steps. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A command at work: the answer to the question that stands meanwhile, an option's key or `cancelled`; `ended` is the same, once it is there. */
export interface Work {
  readonly answer: Promise<string>;
  readonly ended?: string;
}

/** The question that stands while a command works, with Stop among its answers, which Enter gives too. */
export function atWork(io: CommandIo, prompt: string, options: readonly CommandOption[] = [STOP]): Work {
  const work: { ended?: string } = {};
  const answer = io.choice({ prompt, options, default: 'stop', review: true }).then(
    (key) => (work.ended = key ?? 'stop'),
    () => (work.ended = 'cancelled'),
  );
  return Object.assign(work, { answer });
}

/** The best arrangement found, or found before it was stopped; null when the command was cancelled. */
async function arranged(io: CommandIo, input: ArrangeInput): Promise<Arrangement | null> {
  const work = atWork(io, 'pcbPlaceAllRunning');
  const arranger = new Arranger(input);
  while (work.ended === undefined && arranger.step()) await breathe();
  return work.ended === 'cancelled' ? null : arranger.result();
}

/** The arrangement as the review draws it: the footprints, and the connections they leave to make. */
export function shownArrangement(parts: readonly PartToArrange[], { placed, lines }: Arrangement): ShownDrafts[] {
  const outlineOf = new Map(parts.map((part) => [part.id, part.outline]));
  const wires: Draft[] = [];
  for (let i = 0; i + 3 < lines.length; i += 4) wires.push({ kind: 'line', from: [lines[i], lines[i + 1]], to: [lines[i + 2], lines[i + 3]] });
  return [
    { drafts: wires, wires: true },
    { drafts: placed.flatMap((place) => outlineOf.get(place.id)!.map((draft) => transformDraft(draft, placedBy(place)))) },
  ];
}

/** What puts an arrangement on the board: the parts that wait, and what moves those that are there. `over`: they were turned over for it. */
export function placementsOf(parts: readonly PartToArrange[], placed: readonly ArrangedPart[], over = false): { readonly place: BoardPlacement[]; readonly move: BoardMove[] } {
  const partOf = new Map(parts.map((part) => [part.id, part]));
  const place: BoardPlacement[] = [];
  const move: BoardMove[] = [];
  for (const part of placed) {
    const { on, bottom } = partOf.get(part.id)!;
    if (on === undefined) place.push({ part: part.id, at: [part.x, part.y], rotation: turn(part.turns), bottom: bottom === true });
    else {
      const there = translation(-on.at[0], -on.at[1]);
      move.push({ handle: on.handle, matrix: composeSimilarity(placedBy(part), over ? composeSimilarity(OVER, there) : there) });
    }
  }
  return { place, move };
}

/** PLACEALL: see the top of this file. */
export const placeAllCommand: CommandRun = async (io) => {
  const data: ArrangeRequest = { selected: io.selected?.().map(({ handle }) => handle) ?? [] };
  const facts = await io.dialog<ArrangeFacts>({ prompt: 'pcbPlaceAll', dialog: PCB_ARRANGE_DIALOG, data });
  if (facts === null) return;
  if (facts.parts.length === 0) {
    io.say(facts.frozen === true ? 'pcbFrozen' : 'pcbTrayEmpty');
    return;
  }
  const nets = new Set(facts.parts.flatMap(({ pads }) => pads.map(({ net }) => net)));
  let beside = false;
  let over = false;
  let seed = 0;
  for (;;) {
    const parts = over ? facts.parts.map(turnedOver) : facts.parts;
    const input: ArrangeInput = { ...facts, parts, fixed: inTheWay(parts, facts.fixed), seed };
    const arrangement = beside ? setOut(input, facts.beside) : await arranged(io, input);
    if (arrangement === null) return;
    const { placed, left, length } = arrangement;
    const prompt = beside ? 'pcbPlaceAllBeside' : left.length === 0 ? 'pcbPlaceAllArranged' : 'pcbPlaceAllNoRoom';
    const answer = await io.choice({
      prompt,
      fills: [String(placed.length), String(Math.round(length)), String(left.length)],
      options: beside ? [KEEP, ON_BOARD, OTHER_SIDE, DISCARD] : [KEEP, ANOTHER, OTHER_SIDE, BESIDE, DISCARD],
      default: 'keep',
      review: true,
      shown: shownArrangement(parts, arrangement),
      unrouted: nets,
    });
    if (answer === 'beside' || answer === 'onBoard') {
      beside = answer === 'beside';
      continue;
    }
    if (answer === 'otherSide') {
      over = !over;
      const below = facts.parts.filter(({ bottom }) => (bottom === true) !== over).length;
      io.say(below === 0 ? 'pcbPlaceAllTop' : below === parts.length ? 'pcbPlaceAllBottom' : 'pcbPlaceAllOther');
      continue;
    }
    if (answer === 'another') {
      seed++;
      continue;
    }
    if (answer !== 'keep' || placed.length === 0) return;
    const { place, move } = placementsOf(parts, placed, over);
    io.modify('pcbPlaceAll', [], { kind: 'pcb', op: { op: 'arrange', place, move } });
    return;
  }
};
