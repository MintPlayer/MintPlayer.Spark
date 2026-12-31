import { checkFlow, FlowTrouble } from '@mintplayer/circuit-solver/flowchart';
import { describe, expect, it } from 'vitest';
import { EMPTY_CHART, flowOf, MAX_FLOW_BLOCKS, NO_SETTINGS, readChart, writeChart, type FlowChart } from './flow-chart';

const chart: FlowChart = {
  blocks: [
    { id: 'start', kind: 'start', ...NO_SETTINGS, x: 0, y: 0 },
    { id: 'b1', kind: 'set', ...NO_SETTINGS, pin: '3', mode: 'high', x: 10, y: 100 },
  ],
  arrows: [{ from: 'start', exit: 'out', to: 'b1' }],
};

describe('readChart and writeChart', () => {
  it('give back the chart that was written', () => {
    expect(readChart(writeChart(chart))).toEqual(chart);
  });

  it('write only the settings that are filled in, in one order', () => {
    expect(writeChart(chart)).toBe(
      '{"blocks":[{"id":"start","kind":"start","x":0,"y":0},{"id":"b1","kind":"set","pin":"3","mode":"high","x":10,"y":100}],"arrows":[{"from":"start","exit":"out","to":"b1"}]}',
    );
  });

  it.each(['', 'not json', '[]', 'null', '{"blocks":1,"arrows":[]}', '{}'])('give the empty chart for %j', (text) => {
    expect(readChart(text)).toEqual(EMPTY_CHART);
  });

  it('leave out what makes no sense', () => {
    const read = readChart(
      JSON.stringify({
        blocks: [{ id: 'a', kind: 'start' }, { id: 'a', kind: 'end' }, { id: 'b', kind: 'script' }, null, { id: 'c', kind: 'end', x: 'far' }],
        arrows: [
          { from: 'a', exit: 'out', to: 'c' },
          { from: 'a', exit: 'out', to: 'c' },
          { from: 'a', exit: 'yes', to: 'c' },
          { from: 'a', exit: 'out', to: 'gone' },
          { from: 'c', exit: 'out', to: 'a' },
        ],
      }),
    );
    expect(read.blocks.map(({ id, x }) => [id, x])).toEqual([['a', 0], ['c', 0]]);
    expect(read.arrows).toEqual([{ from: 'a', exit: 'out', to: 'c' }]);
  });

  it('bound the number of blocks', () => {
    const blocks = Array.from({ length: MAX_FLOW_BLOCKS + 5 }, (_, at) => ({ id: `b${at}`, kind: 'end' }));
    expect(readChart(JSON.stringify({ blocks, arrows: [] })).blocks).toHaveLength(MAX_FLOW_BLOCKS);
  });
});

describe('flowOf', () => {
  it('gives the solver the blocks with their settings, and the arrows', () => {
    const flow = flowOf(chart);
    expect(flow.nodes.map(({ id, kind, pin }) => [id, kind, pin])).toEqual([['start', 'start', ''], ['b1', 'set', '3']]);
    expect(flow.next(0, 'out')).toBe(1);
    expect(checkFlow(flow, ['3'])).toEqual([]);
    expect(checkFlow(flow, ['4']).map(({ trouble }) => trouble)).toEqual([FlowTrouble.UnknownPin]);
  });
});
