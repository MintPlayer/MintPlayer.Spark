import { type CommandIo, type CommandOption, type CommandRun } from './command-session';
import type { ModifyCommand } from './modify-commands';
import type { AnnotationKind, OrderMode } from './order-groups';

// DRAWORDER, TEXTTOFRONT, the group commands and the hide commands (docs/mercator_PRD.md §5.41). Like the modify tools,
// each takes the selection made before it, or asks for one; what they do to the drawing is the worker's, and the page's
// for the view state (hide and isolate).

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const ABOVE = option('above', 'A');
const UNDER = option('under', 'U');
const FRONT = option('front', 'F');
const BACK = option('back', 'B');

/**
 * DRAWORDER: the objects, then where they go. Above and Under ask for the reference objects, of which the first is
 * the one they go beside; it is never among the objects that move.
 */
async function drawOrder(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const mode = (await io.choice({ prompt: 'orderOption', options: [ABOVE, UNDER, FRONT, BACK], default: 'back' })) as OrderMode | null;
  if (mode === null) return;
  if (mode === 'front' || mode === 'back') {
    io.modify('draworder', entities, { kind: 'order', mode });
    return;
  }
  const references = await io.select({ prompt: 'selectReference' });
  const reference = references[0];
  if (reference === undefined) return;
  const moving = entities.filter((entity) => entity.handle !== reference.handle);
  if (moving.length > 0) io.modify('draworder', moving, { kind: 'order', mode, reference });
}

const TEXT = option('text', 'T');
const DIMENSIONS = option('dimensions', 'D');
const LEADERS = option('leaders', 'L');
const ALL = option('all', 'A');

const ANNOTATIONS: Record<string, AnnotationKind[]> = {
  text: ['text'],
  dimensions: ['dimension'],
  leaders: ['leader'],
  all: ['text', 'dimension', 'leader'],
};

/** TEXTTOFRONT: the text, the dimensions or the leaders (or all) of the drawing come in front of the other objects. */
async function textToFront(io: CommandIo): Promise<void> {
  const kind = await io.choice({ prompt: 'textToFrontOption', options: [TEXT, DIMENSIONS, LEADERS, ALL], default: 'all' });
  if (kind === null) return;
  io.modify('texttofront', [], { kind: 'textToFront', annotations: ANNOTATIONS[kind] });
}

/** GROUP: the objects, a name (Enter: unnamed, `*A1`), a description (Enter: none). The group is selectable. */
async function group(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const name = await io.text({ prompt: 'groupName' });
  const description = await io.text({ prompt: 'groupDescription' });
  io.modify('group', entities, { kind: 'group', name, description, selectable: true });
}

/** UNGROUP: every group an object picked belongs to is dissolved; the objects stay. */
async function ungroup(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectGroupMember' });
  if (entities.length > 0) io.modify('ungroup', entities, { kind: 'ungroup' });
}

const ADD = option('add', 'A');
const REMOVE = option('remove', 'R');
const RENAME = option('rename', 'N');
const DESCRIPTION = option('description', 'D');
const SELECTABLE = option('selectable', 'S');
const YES = option('yes', 'Y');
const NO = option('no', 'N');

/** GROUPEDIT: an object of the group, then what to change: add or remove objects, rename, describe, or make selectable or not. */
async function groupEdit(io: CommandIo): Promise<void> {
  const members = await io.select({ prompt: 'selectGroupMember' });
  if (members.length === 0) return;
  const what = await io.choice({ prompt: 'groupEditOption', options: [ADD, REMOVE, RENAME, DESCRIPTION, SELECTABLE] });
  switch (what) {
    case 'add':
    case 'remove': {
      const objects = await io.select({ prompt: what === 'add' ? 'selectObjectsToAdd' : 'selectObjectsToRemove' });
      if (objects.length > 0) io.modify('groupedit', members, what === 'add' ? { kind: 'groupEdit', add: objects } : { kind: 'groupEdit', remove: objects });
      return;
    }
    case 'rename': {
      const name = await io.text({ prompt: 'newGroupName' });
      if (name !== '') io.modify('groupedit', members, { kind: 'groupEdit', name });
      return;
    }
    case 'description': {
      const description = await io.text({ prompt: 'groupDescription' });
      io.modify('groupedit', members, { kind: 'groupEdit', description });
      return;
    }
    case 'selectable': {
      const answer = await io.choice({ prompt: 'groupSelectable', options: [YES, NO], default: 'yes' });
      if (answer !== null) io.modify('groupedit', members, { kind: 'groupEdit', selectable: answer === 'yes' });
      return;
    }
  }
}

/** HIDEOBJECTS: the objects are hidden, a view state that is not saved. */
async function hideObjects(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) io.modify('hideobjects', entities, { kind: 'hide' });
}

/** ISOLATEOBJECTS: only the objects show. */
async function isolateObjects(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) io.modify('isolateobjects', entities, { kind: 'isolate' });
}

/** UNISOLATEOBJECTS: every object shows again, those hidden before too. */
const unisolateObjects: CommandRun = (io) => {
  io.modify('unisolateobjects', [], { kind: 'unisolate' });
  return Promise.resolve();
};

/** The organising commands: draw order, groups, and hide and isolate, with AutoCAD's aliases. */
export const ORGANISE_COMMANDS: readonly ModifyCommand[] = [
  { id: 'draworder', group: 'modify', aliases: ['DR'], run: drawOrder },
  { id: 'texttofront', group: 'modify', aliases: [], run: textToFront },
  { id: 'group', group: 'modify', aliases: ['G'], run: group },
  { id: 'ungroup', group: 'modify', aliases: [], run: ungroup },
  { id: 'groupedit', group: 'modify', aliases: [], run: groupEdit },
  { id: 'hideobjects', group: 'view', aliases: [], run: hideObjects },
  { id: 'isolateobjects', group: 'view', aliases: [], run: isolateObjects },
  { id: 'unisolateobjects', group: 'view', aliases: [], run: unisolateObjects },
];
