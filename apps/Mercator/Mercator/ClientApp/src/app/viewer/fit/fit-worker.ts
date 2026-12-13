import { pointsAmong } from '@mintplayer/mercator-cad';
import { pairByNumber } from '@mintplayer/mercator-survey';
import { readClipboard } from '../clipboard-store';
import type { StylesHost } from '../styles/styles-host';
import type { ClipboardPoint, FitViewRequest } from './fit.protocol';

// What the forms of FITPOINTS and paste special ask of the worker (docs/mercator_surveying_PRD.md D21, D31): the points of the
// shapes and of the clipboard, and the points of the drawing that have the same numbers. The numbers of the whole drawing count,
// so its points are read first.

/** The pairs the numbers give among the chosen shapes and the rest of the drawing. */
export async function fitCandidates(host: StylesHost, request: Extract<FitViewRequest, { type: 'fitCandidates' }>): Promise<void> {
  const { view } = host;
  await view.points.read();
  const { index } = view.points;
  const chosen = new Set(request.entities.map(({ handle }) => handle));
  const from = request.entities.flatMap(({ handle }) => index.get(handle) ?? []).filter((point) => point.number !== '');
  // A point of the drawing, not among the shapes, with the number of one of theirs.
  const to = [...new Set(from.map((point) => point.number))].flatMap((number) => index.byNumber(number).filter((point) => !chosen.has(point.handle)));
  const { pairs, ambiguous } = pairByNumber(from, to);
  host.post({ type: 'fitCandidates', seq: request.seq, candidates: { pairs, ambiguous, points: from.length } });
}

/** The clipboard's survey points and the drawing's points that have their numbers. */
export async function pasteInfo(host: StylesHost, request: Extract<FitViewRequest, { type: 'pasteInfo' }>): Promise<void> {
  const { view } = host;
  const stored = await readClipboard();
  if (stored === null || stored.count === 0) {
    host.post({ type: 'pasteInfo', seq: request.seq, info: null });
    return;
  }
  await view.points.read();
  const { index } = view.points;
  const points: ClipboardPoint[] = pointsAmong(stored.shapes.flat(), null)
    .filter((point) => point.number !== '')
    .map(({ number, x, y, height }) => ({ number, x, y, height }));
  const targets: ClipboardPoint[] = [...new Set(points.map((point) => point.number))].flatMap((number) =>
    index.byNumber(number).map(({ number: n, x, y, height }) => ({ number: n, x, y, height })),
  );
  host.post({
    type: 'pasteInfo',
    seq: request.seq,
    info: { count: stored.count, points, targets },
  });
}
