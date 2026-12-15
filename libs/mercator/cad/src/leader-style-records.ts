import type { Command } from './edits';
import type { MultiLeaderStyle } from './generated/objects/multileaderstyle';
import { entryOf, pairsOf, withPairs } from './groups';
import { PartEncoder, stubOf, type RecordObject } from './records';

// A multileader style in the drawing's records (annotation PRD D29, M12): the object in ACAD_MLEADERSTYLE, as commands, so a new style, a changed
// one and the dictionary a drawing lacks are one undo step with the leaders that use them.

/** The dictionary that holds the multileader styles. */
export const LEADER_STYLE_DICTIONARY = 'ACAD_MLEADERSTYLE';

const key = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * The command that adds a style. `style` has its references (text style, arrow block) set to the drawing's own objects; it gets its handle and
 * its owner here. With no dictionary yet (`dictionary` null) the dictionary is made too, owned by the root, with its entry there.
 */
export function leaderStyleAddCommand(
  name: string,
  root: readonly [string, RecordObject],
  dictionary: readonly [string, RecordObject] | null,
  dictionaryHandle: number,
  styleHandle: number,
  style: MultiLeaderStyle,
): Command {
  const holder = dictionary?.[0] ?? key(dictionaryHandle);
  style.handle = styleHandle;
  style.owner = stubOf('CadDictionary', Number.parseInt(holder, 16));
  const record = new PartEncoder().object(style);
  const made = key(styleHandle);
  if (dictionary !== null) {
    const changed = withPairs(dictionary[1], [...pairsOf(dictionary[1]), entryOf(style.name, made)]);
    return {
      name,
      operations: [
        { op: 'put', handle: made, record },
        { op: 'put', handle: dictionary[0], record: changed },
      ],
      inverses: [
        { op: 'remove', handle: made },
        { op: 'put', handle: dictionary[0], record: dictionary[1] },
      ],
    };
  }
  const empty: RecordObject = { $t: 'CadDictionary', owner: { $h: root[0] }, name: LEADER_STYLE_DICTIONARY };
  return {
    name,
    operations: [
      { op: 'put', handle: made, record },
      { op: 'put', handle: holder, record: withPairs(empty, [entryOf(style.name, made)]) },
      { op: 'put', handle: root[0], record: withPairs(root[1], [...pairsOf(root[1]), entryOf(LEADER_STYLE_DICTIONARY, holder)]) },
    ],
    inverses: [
      { op: 'put', handle: root[0], record: root[1] },
      { op: 'remove', handle: holder },
      { op: 'remove', handle: made },
    ],
  };
}

/** The command that gives a style other values: its record keeps its handle and its name, so the leaders that name it keep working. */
export function leaderStyleReplaceCommand(name: string, existing: readonly [string, RecordObject], style: MultiLeaderStyle): Command {
  const [handle, old] = existing;
  const record = new PartEncoder().object(style);
  return {
    name,
    operations: [{ op: 'put', handle, record: { ...record, owner: old['owner'] ?? record['owner'] } }],
    inverses: [{ op: 'put', handle, record: old }],
  };
}
