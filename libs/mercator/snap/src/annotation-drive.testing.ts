import type { RichTextInput, TextEngine, TextLayout } from '@mintplayer/mercator-text';
import { defaultDimStyle, type AnnotContext, type DimStyle } from '@mintplayer/mercator-annotate';
import { expect } from 'vitest';
import type { AnnotationSpace } from './annotation-space';
import { settle } from './command-drive.testing';
import { CommandSession, type CommandHost, type CommandRun, type Modification } from './command-session';
import type { AnnotationHost, AnnotateOp } from './dimension-ops';
import type { MeasureContext } from './measure-tool';
import { SelectionSet } from './selection';

// Shared by the tests of the dimension, leader and table commands: a command driven as the page drives it, with an annotation
// host the test fills, and a text engine in which every character is 0.6 text heights wide.

export const fakeEngine: TextEngine = {
  line: () => {
    throw new Error('not used');
  },
  rich: (input: RichTextInput): TextLayout => {
    const width = input.value.length * input.height * 0.6;
    return { glyphs: [], rules: [], box: [0, 0, width, input.height], width, height: input.height, lines: 1 };
  },
};

export const fakeContext = (): AnnotContext => ({
  text: fakeEngine,
  textStyle: (name) => ({ name, height: 0, info: { font: { name: 'arial.ttf' }, width: 1, oblique: 0, backward: false, upsideDown: false } }),
  hasBlock: () => false,
});

/** A style in mm on paper at 1:500: text and arrows 2.5 mm, so 1.25 m in a drawing in metres. */
export const planStyle = (extra: Partial<DimStyle> = {}): DimStyle => ({
  ...defaultDimStyle,
  name: 'Plan',
  dimscale: 500,
  dimtxt: 0.0025,
  dimasz: 0.0025,
  dimgap: 0.0006,
  dimexo: 0.001,
  dimexe: 0.0015,
  dimdli: 0.007,
  dimdec: 2,
  dimtad: 1,
  dimzin: 0,
  dimblk: '',
  dimtih: false,
  dimtoh: false,
  ...extra,
});

export interface Driven {
  readonly modified: { readonly name: string; readonly entities: readonly { handle: string; cell: number | null }[]; readonly change: Modification }[];
  readonly said: string[];
  readonly asked: string[];
  readonly dialogs: { readonly dialog: string; readonly data: unknown }[];
  readonly session: CommandSession;
}

export interface DriveSetup {
  readonly host?: Partial<AnnotationHost>;
  readonly scale?: number | null;
  /** Where the command is drawn: a sheet or model space (model space where not given). */
  readonly space?: AnnotationSpace | null;
  /** Clicks the selection makes before the command runs: the world point and the context to click in. */
  readonly select?: readonly [readonly [number, number], MeasureContext][];
}

/** The ops a modification carries, for the tests that only look at what was asked of the worker. */
export const annotateOf = (change: Modification): AnnotateOp => {
  if (change.kind !== 'annotate') throw new Error(`not an annotate change: ${change.kind}`);
  return change.annotate;
};

export async function driveAnnotation(run: CommandRun, steps: ((s: CommandSession) => unknown)[], setup: DriveSetup = {}): Promise<Driven> {
  const modified: Driven['modified'][number][] = [];
  const said: string[] = [];
  const asked: string[] = [];
  const dialogs: Driven['dialogs'][number][] = [];
  const annotation: AnnotationHost = {
    context: () => fakeContext(),
    dimStyles: () => [{ name: 'Plan', style: planStyle(), uses: 0 }],
    currentDimStyle: () => 'Plan',
    shapes: { shape: () => undefined },
    unitsPerMetre: () => 1,
    ...setup.host,
  };
  const selection = new SelectionSet();
  for (const [at, context] of setup.select ?? []) selection.click([at[0], at[1]], context, 'add');
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push({ name, entities, change }),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection,
    say: (message) => said.push(message),
    apply: () => undefined,
    drawingScale: () => (setup.scale === undefined ? 500 : setup.scale),
    annotation: () => annotation,
    ...(setup.space === undefined ? {} : { annotationSpace: () => setup.space ?? null }),
  };
  const session = new CommandSession('test', run, host);
  for (const step of steps) {
    await settle();
    if (session.request !== null) {
      asked.push(session.request.prompt);
      if (session.request.kind === 'dialog') dialogs.push({ dialog: session.request.dialog ?? session.request.prompt, data: session.request.data });
    }
    step(session);
  }
  await session.ended;
  expect(session.done).toBe(true);
  return { modified, said, asked, dialogs, session };
}
