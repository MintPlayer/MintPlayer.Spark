import { GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { isPoint, type CommandOption } from './command-session';
import type { ModifyCommand } from './modify-commands';
import { STALE_NODES_PROPERTY } from './nodes';

// The node commands (docs/mercator_PRD.md D11, §5.42): they change which vertices share a node, never where a vertex is.

const ALL: CommandOption = { key: 'all', alias: 'A' };

/**
 * DETACH: vertices of the selection are picked and freed, one pick after another; Enter at once frees every vertex of
 * the selection, and Enter after picks ends.
 */
const detach: ModifyCommand['run'] = async (io) => {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const points: Vec2[] = [];
  for (;;) {
    const answer = await io.point({ prompt: 'detachVertex', indicates: true, options: [ALL], enter: true });
    if (isPoint(answer)) {
      points.push(answer);
      continue;
    }
    // Enter, or `All`: with nothing picked every vertex goes; after picks, Enter ends them.
    if (answer !== null || points.length === 0) io.modify('detach', entities, { kind: 'node', op: { op: 'detach', points: null } });
    else io.modify('detach', entities, { kind: 'node', op: { op: 'detach', points } });
    return;
  }
};

/** LINKVERTICES (Link coincident vertices): within the selection, vertices at one point share a node. */
const linkVertices: ModifyCommand['run'] = async (io) => {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) io.modify('linkVertices', entities, { kind: 'node', op: { op: 'linkVertices', tolerance: GEOMETRY_TOLERANCE } });
};

const YES: CommandOption = { key: 'yes', alias: 'Y' };
const NO: CommandOption = { key: 'no', alias: 'N' };

/**
 * DETACHALL: every vertex of the selection is freed. With nothing selected it is the whole drawing's, after a
 * confirmation that defaults to No (D11): the worker goes through every cell.
 */
const detachAll: ModifyCommand['run'] = async (io) => {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) {
    io.modify('detachAll', entities, { kind: 'node', op: { op: 'detachAll' } });
    return;
  }
  const answer = await io.choice({ prompt: 'detachAllDrawing', options: [YES, NO], default: 'no' });
  if (answer === 'yes') io.modify('detachAll', [], { kind: 'node', op: { op: 'detachAll', drawing: true } });
};

/** CHECKNODES: selects the entities with a vertex that no longer sits on its node, which another CAD moved. */
const checkNodes: ModifyCommand['run'] = async (io) => {
  const found = await io.quickSelect({ query: { type: null, property: STALE_NODES_PROPERTY, operator: 'equals', value: '' }, mode: 'replace' });
  io.say(found === 0 ? 'nodesSettled' : 'nodesStale');
};

/**
 * The node commands: the first three change links, CHECKNODES only selects. Each is typed by its id (the registry
 * ignores case), so none needs an alias.
 */
export const NODE_COMMANDS: readonly ModifyCommand[] = [
  { id: 'detach', group: 'modify', aliases: [], run: detach },
  { id: 'linkVertices', group: 'modify', aliases: [], run: linkVertices },
  { id: 'detachAll', group: 'modify', aliases: [], run: detachAll },
  { id: 'checkNodes', group: 'edit', aliases: [], run: checkNodes },
];
