import { layerNameRefusal } from '@mintplayer/mercator-cad';
import type { CommandIo } from './command-session';
import type { ModifyCommand } from './modify-commands';
import { textStyleSpec, type TextStyleOp } from './text-styles';

// The commands of text styles (annotation PRD D1, D2, milestone M2): the form that makes, renames, changes and removes styles, and the
// quick way to set the current one. TEXT and MTEXT take the current style (`drafting-commands.ts`).

/**
 * STYLE (ST): the form of the drawing's text styles. It answers the list of ops the user made (a style made, renamed, changed,
 * removed, or set current), which the worker applies as one undoable command. A name that is no style name is refused here.
 */
async function textStyleDialog(io: CommandIo): Promise<void> {
  const styles = io.textStyles?.() ?? [];
  const ops = await io.dialog<readonly TextStyleOp[]>({
    prompt: 'textStyles',
    dialog: 'textStyles',
    data: { styles, current: io.currentTextStyle?.() ?? null, template: textStyleSpec() },
  });
  if (ops === null || ops.length === 0) return;
  // Names made or given in this form are checked against the styles there were, and against each other as they come.
  const names = styles.map((style) => style.name);
  for (const op of ops) {
    if (op.op !== 'create' && op.op !== 'rename') continue;
    const wanted = op.op === 'create' ? op.spec.name : op.to;
    const refusal = layerNameRefusal(wanted, names);
    if (refusal !== null) {
      io.say(`textStyleName${refusal.charAt(0).toUpperCase()}${refusal.slice(1)}`);
      return;
    }
    names.push(wanted);
  }
  io.modify('textStyle', [], { kind: 'textStyle', ops });
}

/** TEXTSTYLE: the current style, by name. TEXT and MTEXT take it. */
async function textStyleCurrent(io: CommandIo): Promise<void> {
  for (;;) {
    const name = await io.text({ prompt: 'textStyleName', default: io.currentTextStyle?.() ?? undefined });
    if (name === '') return;
    const known = (io.textStyles?.() ?? []).find((style) => style.name.toUpperCase() === name.toUpperCase());
    if (known === undefined) {
      io.say('textStyleUnknown');
      continue;
    }
    io.modify('textStyleCurrent', [], { kind: 'textStyle', ops: [{ op: 'current', name: known.name }] });
    return;
  }
}

/** The commands of text styles. */
export const TEXT_STYLE_COMMANDS: readonly ModifyCommand[] = [
  { id: 'textStyle', group: 'annotate', aliases: ['ST', 'STYLE'], run: textStyleDialog },
  { id: 'textStyleCurrent', group: 'annotate', aliases: [], run: textStyleCurrent },
];
