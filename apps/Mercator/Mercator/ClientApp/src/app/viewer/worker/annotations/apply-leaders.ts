import {
  arrowBlockEntities,
  arrowKindOf,
  buildLeader,
  buildMultiLeader,
  changeLeader,
  type AnnotColor,
  type LeaderChange,
  type LeaderResult,
  type LeaderStyle,
} from '@mintplayer/mercator-annotate';
import {
  Color,
  entryTarget,
  geometryOfMultiLeader,
  jsonEntries,
  jsonOf,
  Leader,
  leaderStyleAddCommand,
  leaderStyleReplaceCommand,
  MultiLeader,
  MultiLeaderStyle,
  newMultiLeaderStyle,
  pairsOf,
  rootRecordCommand,
  writeMultiLeader,
  type Command,
  type MultiLeaderGeometry,
  type MultiLeaderLook,
  type MultiLeaderRefs,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import type { LeaderOp, LeaderStyleOp } from '@mintplayer/mercator-snap';
import { HEAD_PLACE, hexOf, type StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { ensureBlocks } from './anonymous-blocks';
import { Work, type AnnotateContext } from './apply-annotate';

// Leaders as real MULTILEADERs (annotation PRD D29, M12): one entity with its style (ACAD_MLEADERSTYLE, made when the drawing has none), its context
// data and its arrow blocks, so another program opens it as one object. A change is one command: the text, the style, the landing, a line more or
// less, a tip or the content moved. A real MULTILEADER keeps what the file holds of its look when it changes; an old LEADER stays a LEADER.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

/** The XRecord in the root dictionary that names the style new leaders take. */
export const CURRENT_LEADER_STYLE = 'MERCATOR_LEADERSTYLE';
const STYLE_DICTIONARY = 'ACAD_MLEADERSTYLE';
const DEFAULT_STYLE = 'Standard';

const documentOf = (host: StylesHost) => host.view.builder.entities([]).document;
const colorOf = (color: AnnotColor): Color => (typeof color === 'number' ? Color.fromIndex(color) : Color.fromTrueColor(color.rgb));

/** What a record holds of a named object it points at (its name), by the reference's handle; null for none. */
function nameOfReference(host: StylesHost, value: unknown): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const handle = (value as { $h?: unknown }).$h;
  const record = typeof handle === 'string' ? host.view.builder.record(handle) : undefined;
  return record !== undefined && typeof record['name'] === 'string' ? record['name'] : null;
}

/** A style's object from its record: the numbers and flags the record holds, its references through the drawing's tables. */
function styleFromRecord(host: StylesHost, handle: string, record: RecordObject): MultiLeaderStyle {
  const document = documentOf(host);
  const style = new MultiLeaderStyle();
  const target = style as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith('$') || key === 'owner' || key === 'handle') continue;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') target[key] = value;
  }
  style.handle = Number.parseInt(handle, 16);
  const textStyle = nameOfReference(host, record['textStyle']);
  style.textStyle = textStyle === null ? null : document.textStyles.get(textStyle);
  const arrow = nameOfReference(host, record['arrowhead']);
  style.arrowhead = arrow === null ? null : document.blockRecords.get(arrow);
  return style;
}

/** The root dictionary's record as it stands: the edit layer's where a command changed it. */
const rootOf = (host: StylesHost): RecordObject | undefined => host.view.builder.record(host.view.rootHandle) ?? host.view.groupRecords.get(host.view.rootHandle);

interface StyleTable {
  readonly dictionary: [string, RecordObject] | null;
  readonly styles: Map<string, { handle: string; record: RecordObject }>;
}

/** The drawing's multileader styles by upper-case name, from its records as they stand. */
function styleTable(host: StylesHost): StyleTable {
  const { view } = host;
  const root = rootOf(host);
  const styles = new Map<string, { handle: string; record: RecordObject }>();
  if (root === undefined) return { dictionary: null, styles };
  const entry = pairsOf(root).find(([key]) => key === STYLE_DICTIONARY);
  const target = entry === undefined ? undefined : entryTarget(entry[1]);
  const dictionary = target === undefined ? undefined : view.builder.record(target);
  if (target === undefined || dictionary === undefined) return { dictionary: null, styles };
  for (const [key, item] of pairsOf(dictionary)) {
    const handle = entryTarget(item);
    const record = handle === undefined ? undefined : view.builder.record(handle);
    if (handle !== undefined && record !== undefined) styles.set(key, { handle, record });
  }
  return { dictionary: [target, dictionary], styles };
}

/** The XRecord that names the style new leaders take, as the records stand now: its handle and record, or null. */
function currentRecord(host: StylesHost): [string, RecordObject] | null {
  const root = rootOf(host);
  const entry = root === undefined ? undefined : pairsOf(root).find(([key]) => key === CURRENT_LEADER_STYLE);
  const handle = entry === undefined ? undefined : entryTarget(entry[1]);
  const record = handle === undefined ? undefined : host.view.builder.record(handle);
  return handle === undefined || record === undefined ? null : [handle, record];
}

/** The name of the style new leaders take: the one the drawing marks (the dialog's "current"), else Standard, else the first. */
export function currentLeaderStyleName(host: StylesHost): string | null {
  const found = currentRecord(host);
  const stored = found === null ? undefined : jsonOf(found[1]);
  const name = stored !== null && typeof stored === 'object' ? (stored as { current?: unknown }).current : undefined;
  const table = styleTable(host);
  if (typeof name === 'string' && table.styles.has(name.toUpperCase())) return table.styles.get(name.toUpperCase()) === undefined ? null : name;
  if (table.styles.has(DEFAULT_STYLE.toUpperCase())) return DEFAULT_STYLE;
  return [...table.styles.values()].map(({ record }) => (typeof record['name'] === 'string' ? record['name'] : null)).find((n) => n !== null) ?? null;
}

/** A style's values as the builder takes them, in drawing units. */
export function leaderStyleOfObject(host: StylesHost, style: MultiLeaderStyle): Partial<LeaderStyle> {
  return {
    arrow: style.arrowhead?.name ?? '',
    arrowSize: style.arrowheadSize,
    textHeight: style.textHeight,
    textStyle: style.textStyle?.name ?? 'Standard',
    textGap: style.landingGap,
    landing: style.enableLanding ? style.landingDistance : 0,
    spline: style.pathType === 2,
    frame: style.textFrame,
    attachment: style.textLeftAttachment,
  };
}

/** The drawing's multileader styles with their values in drawing units, for the page's forms (annotation PRD D29, M12). */
export function leaderStylesOf(host: StylesHost): { name: string; style: Partial<LeaderStyle> }[] {
  return [...styleTable(host).styles.values()].map(({ handle, record }) => ({ name: typeof record['name'] === 'string' ? record['name'] : handle, style: leaderStyleOfObject(host, styleFromRecord(host, handle, record)) }));
}

/** Writes a style's values into a style object. The arrow block and the text style are the drawing's own, by name. */
function applyValues(host: StylesHost, style: MultiLeaderStyle, values: Partial<LeaderStyle>): void {
  const document = documentOf(host);
  if (values.arrow !== undefined) style.arrowhead = values.arrow === '' ? null : document.blockRecords.get(values.arrow);
  if (values.arrowSize !== undefined) style.arrowheadSize = values.arrowSize;
  if (values.textHeight !== undefined) style.textHeight = values.textHeight;
  if (values.textStyle !== undefined) style.textStyle = document.textStyles.get(values.textStyle);
  if (values.textGap !== undefined) {
    style.landingGap = values.textGap;
    style.breakGapSize = values.textGap * 1.5;
  }
  if (values.landing !== undefined) {
    style.landingDistance = values.landing;
    style.enableLanding = values.landing > 0;
    style.enableDogleg = values.landing > 0;
  }
  if (values.spline !== undefined) style.pathType = values.spline ? 2 : 1;
  if (values.frame !== undefined) style.textFrame = values.frame;
  if (values.attachment !== undefined) {
    style.textLeftAttachment = values.attachment;
    style.textRightAttachment = values.attachment;
  }
  if (values.lineColor !== undefined) style.lineColor = colorOf(values.lineColor);
  if (values.textColor !== undefined) style.textColor = colorOf(values.textColor);
  if (values.lineWeight !== undefined) style.leaderLineWeight = values.lineWeight;
}

/** The records of a command that touches the head: new ones are placed in it, the others are loaded from it, so a save sends them. */
function placeInHead(host: StylesHost, command: Command, made: ReadonlySet<string>): void {
  for (const operation of command.operations) {
    if (operation.handle === undefined) continue;
    if (made.has(operation.handle)) host.view.saves.placed(operation.handle, HEAD_PLACE);
    else host.view.saves.loaded(operation.handle, HEAD_PLACE);
  }
}

/** The arrow blocks the drawing lacks, for an arrow name: the standard ones are made as the builder defines them. */
function ensureArrow(work: Work, name: string): void {
  if (name === '' || work.document.blockRecords.get(name) !== null) return;
  const entities = arrowBlockEntities(arrowKindOf(name));
  if (entities !== null) ensureBlocks(work, new Map([[name, entities]]));
}

/**
 * The style a new leader refers to: the current one of the drawing, or, in a drawing with none, one made from the leader's own style in the
 * same command. Returns its object (with its handle).
 */
function styleFor(work: Work, wanted: LeaderStyle): MultiLeaderStyle | null {
  const { host } = work;
  const table = styleTable(host);
  const name = currentLeaderStyleName(host);
  const found = name === null ? undefined : table.styles.get(name.toUpperCase());
  if (found !== undefined) return styleFromRecord(host, found.handle, found.record);
  const view = host.view;
  const root = rootOf(host);
  if (root === undefined) return null;
  const document = work.document;
  ensureArrow(work, wanted.arrow);
  const style = newMultiLeaderStyle(DEFAULT_STYLE, {
    arrowSize: wanted.arrowSize,
    textHeight: wanted.textHeight,
    landingGap: wanted.textGap,
    landingDistance: wanted.landing,
    spline: wanted.spline,
    arrow: wanted.arrow === '' ? null : document.blockRecords.get(wanted.arrow),
    textStyle: document.textStyles.get(wanted.textStyle) ?? document.textStyles.get(document.header.currentTextStyleName || 'Standard'),
  });
  const dictionaryHandle = view.seed.take();
  const styleHandle = view.seed.take();
  const command = leaderStyleAddCommand(work.request.name, [view.rootHandle, root], table.dictionary, dictionaryHandle, styleHandle, style);
  placeInHead(host, command, new Set([hexOf(styleHandle), hexOf(dictionaryHandle)]));
  host.prepare(command);
  work.join(command);
  return style;
}

/** How a new leader looks beyond where it is. */
function lookOf(style: LeaderStyle, g: MultiLeaderGeometry): MultiLeaderLook {
  const attachment = style.attachment ?? 1;
  return { lineColor: colorOf(style.lineColor), lineWeight: style.lineWeight, textColor: colorOf(style.textColor), leftAttachment: attachment, rightAttachment: attachment, alignment: (g.roots[0]?.direction[0] ?? 1) < 0 ? 2 : 0 };
}

/** A new leader: its arrow blocks, its style (made when the drawing has none), and the MULTILEADER itself. */
function create(work: Work, built: LeaderResult): void {
  const g = built.geometry;
  if (g === null) return;
  ensureBlocks(work, built.blocks);
  const document = work.document;
  const style = styleFor(work, built.style);
  const entity = new MultiLeader();
  const refs: MultiLeaderRefs = {
    style,
    textStyle: g.text?.styleName ? document.textStyles.get(g.text.styleName) : null,
    arrow: g.arrow === '' ? null : document.blockRecords.get(g.arrow),
    block: g.block === null ? null : document.blockRecords.get(g.block.name),
  };
  writeMultiLeader(entity, g, lookOf(built.style, g), refs);
  work.addEntities([entity]);
}

/** The look a real leader has now, which an edit keeps. */
const lookOfEntity = (entity: MultiLeader): MultiLeaderLook => ({
  lineColor: entity.lineColor,
  lineWeight: entity.leaderLineWeight,
  textColor: entity.textColor,
  leftAttachment: entity.textLeftAttachment,
  rightAttachment: entity.textRightAttachment,
  alignment: entity.textAlignment,
});

/** The change of a leader op, as the builder's change; null for an op that is not a change of one leader. */
function changeOf(op: LeaderOp, g: MultiLeaderGeometry): LeaderChange | null {
  switch (op.op) {
    case 'text':
      return { kind: 'text', text: op.text };
    case 'style':
      return { kind: 'style', style: op.style };
    case 'landing':
      return { kind: 'landing', distance: op.distance };
    case 'addArrow':
      return { kind: 'addLine', to: op.to };
    case 'removeArrow':
      return { kind: 'removeLine', near: op.near };
    case 'moveText':
      return { kind: 'moveText', to: op.to };
    case 'moveTip': {
      let index = 0;
      for (let root = 0; root < g.roots.length; root++) {
        for (let line = 0; line < g.roots[root].lines.length; line++) if (index++ === op.line) return { kind: 'moveTip', root, line, to: op.to };
      }
      return null;
    }
    default:
      return null;
  }
}

/** One selected multileader changed: its geometry through the builder's change, written back with the look it had. */
function changeEntity(work: Work, context: AnnotateContext, entity: MultiLeader, op: LeaderOp): boolean {
  const before = geometryOfMultiLeader(entity);
  const change = changeOf(op, before);
  if (change === null) return false;
  const after = changeLeader(before, change, context.annot);
  if (after === before) return false;
  const document = work.document;
  ensureArrow(work, after.arrow);
  const refs: MultiLeaderRefs = {
    style: entity.style,
    textStyle: entity.textStyle,
    arrow: after.arrow === '' ? null : document.blockRecords.get(after.arrow),
    block: entity.contextData.blockContent,
  };
  writeMultiLeader(entity, after, lookOfEntity(entity), refs, 'edit');
  return true;
}

/** The ops on the style table, as one command each: a new style, a style with other values, the one new leaders take. */
function styleCommands(work: Work, ops: readonly LeaderStyleOp[]): void {
  const { host } = work;
  const { view } = host;
  const root = rootOf(host);
  if (root === undefined) return;
  for (const op of ops) {
    const table = styleTable(host);
    if (op.op === 'current') {
      if (!table.styles.has(op.name.toUpperCase())) continue;
      const existing = currentRecord(host);
      const handle = view.seed.take();
      const command = rootRecordCommand(work.request.name, [view.rootHandle, root], existing, handle, CURRENT_LEADER_STYLE, jsonEntries({ current: op.name }));
      placeInHead(host, command, existing === null ? new Set([hexOf(handle)]) : new Set());
      host.prepare(command);
      work.join(command);
      continue;
    }
    const wanted = op.values;
    if (wanted.arrow !== undefined) ensureArrow(work, wanted.arrow);
    if (op.op === 'create') {
      if (table.styles.has(op.name.toUpperCase())) continue;
      const from = op.from === null ? undefined : table.styles.get(op.from.toUpperCase());
      const style = from === undefined ? newMultiLeaderStyle(op.name, { arrowSize: 2.5, textHeight: 2.5, landingGap: 1, landingDistance: 3, textStyle: work.document.textStyles.get(work.document.header.currentTextStyleName || 'Standard') }) : styleFromRecord(host, from.handle, from.record);
      style.name = op.name;
      applyValues(host, style, wanted);
      const dictionaryHandle = view.seed.take();
      const styleHandle = view.seed.take();
      const command = leaderStyleAddCommand(work.request.name, [view.rootHandle, root], table.dictionary, dictionaryHandle, styleHandle, style);
      placeInHead(host, command, new Set([hexOf(styleHandle), hexOf(dictionaryHandle)]));
      host.prepare(command);
      work.join(command);
    } else {
      const found = table.styles.get(op.name.toUpperCase());
      if (found === undefined) continue;
      const style = styleFromRecord(host, found.handle, found.record);
      applyValues(host, style, wanted);
      const command = leaderStyleReplaceCommand(work.request.name, [found.handle, found.record], style);
      placeInHead(host, command, new Set());
      host.prepare(command);
      work.join(command);
    }
  }
}

/**
 * Applies a leader op as one command. A new leader is a MULTILEADER (`create`, `createMulti`); the others change the selected leaders and
 * the style table. An old LEADER keeps its kind: of the ops, its arrow can be switched on or off by a `style` with an arrow.
 */
export async function applyLeader(host: StylesHost, request: ModifyRequest, op: LeaderOp, context: AnnotateContext): Promise<boolean> {
  const work = new Work(host, request, context);
  if (op.op === 'create' || op.op === 'createMulti') {
    create(work, op.op === 'create' ? buildLeader(op.input, context.annot) : buildMultiLeader(op.input, context.annot));
  } else if (op.op === 'styles') {
    styleCommands(work, op.ops);
  } else {
    const found = await host.readShapes(request.entities, true);
    const changed: { records: [string, RecordObject][]; entity: MultiLeader | Leader }[] = [];
    for (const { entity, records } of found) {
      if (entity instanceof MultiLeader) {
        if (changeEntity(work, context, entity, op)) changed.push({ records, entity });
      } else if (entity instanceof Leader && op.op === 'style' && op.style.arrow !== undefined) {
        entity.arrowHeadEnabled = op.style.arrow !== '_None';
        changed.push({ records, entity });
      }
    }
    if (changed.length > 0) {
      work.register();
      work.replace(changed);
    }
  }
  await work.finish();
  return true;
}
