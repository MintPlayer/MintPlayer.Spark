// @vitest-environment jsdom
import { emptySong } from '@mintplayer/music-model';
import type { Engraver } from './geometry';
import { songOf } from './testing';
import { ScoreView } from './view';

// The view with an engraver that only says what it was asked: no VexFlow, no font.
function fakeEngraver(drawn: number[]): Engraver {
  return {
    measure: () => ({ width: 100, startExtra: 20, above: [20], below: [20], words: [0] }),
    engrave: (score, system) => {
      drawn.push(system.first);
      let x = system.x;
      const bars = system.widths.map((width, i) => {
        const geometry = { bar: system.first + i, x, width, noteStartX: x + 10, noteEndX: x + width - 5, anchors: [{ time: 0, x: x + 20 }] };
        x += width;
        return geometry;
      });
      return { bars, items: [], words: [] };
    },
  };
}

const song = songOf({ tracks: [{ staves: [{ clef: 'treble', voices: [Array.from({ length: 200 }, () => 'C5:w').join(' | ')] }] }] });

function mount(options: ConstructorParameters<typeof ScoreView>[1] = {}) {
  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 500 });
  Object.defineProperty(host, 'clientHeight', { value: 400 });
  Object.defineProperty(host, 'scrollTop', { value: 0, writable: true });
  document.body.replaceChildren(host);
  const drawn: number[] = [];
  const view = new ScoreView(host, { engraver: fakeEngraver(drawn), pixelRatio: 3, ...options });
  return { host, view, drawn };
}

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => ({ scale: () => {} })) as unknown as HTMLCanvasElement['getContext'];
});

it('draws only the lines that can be seen', () => {
  const { view, drawn, host } = mount();
  view.update(song);
  expect(drawn.length).toBeLessThan(view.statistics.systems);
  const first = drawn.length;
  host.scrollTop = 1500;
  view.refresh();
  expect(drawn.length).toBeGreaterThan(first);
});

it('gives a canvas the pixels of the screen', () => {
  const { view, host } = mount({ zoom: 2 });
  view.update(song);
  const canvas = host.querySelector('canvas')!;
  expect(canvas.width).toBe(Math.round(Number.parseFloat(canvas.style.width) * 3));
});

it('paints the playhead without drawing the music again', () => {
  const { view, drawn, host } = mount();
  view.update(song);
  const count = drawn.length;
  view.overlay({ playhead: 0.5 });
  expect(drawn).toHaveLength(count);
  expect(host.querySelectorAll('svg rect')).toHaveLength(1);
});

it('takes a song without tracks', () => {
  const { view } = mount();
  expect(() => view.update(emptySong(4))).not.toThrow();
});
