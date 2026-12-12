import type { BlockRecord, Command, Entity, RecordObject } from '@mintplayer/mercator-cad';
import {
  exportLin,
  exportPat,
  importPythagorasLib,
  importStyleFile,
  layoutSeeds,
  shapesBox,
  styleItemCommand,
  styleItems,
  styleSettingsCommand,
  type StyleDrawingData,
  type StyleItemHost,
  type StyleItemSeed,
  type StyleLayerSettings,
} from '@mintplayer/mercator-snap';
import { settingsOf, styleRowOf } from './style-worker';
import type { StyleLayerRefusal, StyleOp, StyleResult } from './style-protocol';

// What the worker does for a style drawing's requests (docs/mercator_styles_symbols_PRD.md D5, D23, M3, M14), apart from the
// worker's state: the worker gives an environment, this module decides what each request means. Every change is ONE
// command, so one undo takes back a whole imported file.

/** A part of a command: what `styleItemCommand` made. The worker places the head's records and the entities' apart. */
export type StylePart = Command & { readonly layerHandle: string; readonly headOperations: number; readonly entities: Entity[] };

/** What the worker offers a style operation. */
export interface StyleEnv {
  /** The style drawing's name: the group of its items (D23). */
  readonly name: string;
  /** The items' data: the layers, and every shape of the cells and the edit layers. */
  drawing(): Promise<StyleDrawingData>;
  /** The layer table, its template layer and the APPID table as they stand now; null when the head lacks the layer table. */
  host(): StyleItemHost | null;
  /** The model-space block record, which an imported item's shapes go into. */
  modelSpace(): BlockRecord | null;
  /** A layer's record by its handle, and the application ids' names. */
  layerRecord(handle: string): RecordObject | undefined;
  appIds(): ReadonlyMap<string, string>;
  /** Applies the parts as one undoable command, and sends the edit's answer. */
  commit(name: string, parts: readonly StylePart[]): Promise<void>;
}

const INVALID_NAME = /[<>/\\":;?*|,=`]/g;

/** The host after a part: its tables are the part's last puts, so the next layer sees this one's name. */
function advance(host: StyleItemHost, part: StylePart): StyleItemHost {
  const last = (handle: string, fallback: RecordObject): RecordObject => {
    let record = fallback;
    for (const operation of part.operations) if (operation.op === 'put' && operation.handle === handle) record = operation.record;
    return record;
  };
  const appIds = new Map(host.appIds);
  for (const operation of part.operations) if (operation.op === 'put' && operation.record.$t === 'AppId' && typeof operation.record['name'] === 'string') appIds.set(operation.handle, operation.record['name']);
  return {
    ...host,
    layersTable: [host.layersTable[0], last(host.layersTable[0], host.layersTable[1])],
    appIdTable: host.appIdTable === undefined ? undefined : [host.appIdTable[0], last(host.appIdTable[0], host.appIdTable[1])],
    appIds,
  };
}

/** An imported item's part: its name made usable (a character a layer cannot have is replaced, a taken name gets a suffix). */
function importedPart(command: string, seed: StyleItemSeed, host: StyleItemHost, owner: BlockRecord): StylePart | null {
  const settings: StyleLayerSettings = { kind: seed.kind, size: seed.size, display: seed.display, rotatable: seed.rotatable, north: seed.north };
  const base = seed.name.replace(INVALID_NAME, '_').trim().slice(0, 250);
  for (let n = 1; n <= 99; n++) {
    const made = styleItemCommand(command, n === 1 ? base : `${base}_${n}`, settings, host, seed.shapes, owner);
    if (!('refused' in made)) return made;
    if (made.refused !== 'duplicate') return null;
  }
  return null;
}

/** Runs one request. A refusal is part of the answer; only a drawing the worker cannot edit throws. */
export async function runStyleOp(env: StyleEnv, op: StyleOp): Promise<StyleResult> {
  switch (op.op) {
    case 'items': {
      const data = await env.drawing();
      return { op: 'items', name: env.name, rows: styleItems(data).map(styleRowOf) };
    }
    case 'addLayer': {
      const host = env.host();
      if (host === null) return { op: 'addLayer', refused: 'invalid' };
      const made = styleItemCommand('-LAYER', op.name.trim(), op.settings, host);
      if ('refused' in made) return { op: 'addLayer', refused: made.refused satisfies StyleLayerRefusal };
      await env.commit('-LAYER', [made]);
      return { op: 'addLayer', refused: null };
    }
    case 'setSettings': {
      const record = env.layerRecord(op.layer);
      if (record === undefined || settingsOf(record, env.appIds()) === null) return { op: 'setSettings', ok: false };
      const command = styleSettingsCommand('styleSettings', op.layer, record, op.settings, env.appIds());
      await env.commit('styleSettings', [{ ...command, layerHandle: op.layer, headOperations: command.operations.length, entities: [] }]);
      return { op: 'setSettings', ok: true };
    }
    case 'importFile': {
      const imported = op.format === 'lib' ? importPythagorasLib(op.bytes) : importStyleFile(op.text, op.format);
      const commandName = op.format === 'lib' ? 'importLib' : op.format === 'lin' ? 'importLin' : 'importPat';
      // Laid out in rows beside what the drawing holds: a file draws each item round its own origin.
      const seeds = layoutSeeds(imported.seeds, imported.seeds.length === 0 ? null : shapesBox((await env.drawing()).shapes));
      let host = env.host();
      const owner = env.modelSpace();
      const parts: StylePart[] = [];
      let refused = imported.refused.length;
      if (host !== null && owner !== null) {
        for (const seed of seeds) {
          const part = importedPart(commandName, seed, host, owner);
          if (part === null) {
            refused++;
            continue;
          }
          parts.push(part);
          host = advance(host, part);
        }
      }
      if (parts.length > 0) await env.commit(commandName, parts);
      return { op: 'importFile', added: parts.length, unreadable: imported.errors.length, refused, dropped: imported.dropped };
    }
    case 'exportFile': {
      const data = await env.drawing();
      const { text, count } = op.format === 'lin' ? exportLin(data) : exportPat(data);
      return { op: 'exportFile', format: op.format, text, count };
    }
  }
}
