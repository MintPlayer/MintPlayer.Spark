// The spike page: look at the score or a fixture, click to hit-test, edit at random, run the benchmark.
import { fontsReady, newScroller, runBenchmark } from './bench';
import { fixtures } from './fixtures';
import { hitTest } from './hittest';
import { randomEdit, randomSong, rng, type Song } from './model';
import { ScoreView } from './view';

declare global {
  interface Window {
    runS2Benchmark: typeof runBenchmark;
    s2: { view?: ScoreView; song?: Song };
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const random = rng(11);
window.s2 = {};
window.runS2Benchmark = runBenchmark;

async function show() {
  await fontsReady();
  const list = fixtures();
  const chosen = $<HTMLSelectElement>('song').value;
  const fixture = chosen === 'random' ? undefined : list[Number(chosen)];
  const song = fixture?.song ?? randomSong(100, 1);
  const scroller = newScroller();
  $('view').replaceChildren(scroller);
  const view = new ScoreView(scroller, song, {
    width: fixture?.width ?? 1200,
    backend: $<HTMLSelectElement>('backend').value as 'svg' | 'canvas',
    visibleOnly: $<HTMLInputElement>('visible').checked,
  });
  view.update();
  scroller.addEventListener('scroll', () => view.refresh());
  scroller.addEventListener('pointerdown', (event) => {
    const box = scroller.getBoundingClientRect();
    const hit = hitTest(view, song, event.clientX - box.left, event.clientY - box.top + scroller.scrollTop);
    $('info').textContent = hit ? JSON.stringify(hit) : 'outside the score';
  });
  window.s2 = { view, song };
}

const select = $<HTMLSelectElement>('song');
fixtures().forEach((f, i) => select.add(new Option(f.name, String(i))));
for (const id of ['song', 'backend', 'visible']) $(id).addEventListener('change', () => void show());
$('edit').addEventListener('click', () => {
  const { view, song } = window.s2;
  if (!view || !song) return;
  const edit = randomEdit(song, random);
  const start = performance.now();
  view.update();
  $('info').textContent = `${edit.kind} in bar ${edit.bar + 1}: ${(performance.now() - start).toFixed(1)} ms`;
});
void show();
