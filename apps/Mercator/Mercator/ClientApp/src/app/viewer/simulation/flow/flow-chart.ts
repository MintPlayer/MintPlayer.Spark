import { Flow, flowExits, FlowLink, FlowNode } from '@mintplayer/circuit-solver/flowchart';

// The flowchart of a chip without a model (docs/mercator_simulation_PRD.md D34), as the design keeps it: our own small JSON, not the
// editor's, so that a change of the drawing library doesn't change what is saved.

export interface FlowBlock {
  readonly id: string;
  readonly kind: string;
  readonly pin: string;
  readonly mode: string;
  readonly duration: string;
  readonly counter: string;
  readonly number: string;
  readonly frequency: string;
  readonly duty: string;
  readonly x: number;
  readonly y: number;
}

export interface FlowArrow {
  readonly from: string;
  readonly exit: string;
  readonly to: string;
}

export interface FlowChart {
  readonly blocks: readonly FlowBlock[];
  readonly arrows: readonly FlowArrow[];
}

export const FLOW_KINDS = ['start', 'set', 'wait', 'waitFor', 'decision', 'counter', 'loop', 'pwm', 'end'] as const;
export type FlowKindName = (typeof FLOW_KINDS)[number];

export const FLOW_SETTINGS = ['pin', 'mode', 'duration', 'counter', 'number', 'frequency', 'duty'] as const;
export type FlowSetting = (typeof FLOW_SETTINGS)[number];
export type FlowSettings = Readonly<Record<FlowSetting, string>>;

/** A chart comes from a file anyone may have written: bounded, so that opening one can't freeze the page. */
export const MAX_FLOW_BLOCKS = 500;
const MAX_ARROWS = 2000;
const MAX_TEXT = 500_000;
const MAX_FIELD = 64;
const MAX_PLACE = 100_000;

export const NO_SETTINGS: FlowSettings = { pin: '', mode: '', duration: '', counter: '', number: '', frequency: '', duty: '' };

export const EMPTY_CHART: FlowChart = { blocks: [{ id: 'start', kind: 'start', ...NO_SETTINGS, x: 0, y: 0 }], arrows: [] };

export const settingsOf = (from: Partial<Record<FlowSetting, unknown>>): FlowSettings =>
  Object.fromEntries(FLOW_SETTINGS.map((name) => [name, field(from[name])])) as FlowSettings;

export const isFlowKind = (kind: string): kind is FlowKindName => (FLOW_KINDS as readonly string[]).includes(kind);

const field = (value: unknown): string => (typeof value === 'string' ? value.slice(0, MAX_FIELD) : '');
const place = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(-MAX_PLACE, Math.min(MAX_PLACE, Math.round(value))) : 0;
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** Anything that isn't a chart gives the empty one; a block or arrow that makes no sense is left out. */
export function readChart(text: string): FlowChart {
  if (text.length > MAX_TEXT) return EMPTY_CHART;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return EMPTY_CHART;
  }
  const root = record(parsed);
  const rawBlocks = root?.['blocks'];
  const rawArrows = root?.['arrows'];
  if (!Array.isArray(rawBlocks) || !Array.isArray(rawArrows)) return EMPTY_CHART;

  const kinds = new Map<string, string>();
  const blocks: FlowBlock[] = [];
  for (const raw of rawBlocks.slice(0, MAX_FLOW_BLOCKS)) {
    const block = record(raw);
    const id = field(block?.['id']);
    const kind = field(block?.['kind']);
    if (block === null || id === '' || kinds.has(id) || !isFlowKind(kind)) continue;
    kinds.set(id, kind);
    blocks.push({ id, kind, ...settingsOf(block), x: place(block['x']), y: place(block['y']) });
  }

  const seen = new Set<string>();
  const arrows: FlowArrow[] = [];
  for (const raw of rawArrows.slice(0, MAX_ARROWS)) {
    const arrow = record(raw);
    const from = field(arrow?.['from']);
    const exit = field(arrow?.['exit']);
    const to = field(arrow?.['to']);
    const kind = kinds.get(from);
    const target = kinds.get(to);
    // Nothing leads into a start.
    if (kind === undefined || target === undefined || target === 'start' || !flowExits(kind).includes(exit)) continue;
    const key = JSON.stringify([from, exit, to]);
    if (seen.has(key)) continue;
    seen.add(key);
    arrows.push({ from, exit, to });
  }
  return { blocks, arrows };
}

/** Compact, in one order, so that the same chart is the same text. */
export function writeChart(chart: FlowChart): string {
  return JSON.stringify({
    blocks: chart.blocks.map((block) => ({
      id: block.id,
      kind: block.kind,
      ...Object.fromEntries(FLOW_SETTINGS.filter((name) => block[name] !== '').map((name) => [name, block[name]])),
      x: block.x,
      y: block.y,
    })),
    arrows: chart.arrows.map(({ from, exit, to }) => ({ from, exit, to })),
  });
}

/** The chart as the solver checks and runs it. */
export function flowOf(chart: FlowChart): Flow {
  const flow = new Flow();
  for (const block of chart.blocks) {
    flow.nodes.push(Object.assign(new FlowNode(block.id, block.kind), settingsOf(block)));
  }
  for (const { from, exit, to } of chart.arrows) flow.links.push(new FlowLink(from, exit, to));
  return flow;
}
