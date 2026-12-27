// window.runS2Benchmark(): first drawing, random edits and full redraws, as one plain JSON object, in under a minute.
import { Element, VexFlow } from 'vexflow/bravura';
import { badBars, hitTestRoundTrip, runFixtures } from './check';
import { randomEdit, randomSong, rng } from './model';
import { ScoreView, type ViewOptions } from './view';

const round = (n: number) => Math.round(n * 10) / 10;
const stats = (values: number[]) => {
  if (!values.length) return { n: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]);
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: round(sorted[sorted.length - 1]) };
};

/** Resolves after the next frame has been produced. A hidden tab has no frames: then it gives up after 250 ms. */
const nextFrame = () => new Promise<void>((resolve) => {
  const give = setTimeout(resolve, 250);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(give); resolve(); }, 0));
});

export async function fontsReady() {
  await Promise.all([document.fonts.load('30px Bravura'), document.fonts.load('12px Academico'), document.fonts.load('bold 12px Academico')]);
  await document.fonts.ready;
  Element.clearTextMeasurementCache(); // anything measured with a fallback font is wrong
  return { bravura: document.fonts.check('30px Bravura'), academico: document.fonts.check('12px Academico') };
}

export function newScroller(): HTMLDivElement {
  const scroller = document.createElement('div');
  scroller.style.cssText = 'width:1220px;height:800px;overflow:auto;background:#fff;position:relative';
  return scroller;
}

const variants = {
  svgVisible: { backend: 'svg', visibleOnly: true },
  canvasVisible: { backend: 'canvas', visibleOnly: true },
  svgAll: { backend: 'svg', visibleOnly: false },
} satisfies Record<string, Partial<ViewOptions>>;

export interface BenchmarkOptions {
  edits?: number;
  editBudgetMs?: number;
  fullBudgetMs?: number;
  /** Also draw all systems on canvas. About 50 canvases: it can exhaust a phone's canvas memory. */
  canvasAll?: boolean;
}

export async function runBenchmark(options: BenchmarkOptions = {}) {
  const { edits = 500, editBudgetMs = 10000, fullBudgetMs = 3500, canvasAll = false } = options;
  const began = performance.now();
  const fonts = await fontsReady();
  const host = document.getElementById('bench')!;
  const chosen: Record<string, Partial<ViewOptions>> = canvasAll
    ? { ...variants, canvasAll: { backend: 'canvas', visibleOnly: false } }
    : variants;
  const result: Record<string, unknown> = {
    userAgent: navigator.userAgent,
    devicePixelRatio,
    viewport: [innerWidth, innerHeight],
    hiddenAtStart: document.hidden,
    vexflow: VexFlow.BUILD.VERSION,
    fonts,
  };

  const first: Record<string, unknown> = {};
  const incremental: Record<string, unknown> = {};
  const full: Record<string, unknown> = {};
  for (const [name, variant] of Object.entries(chosen)) {
    const scroller = newScroller();
    host.replaceChildren(scroller);
    const song = randomSong(100, 1);
    await nextFrame();

    let start = performance.now();
    const view = new ScoreView(scroller, song, variant);
    const drawn = view.update();
    scroller.getBoundingClientRect();
    const sync = performance.now() - start;
    await nextFrame();
    // Only the first variant of a page load is cold (nothing measured, nothing compiled).
    first[name] = {
      syncMs: round(sync), toFrameMs: round(performance.now() - start),
      layoutMs: round(drawn.layoutMs), drawMs: round(drawn.drawMs), systems: drawn.systems, drawn: drawn.drawn,
    };
    scroller.addEventListener('scroll', () => view.refresh());

    const random = rng(7);
    const sync500: number[] = [];
    const layout: number[] = [];
    const draw: number[] = [];
    const frame: number[] = [];
    let redrawn = 0;
    let beyondOne = 0;
    const until = performance.now() + editBudgetMs;
    for (let i = 0; i < edits && performance.now() < until; i++) {
      const bar = Math.floor(random() * song.measures.length);
      // A user edits what is on screen: scroll there first, outside the clock.
      scroller.scrollTop = view.systems[view.systemOfBar(bar)].y - 100;
      view.refresh();
      const framed = i % 10 === 0;
      if (framed) await nextFrame();
      start = performance.now();
      randomEdit(song, random, bar);
      const s = view.update();
      scroller.getBoundingClientRect();
      sync500.push(performance.now() - start);
      if (framed) {
        await nextFrame();
        frame.push(performance.now() - start);
      }
      layout.push(s.layoutMs);
      draw.push(s.drawMs);
      redrawn += s.drawn;
      if (s.drawn > 1) beyondOne++;
    }
    incremental[name] = {
      syncMs: stats(sync500), layoutMs: stats(layout), drawMs: stats(draw), toNextFrameMs: stats(frame),
      systemsDrawnPerEdit: round((redrawn / sync500.length) * 100) / 100, editsRedrawingMoreThanOne: beyondOne,
    };

    const times: number[] = [];
    const fullUntil = performance.now() + fullBudgetMs;
    scroller.scrollTop = 0;
    for (let i = 0; i < 20 && (i < 3 || performance.now() < fullUntil); i++) {
      randomEdit(song, random);
      start = performance.now();
      view.update(true);
      scroller.getBoundingClientRect();
      times.push(performance.now() - start);
      await nextFrame();
    }
    full[name] = stats(times);
  }

  const scroller = newScroller();
  host.replaceChildren(scroller);
  const fixtureResults = runFixtures(scroller);
  const song = randomSong(100, 1);
  const view = new ScoreView(scroller, song);
  view.update();
  result.firstDrawing = first;
  result.incrementalEdit = incremental;
  result.fullRedraw = full;
  result.fixtures = {
    passed: fixtureResults.filter((r) => r.collisions === 0).length,
    passedStrict: fixtureResults.filter((r) => r.overlaps === 0).length,
    of: fixtureResults.length,
    badBars: badBars(),
    failing: fixtureResults.filter((r) => r.overlaps !== 0),
  };
  result.hitTest = hitTestRoundTrip(view, song);
  host.replaceChildren();
  result.totalSeconds = round((performance.now() - began) / 1000);
  return result;
}
