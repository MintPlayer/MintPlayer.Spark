import type { SvgChannel, SvgClipTracks, SvgEasing, SvgEntityTrack, SvgKey } from './clip-frames';
import { frameTimes } from './image-export-plan';

// An animated SVG (docs/mercator_image_icon_export_PRD.md D18, S8): a still SVG made with one group per shape (`entityGroups`), and the clip's
// tracks written into it as SMIL, which plays alike in Chromium, Firefox and WebKit (S8's verdict). The structure is S8's: one nested group per
// transform, each applied from the rest pose; `animate` for colour, opacity and the path of a shape whose vertices move.
//
//   <g data-handle="1A">                      the shape's own group
//     <g><animateTransform type="translate"/>    the move, applied last
//       <g><animateTransform type="rotate"/>      the turn about the base point (values "angle bx by")
//         <g transform="translate(bx by)"><g><animateTransform type="scale"/><g transform="translate(-bx -by)">
//           <g><animate attributeName="opacity"/>   the shape's opacity
//             <path>…<animate attributeName="stroke"/><animate attributeName="d"/></path>

export interface SvgAnimationOptions {
  readonly durationS: number;
  readonly loops: boolean;
  /** The export's frame rate: a path that cannot be interpolated is written as a picture per frame at this rate. */
  readonly fps: number;
  /** The still SVG with only the vertex keys applied at time `t`, made by the same plot (`vertexSourceAt`). */
  vertexSvgAt?(t: number): Promise<string>;
}

export interface AnimatedSvg {
  readonly svg: string;
  /** The shapes whose vertex keys could not be written (their path changes shape between keys): they stand still. */
  readonly stillShapes: readonly string[];
}

/** Two decimals more than the pixels of any icon need; trailing zeros dropped. */
const num = (v: number): string => {
  const s = (Math.round(v * 10000) / 10000).toString();
  return s === '-0' ? '0' : s;
};
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ------------------------------------------------------------------------------------------------ the timeline of a track

/** The cubic Bezier of each easing: `keySplines` of one interval. The model's curves are quadratic; these are the closest the SMIL spline holds. */
const SPLINE: Readonly<Record<SvgEasing, string>> = {
  linear: '0 0 1 1',
  easeIn: '0.42 0 1 1',
  easeOut: '0 0 0.58 1',
  easeInOut: '0.42 0 0.58 1',
  step: '0 0 1 1',
};

/** A step jumps this long before the next key (S8): `calcMode="discrete"` would apply to the whole track. */
export const STEP_LEAD_S = 0.0001;

export interface Timeline {
  readonly times: readonly number[];
  readonly values: readonly string[];
  /** The easing from each time to the next: one fewer than the times. */
  readonly easings: readonly SvgEasing[];
}

/**
 * Keys as a timeline over the whole clip: it starts at 0 and ends at the clip's end (SMIL's `keyTimes` run 0 to 1), a key past the end is
 * cut, and a step is a duplicate key a tenth of a millisecond before the next.
 */
export function timelineOf<T>(keys: readonly SvgKey<T>[], durationS: number, text: (value: T) => string): Timeline {
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  const times: number[] = [];
  const values: string[] = [];
  const easings: SvgEasing[] = [];
  const push = (t: number, value: string, easing: SvgEasing): void => {
    times.push(t);
    values.push(value);
    easings.push(easing);
  };
  if (sorted.length === 0) return { times, values, easings };
  if (sorted[0].t > 0) push(0, text(sorted[0].value), 'linear');
  for (let i = 0; i < sorted.length; i++) {
    const key = sorted[i];
    if (key.t > durationS && times.length > 0) break;
    const at = Math.min(durationS, Math.max(0, key.t));
    const next = sorted[i + 1];
    if (key.easing === 'step' && next !== undefined && next.t > key.t) {
      push(at, text(key.value), 'linear');
      const lead = Math.min(durationS, Math.max(at, next.t - STEP_LEAD_S));
      if (lead > at) push(lead, text(key.value), 'linear');
    } else {
      push(at, text(key.value), key.easing);
    }
  }
  const last = sorted[sorted.length - 1];
  if (times[times.length - 1] < durationS) push(durationS, text(last.value), 'linear');
  easings.pop();
  return { times, values, easings };
}

/** One `animate` or `animateTransform` element over `timeline`. */
function animateEl(tag: 'animate' | 'animateTransform', attrs: string, timeline: Timeline, options: Pick<SvgAnimationOptions, 'durationS' | 'loops'>, discrete = false): string {
  const { times, values, easings } = timeline;
  if (times.length < 2 || !(options.durationS > 0)) return '';
  const keyTimes = times.map((t) => num(t / options.durationS)).join(';');
  const common = `${attrs} dur="${num(options.durationS)}s" repeatCount="${options.loops ? 'indefinite' : '1'}" fill="freeze" keyTimes="${keyTimes}" values="${values.map(esc).join(';')}"`;
  if (discrete) return `<${tag} ${common} calcMode="discrete"/>`;
  return `<${tag} ${common} calcMode="spline" keySplines="${easings.map((e) => SPLINE[e]).join(';')}"/>`;
}

// ------------------------------------------------------------------------------------------------ finding a shape's group

const TAG = /<g[\s>]|<\/g>/g;

/** The extent of the group that opens at `open` (the index of its `<g`): where its content starts, and where it ends (after `</g>`). */
function groupAt(svg: string, open: number): { contentStart: number; contentEnd: number; end: number } | null {
  const tagEnd = svg.indexOf('>', open);
  if (tagEnd < 0) return null;
  TAG.lastIndex = tagEnd + 1;
  let depth = 1;
  for (let m = TAG.exec(svg); m !== null; m = TAG.exec(svg)) {
    depth += m[0] === '</g>' ? -1 : 1;
    if (depth === 0) return { contentStart: tagEnd + 1, contentEnd: m.index, end: m.index + 4 };
  }
  return null;
}

/** The group of the shape with this handle, or null when it drew nothing. */
export function entityGroupOf(svg: string, handle: string): { open: number; contentStart: number; contentEnd: number; end: number } | null {
  const open = svg.indexOf(`<g data-handle="${handle}">`);
  if (open < 0) return null;
  const group = groupAt(svg, open);
  return group === null ? null : { open, ...group };
}

// ------------------------------------------------------------------------------------------------ one shape

const PATH = /<path ([^>]*?)\/>/g;
const HEX = /^#[0-9a-f]{6}$/;

const attrOf = (attrs: string, name: string): string | null => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;

/** What one `<path>` of a shape's content gets inside it: its colour and its shape. */
type PathExtras = (index: number, attrs: string) => string;

function injectIntoPaths(content: string, extras: PathExtras): string {
  let index = 0;
  const withPaths = content.replace(PATH, (whole, attrs: string) => {
    const extra = extras(index++, attrs);
    return extra === '' ? whole : `<path ${attrs}>${extra}</path>`;
  });
  return withPaths;
}

/** A glyph is a `<text>` with its own fill: the colour animates there too. */
function injectIntoText(content: string, extra: (attrs: string) => string): string {
  return content.replace(/<text ([^>]*)>([\s\S]*?)<\/text>/g, (whole, attrs: string, body: string) => {
    const added = extra(attrs);
    return added === '' ? whole : `<text ${attrs}>${body}${added}</text>`;
  });
}

function channelWrap(content: string, channel: SvgChannel, options: SvgAnimationOptions): string {
  switch (channel.kind) {
    case 'move': {
      const el = animateEl('animateTransform', 'attributeName="transform" type="translate"', timelineOf(channel.keys, options.durationS, (v) => `${num(v[0])} ${num(v[1])}`), options);
      return el === '' ? content : `<g>${el}${content}</g>`;
    }
    case 'rotate': {
      const [bx, by] = channel.base;
      const el = animateEl('animateTransform', 'attributeName="transform" type="rotate"', timelineOf(channel.keys, options.durationS, (v) => `${num(v)} ${num(bx)} ${num(by)}`), options);
      return el === '' ? content : `<g>${el}${content}</g>`;
    }
    case 'scale': {
      const [bx, by] = channel.base;
      const el = animateEl('animateTransform', 'attributeName="transform" type="scale"', timelineOf(channel.keys, options.durationS, (v) => num(v)), options);
      return el === '' ? content : `<g transform="translate(${num(bx)} ${num(by)})"><g>${el}<g transform="translate(${num(-bx)} ${num(-by)})">${content}</g></g></g>`;
    }
    case 'opacity': {
      const el = animateEl('animate', 'attributeName="opacity"', timelineOf(channel.keys, options.durationS, num), options);
      return el === '' ? content : `<g>${el}${content}</g>`;
    }
    case 'colour':
      return content;
  }
}

/** The command letters of a path: what must stay the same between two keys for the path to interpolate. */
const skeletonOf = (d: string): string => d.replace(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi, '').replace(/[\s,]+/g, '');

function pathsOf(content: string): string[] {
  return [...content.matchAll(PATH)].map((m) => attrOf(m[1], 'd')).filter((d): d is string => d !== null);
}

interface VertexResult {
  readonly values: readonly (readonly string[])[];
  readonly timeline: Timeline;
  readonly discrete: boolean;
}

/** The path of each `<path>` of a shape over time, or null when the shape's paths cannot be followed. */
async function vertexPaths(track: SvgEntityTrack, options: SvgAnimationOptions): Promise<VertexResult | null> {
  if (track.vertex === null || options.vertexSvgAt === undefined) return null;
  const sampleAt = async (times: readonly number[]): Promise<string[][] | null> => {
    const lists: string[][] = [];
    for (const t of times) {
      const svg = await options.vertexSvgAt!(t);
      const group = entityGroupOf(svg, track.handle);
      if (group === null) return null;
      lists.push(pathsOf(svg.slice(group.contentStart, group.contentEnd)));
    }
    return lists;
  };
  const sameShape = (lists: readonly (readonly string[])[]): boolean =>
    lists.length > 0 && lists[0].length > 0 && lists.every((list) => list.length === lists[0].length && list.every((d, i) => skeletonOf(d) === skeletonOf(lists[0][i])));
  const noArcs = (list: readonly string[]): boolean => list.every((d) => !/[Aa]/.test(d));

  if (track.vertex.sharedTimes !== null) {
    // The keys' own times and easings: the path follows them exactly, as long as its commands hold and it has no arc (an arc's radius and
    // flags do not interpolate with the points).
    const keys: SvgKey<number>[] = track.vertex.sharedTimes.map((t, i) => ({ t, value: i, easing: track.vertex!.easings[i] ?? 'linear' }));
    const timeline = timelineOf(keys, options.durationS, (i) => String(i));
    const lists = await sampleAt(timeline.times);
    if (lists !== null && sameShape(lists) && lists.every(noArcs)) {
      return { values: lists, timeline, discrete: false };
    }
  }
  // Sampled: a picture of the path per frame, shown in turn.
  const times = frameTimes(options.durationS, options.fps, options.loops);
  const lists = await sampleAt(times);
  if (lists === null || !sameShape(lists)) return null;
  const timeline: Timeline = { times, values: times.map(String), easings: [] };
  return { values: lists, timeline, discrete: true };
}

async function animateShape(content: string, track: SvgEntityTrack, options: SvgAnimationOptions): Promise<{ content: string; still: boolean }> {
  let still = false;
  const colour = track.channels.find((c): c is Extract<SvgChannel, { kind: 'colour' }> => c.kind === 'colour');
  const colourTimeline = colour === undefined ? null : timelineOf(colour.keys, options.durationS, (v) => v);
  const colourEl = (name: 'stroke' | 'fill', attrs: string): string => {
    const current = attrOf(attrs, name);
    if (colourTimeline === null || current === null || !HEX.test(current)) return '';
    return animateEl('animate', `attributeName="${name}"`, colourTimeline, options);
  };

  let vertex: VertexResult | null = null;
  if (track.vertex !== null) {
    vertex = await vertexPaths(track, options);
    still = vertex === null;
  }
  const dEl = (index: number): string => {
    if (vertex === null) return '';
    const { values, timeline, discrete } = vertex;
    const perTime: Timeline = discrete ? { times: timeline.times, values: values.map((list) => list[index]), easings: [] } : { ...timeline, values: values.map((list) => list[index]) };
    if (discrete) {
      // A discrete animation shows value i from the i-th share of the clip on: key times 0, 1/n, 2/n.
      const n = perTime.values.length;
      const keyTimes = perTime.values.map((_, i) => num(i / n)).join(';');
      return `<animate attributeName="d" dur="${num(options.durationS)}s" repeatCount="${options.loops ? 'indefinite' : '1'}" fill="freeze" keyTimes="${keyTimes}" values="${perTime.values.map(esc).join(';')}" calcMode="discrete"/>`;
    }
    return animateEl('animate', 'attributeName="d"', perTime, options);
  };

  let out = injectIntoPaths(content, (index, attrs) => colourEl('stroke', attrs) + colourEl('fill', attrs) + dEl(index));
  out = injectIntoText(out, (attrs) => colourEl('fill', attrs));
  // The opacity first (innermost), then scale, turn and move in the order the evaluation applies them.
  const opacity = track.channels.find((c) => c.kind === 'opacity');
  if (opacity !== undefined) out = channelWrap(out, opacity, options);
  for (const kind of ['scale', 'rotate', 'move'] as const) {
    for (const channel of track.channels) if (channel.kind === kind) out = channelWrap(out, channel, options);
  }
  return { content: out, still };
}

// ------------------------------------------------------------------------------------------------ the whole drawing

/** Writes the clip's tracks into a still SVG made with `entityGroups`. */
export async function animateSvg(svg: string, tracks: SvgClipTracks, options: SvgAnimationOptions): Promise<AnimatedSvg> {
  let out = svg;
  const stillShapes: string[] = [];
  for (const track of tracks.entities) {
    const group = entityGroupOf(out, track.handle);
    if (group === null) continue;
    const content = out.slice(group.contentStart, group.contentEnd);
    const animated = await animateShape(content, track, options);
    if (animated.still) stillShapes.push(track.handle);
    out = out.slice(0, group.contentStart) + animated.content + out.slice(group.contentEnd);
  }
  for (const layer of tracks.layers) {
    const el = animateEl('animate', 'attributeName="opacity"', timelineOf(layer.opacity, options.durationS, num), options);
    if (el === '') continue;
    const open = new RegExp(`(<g id="layer-\\d+" data-layer="${esc(layer.layer).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">)`, 'g');
    out = out.replace(open, `$1${el}`);
  }
  return { svg: out, stillShapes };
}
