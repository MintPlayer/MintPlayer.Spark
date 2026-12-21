import type { PcbComponent } from '@mintplayer/mercator-cad';
import type { CommandRun } from './command-session';

// "Suggest a split" (docs/mercator_multi_board_PRD.md D18, D19): Mercator divides the parts of a design over boards, and the user accepts it or not. The
// form asks the worker for a proposal after each change; what it answers with is what the user sees.

/** The form, as the page names it. */
export const PCB_SPLIT_DIALOG = 'pcbSplit';

/** A board of an accepted proposal: its name, its edge in mm, and the parts that go on it, by `PcbPart.id`. */
export interface SplitBoardMade {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly parts: readonly number[];
}

/** An accepted proposal: a new implementation (D42), and the nets that are kept on one board from now on. */
export interface SplitAnswer {
  readonly name: string;
  readonly boards: readonly SplitBoardMade[];
  readonly kept: readonly string[];
}

/** SUGGESTSPLIT (D18): the whole design over some boards, as a new implementation. Nothing changes before the form is answered. */
export const suggestSplitRun: CommandRun = async (io) => {
  const answer = await io.dialog<SplitAnswer>({ prompt: 'pcbSplit', dialog: PCB_SPLIT_DIALOG });
  if (answer !== null) io.modify('pcbSplit', [], { kind: 'pcb', op: { op: 'boards', change: { do: 'split', ...answer } } });
};

const CRYSTAL = /crystal|xtal|resonator|quartz|oscillat/i;
const FREQUENCY = /\d\s*[kM]Hz/i;

/** Whether a part is a crystal or a resonator, whose nets stay beside their chip (D44): by its designator, or by what its component is called. X is a connector's letter too. */
export function isCrystal(designator: string, component: Pick<PcbComponent, 'name' | 'description' | 'parameters'> | undefined): boolean {
  const letters = /^[A-Za-z]+/.exec(designator)?.[0].toUpperCase() ?? '';
  if (letters === 'Y' || letters === 'XTAL') return true;
  const said = component === undefined ? '' : [component.name, component.description, ...component.parameters.map(({ value }) => value)].join(' ');
  return CRYSTAL.test(said) || (['X', 'Q', 'QZ'].includes(letters) && FREQUENCY.test(said));
}
