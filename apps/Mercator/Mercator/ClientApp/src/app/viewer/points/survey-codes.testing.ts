import { signal } from '@angular/core';
import { METRIC_SCALE } from '@mintplayer/mercator-core';
import type { CodeKind } from '@mintplayer/mercator-survey';
import { vi } from 'vitest';
import type { CodeFeatureRow, CodeLibrary } from '../../codes/code-rows';
import type { PointRow } from './point-rows';
import { PointsHost } from './points-host';
import { SurveyCodesHost, type SurveyCodesPage } from './survey-codes-host';
import type { FeatureCodes } from './survey-codes.protocol';

// Code libraries, and a drawing whose points have codes, for the specs of the page's side.

export const codeRow = (code: string, kind: CodeKind = 'Line', more: Partial<CodeFeatureRow> = {}): CodeFeatureRow => ({
  code,
  name: code,
  kind,
  layer: null,
  color: null,
  lineWeight: null,
  lineStyle: null,
  symbol: null,
  symbolSize: null,
  ...more,
});

/** A library whose words are `s`, `e`, `c` and `b`; a code is a line, and with a dot before it a point. */
export const codeLibrary = (id: string, codes: string, more: Partial<CodeLibrary> = {}): CodeLibrary => ({
  id: `codelibraries/${id}`,
  name: id,
  starter: false,
  writing: 'Glued',
  features: codes.split(' ').map((code) => (code.startsWith('.') ? codeRow(code.slice(1), 'Point') : codeRow(code))),
  words: [
    { word: 's', action: 'Start' },
    { word: 'e', action: 'End' },
    { word: 'c', action: 'Close' },
    { word: 'b', action: 'ArcPoint' },
  ],
  ...more,
});

export const keptOf = ({ id, name, writing, features, words }: CodeLibrary, runs: FeatureCodes['runs'] = [1]): FeatureCodes => ({ library: id, name, writing, rows: features, words, runs });

/** Points of one survey, ten apart, with these codes. */
export const codedRows = (codes: string, more: Partial<PointRow> = { run: 1 }): PointRow[] =>
  codes.split(',').map((code, i) => ({ handle: (0x100 + i).toString(16).toUpperCase(), cell: null, owner: 'A', x: i * 10, y: 0, number: String(i + 1), code: code.trim(), height: null, layer: '0', ...more }));

export function codesHost(libraries: readonly CodeLibrary[]) {
  const held = signal(libraries);
  const source = {
    libraries: held,
    state: signal<'none' | 'loading' | 'ready' | 'failed'>('ready'),
    load: vi.fn(async () => undefined),
    add: vi.fn(async (id: string, rows: readonly CodeFeatureRow[]): Promise<string | null> => {
      held.update((all) => all.map((library) => (library.id === id ? { ...library, features: [...library.features, ...rows] } : library)));
      return null;
    }),
  };
  const styles = {
    refresh: vi.fn(async () => undefined),
    entry: vi.fn((key: string) => (key.startsWith('Style$') ? ({ key } as never) : undefined)),
    usesOf: vi.fn((items: readonly string[], builtIn: readonly string[] = []) => ({ builtIn, library: items.map((item) => ({ items: [item] }) as never) })),
  };
  const owner = signal<string | null>('A');
  const page = {
    send: vi.fn<SurveyCodesPage['send']>(),
    owner: () => owner(),
    mayEdit: vi.fn(() => true),
    currentStyle: () => [],
    pointLabels: () => ({ number: 'n', height: 'h', code: 'c' }),
    select: vi.fn<SurveyCodesPage['select']>(),
    redraw: vi.fn(),
    drawn: vi.fn<SurveyCodesPage['drawn']>(),
  };
  const points = new PointsHost({
    send: vi.fn(),
    mayEdit: () => true,
    change: vi.fn(),
    show: vi.fn(),
    select: vi.fn(),
    selection: () => new Set(),
    scale: () => METRIC_SCALE,
    pointLabels: () => ({ number: 'n', height: 'h', code: 'c' }),
    fieldOf: async () => null,
  });
  const host = new SurveyCodesHost(page, points, source, styles);
  const show = (put: readonly PointRow[], removed: readonly string[] = []): void => points.receive({ type: 'points', put: [...put], removed: [...removed], reading: null, failed: false });
  return { host, page, points, source, styles, owner, show };
}
