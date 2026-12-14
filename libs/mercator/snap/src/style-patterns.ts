import {
  HatchPattern,
  jsonEntries,
  jsonOf,
  readKeyValues,
  rootRecord,
  rootRecordCommand,
  STYLE_APP,
  writeKeyValues,
  XY,
  type Command,
  type Hatch,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import type { PlanePattern } from './properties';
import { patternPlan, patternPlanLines, scaledFamilies, styleUnits, type PatternLineFamily, type PatternPlan, type StyleDisplay, type StyleDrawingData, type StyleItem, type StyleSize, type StyleSource } from './styles-library';

// The style drawings' patterns a drawing uses (docs/mercator_library_update_PRD.md D19). A symbol has its block and a line style
// its linetype, which say where they came from; a pattern has neither in DXF: its lines are in each HATCH. So the drawing keeps a
// list of them in its root dictionary, as it keeps the codes of its surveys, and a plane names its pattern. The list is the head's,
// so it is there as soon as the drawing opens, and it travels with a DWG or a DXF.

/** The name of the XRecord. */
export const PATTERNS_RECORD = 'MERCATOR_PATTERNS';

/** A pattern the drawing uses: its name there, the item it is a copy of, and its lines. */
export interface DrawingPattern extends StyleSource {
  readonly name: string;
  readonly group: string;
  readonly item: string;
  readonly size: StyleSize;
  readonly display: StyleDisplay;
  /** The tile and its lines, in the item's own units: millimetres on paper for a print-size one. */
  readonly width: number;
  readonly height: number;
  readonly families: readonly PatternLineFamily[];
}

/** The scale at which an item's plan is in the item's own units, print size or not. */
const OWN_UNITS = 1000;

/** What the drawing keeps of a pattern item it uses as `name`. */
export function drawingPattern(item: StyleItem, drawing: StyleDrawingData, name: string): DrawingPattern {
  const { width, height, families } = patternPlan(item, OWN_UNITS, name);
  return { name, source: drawing.id, layer: item.layer, version: drawing.version, group: item.group, item: item.name, size: item.size, display: item.display, width, height, families };
}

/** The plan of a kept pattern in drawing units at 1:`scale`, as `patternPlan` gives an item's: a plane drawn now has the lines of the ones before it. */
export function planOfDrawingPattern(pattern: DrawingPattern, scale: number): PatternPlan {
  const k = styleUnits(pattern.size, scale);
  return {
    name: pattern.name,
    size: pattern.size,
    display: pattern.display,
    width: pattern.width * k,
    height: pattern.height * k,
    families: scaledFamilies(pattern.families, k),
    chords: 0,
    skipped: 0,
    approximate: false,
  };
}

/** The patterns the drawing keeps. */
export function drawingPatterns(records: Iterable<readonly [string, RecordObject]>, root: string): DrawingPattern[] {
  const found = rootRecord(records, root, PATTERNS_RECORD);
  const value = found === null ? undefined : jsonOf(found[1]);
  return Array.isArray(value) ? value.filter(isPattern) : [];
}

const TEXTS: readonly (keyof DrawingPattern)[] = ['name', 'source', 'layer', 'version', 'group', 'item'];
const isPair = (value: unknown): boolean => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

// Another program may have changed the record: what it holds is taken only when it can be read with.
function isPattern(value: unknown): value is DrawingPattern {
  if (value === null || typeof value !== 'object') return false;
  const own = value as { [member in keyof DrawingPattern]?: unknown };
  return (
    TEXTS.every((member) => typeof own[member] === 'string') &&
    (own.size === 'world' || own.size === 'print') &&
    (own.display === 'printed' || own.display === 'fixed' || own.display === 'printedMin') &&
    Number.isFinite(own.width) &&
    Number.isFinite(own.height) &&
    Array.isArray(own.families) &&
    own.families.every((family: unknown) => {
      const { angle, origin, offset, dashes } = (family ?? {}) as { [member in keyof PatternLineFamily]?: unknown };
      return Number.isFinite(angle) && isPair(origin) && isPair(offset) && Array.isArray(dashes) && dashes.every(Number.isFinite);
    })
  );
}

/** The command that keeps these patterns in the drawing; null when it has just these. `handle` is for a drawing that keeps none yet. */
export function drawingPatternsCommand(name: string, records: Iterable<readonly [string, RecordObject]>, root: readonly [string, RecordObject], handle: () => number, patterns: readonly DrawingPattern[]): Command | null {
  const existing = rootRecord(records, root[0], PATTERNS_RECORD);
  if (existing === null ? patterns.length === 0 : JSON.stringify(jsonOf(existing[1])) === JSON.stringify(patterns)) return null;
  return rootRecordCommand(name, root, existing, existing === null ? handle() : 0, PATTERNS_RECORD, jsonEntries(patterns));
}

/** A kept pattern as a plane takes it (`PropertyTables.pattern`). */
export const planePatternOf = (pattern: DrawingPattern, printScale: number, scale: number, angle: number): PlanePattern => ({
  lines: patternPlanLines(planOfDrawingPattern(pattern, printScale), scale, angle),
  size: pattern.size,
  display: pattern.display,
});

/**
 * Draws a plane again in a pattern that changed (D19): its own scale and angle stay, and so does its place. A plane that was moved
 * took its pattern along, so the lines are moved as far as `before`'s are from where that pattern has them.
 */
export function redrawPlane(hatch: Hatch, pattern: DrawingPattern, before: DrawingPattern | null, printScale: number): void {
  const marks = readKeyValues(hatch, STYLE_APP);
  const drawnAt = marks.get('printScale');
  const [scale, angle] = [hatch.patternScale || 1, hatch.patternAngle];
  const [line] = hatch.pattern.lines;
  const [first] = before === null ? [] : planePatternOf(before, typeof drawnAt === 'number' ? drawnAt : printScale, scale, angle).lines;
  const moved = line === undefined || first === undefined ? [0, 0] : [line.basePoint.x - first.basePoint.x, line.basePoint.y - first.basePoint.y];
  const { lines, size, display } = planePatternOf(pattern, printScale, scale, angle);
  for (const made of lines) made.basePoint = new XY(made.basePoint.x + moved[0], made.basePoint.y + moved[1]);
  hatch.pattern = new HatchPattern(pattern.name);
  hatch.pattern.lines.push(...lines);
  writeKeyValues(hatch, STYLE_APP, new Map([...marks, ['printScale', printScale], ['size', size], ['display', display]]));
}

/**
 * The lines of a plane as its pattern has them, in drawing units: its own scale and angle taken out (`patternPlanLines` the other
 * way). It is all there is to compare a plane with that was drawn before the drawing kept its patterns.
 */
export function familiesOfPlane(hatch: Hatch): PatternLineFamily[] {
  const scale = hatch.patternScale || 1;
  const [cos, sin] = [Math.cos(-hatch.patternAngle), Math.sin(-hatch.patternAngle)];
  return hatch.pattern.lines.map((line) => {
    const [along, across] = [Math.cos(line.angle), Math.sin(line.angle)];
    const { basePoint, offset } = line;
    const origin: Vec2 = [(basePoint.x * cos - basePoint.y * sin) / scale, (basePoint.x * sin + basePoint.y * cos) / scale];
    return {
      angle: line.angle - hatch.patternAngle,
      origin,
      offset: [(offset.x * along + offset.y * across) / scale, (offset.y * along - offset.x * across) / scale],
      dashes: line.dashLengths.map((dash) => dash / scale),
    };
  });
}
