import { generateBoard, drcOf, routingErrors, runAll } from './autoroute.testing';

// S9's benchmark (docs/mercator_pcb_PRD.md §5): our autorouter on a 2-layer board of 40 parts. Run by autoroute.test.ts when
// MERCATOR_BENCH=1 (see router.test.ts for the same way).

export interface AutorouteBenchRow {
  parts: number;
  pads: number;
  connections: number;
  routed: number;
  percent: number;
  passes: number;
  steps: number;
  vias: number;
  trackMm: number;
  ms: number;
  drcErrors: number;
  unroutedNets: number;
}

export function benchAutoroute(parts = 40, width = 110, connections = 130, seed = 1): AutorouteBenchRow {
  const board = generateBoard(parts, width, connections, seed);
  const t0 = performance.now();
  const { result, steps, router } = runAll(board.input);
  const ms = performance.now() - t0;
  const markers = drcOf(board.input, result);
  let mm = 0;
  for (const t of result.tracks) for (let i = 0; i + 3 < t.points.length; i += 2) mm += Math.hypot(t.points[i + 2] - t.points[i], t.points[i + 3] - t.points[i + 1]);
  return {
    parts: board.parts,
    pads: board.pads,
    connections: result.total,
    routed: result.routed,
    percent: Math.round((1000 * result.routed) / Math.max(1, result.total)) / 10,
    passes: router.progress().pass,
    steps,
    vias: result.vias.length,
    trackMm: Math.round(mm),
    ms: Math.round(ms),
    drcErrors: routingErrors(markers).length,
    unroutedNets: markers.filter(m => m.code === 'unroutedNet').length,
  };
}
