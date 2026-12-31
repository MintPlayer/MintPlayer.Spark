import { NEVER } from '@mintplayer/circuit-solver/engine';
import { checkFlow, Flow, FlowLink, FlowNode, FlowRun, FlowTrouble, PinState } from '@mintplayer/circuit-solver/flowchart';

// A chart that drives and reads pins. tests/MintPlayer.Circuits.Tests/FlowchartTests.cs does part of the same in C#.

const node = (id: string, kind: string, settings: Partial<FlowNode> = {}): FlowNode => Object.assign(new FlowNode(id, kind), settings);

/** Links are written "from.exit>to". */
const chart = (nodes: FlowNode[], ...links: string[]): Flow => {
  const flow = new Flow();
  flow.nodes.push(...nodes);
  for (const link of links) {
    const [, from, exit, to] = /^(\w+)\.(\w+)>(\w+)$/.exec(link)!;
    flow.links.push(new FlowLink(from, exit, to));
  }
  return flow;
};

/** Goes from one due moment to the next, and collects the changes. */
const run = (running: FlowRun, until: number): [number, string, number][] => {
  const changes: [number, string, number][] = [];
  const step = (t: number): void => {
    running.advance(t);
    for (const change of running.take()) changes.push([Math.round(change.time * 1e6) / 1000, change.pin, change.state]);
  };
  while (running.wake() <= until) step(running.wake());
  step(until);
  return changes;
};

const blink = (): Flow =>
  chart(
    [
      node('s', 'start'),
      node('l', 'loop', { number: '2' }),
      node('on', 'set', { pin: 'LED', mode: 'high' }),
      node('a', 'wait', { duration: '10ms' }),
      node('off', 'set', { pin: 'LED', mode: 'low' }),
      node('b', 'wait', { duration: '10 ms' }),
    ],
    's.out>l',
    'l.body>on',
    'on.out>a',
    'a.out>off',
    'off.out>b',
    'b.out>l',
  );

it('blinks as often as the loop says', () => {
  expect(checkFlow(blink(), ['LED'])).toEqual([]);
  const running = new FlowRun(blink());
  running.start(0);
  expect(run(running, 1)).toEqual([
    [0, 'LED', PinState.High],
    [10, 'LED', PinState.Low],
    [20, 'LED', PinState.High],
    [30, 'LED', PinState.Low],
  ]);
  expect(running.active()).toEqual([]);
  expect(running.wake()).toBe(NEVER);
});

it('waits for a pin, debounces it, and counts', () => {
  const flow = chart(
    [
      node('s', 'start'),
      node('w', 'waitFor', { pin: 'KEY', mode: 'rises' }),
      node('d', 'wait', { duration: '5ms' }),
      node('q', 'decision', { pin: 'KEY', mode: 'high' }),
      node('c', 'counter', { counter: 'presses', mode: 'add', number: '1' }),
    ],
    's.out>w',
    'w.out>d',
    'd.out>q',
    'q.yes>c',
    'q.no>w',
    'c.out>w',
  );
  const running = new FlowRun(flow);
  running.start(0);
  running.advance(0);
  expect(running.wake()).toBe(NEVER);
  expect(running.active()).toEqual(['w']);
  const press = (t: number, high: boolean): void => {
    running.advance(t);
    running.reads('KEY', high);
    running.advance(t);
  };
  // A bounce of 1 ms is not counted.
  press(0.001, true);
  press(0.002, false);
  run(running, 0.01);
  expect(running.counters[0].value).toBe(0);
  press(0.02, true);
  run(running, 0.03);
  expect(running.counters[0].value).toBe(1);
});

it('takes the timeout exit', () => {
  const flow = chart(
    [node('s', 'start'), node('w', 'waitFor', { pin: 'IN', mode: 'high', duration: '2ms' }), node('late', 'set', { pin: 'OUT', mode: 'toggle' })],
    's.out>w',
    'w.timeout>late',
  );
  const running = new FlowRun(flow);
  running.start(0);
  expect(run(running, 1)).toEqual([[2, 'OUT', PinState.High]]);
});

it('pulses until the pin is set again', () => {
  const flow = chart(
    [
      node('s', 'start'),
      node('p', 'pwm', { pin: 'OUT', frequency: '1kHz', duty: '25%' }),
      node('d', 'wait', { duration: '2ms' }),
      node('o', 'set', { pin: 'OUT', mode: 'open' }),
    ],
    's.out>p',
    'p.out>d',
    'd.out>o',
  );
  const running = new FlowRun(flow);
  running.start(0);
  expect(run(running, 1)).toEqual([
    [0, 'OUT', PinState.High],
    [0.25, 'OUT', PinState.Low],
    [1, 'OUT', PinState.High],
    [1.25, 'OUT', PinState.Low],
    [2, 'OUT', PinState.High],
    [2, 'OUT', PinState.Open],
  ]);
});

it('never hangs on a round without a wait, and warns about it', () => {
  const flow = chart([node('s', 'start'), node('t', 'set', { pin: 'OUT', mode: 'toggle' })], 's.out>t', 't.out>t');
  expect(checkFlow(flow, ['OUT']).map((f) => [f.trouble, f.block, f.warning])).toEqual([[FlowTrouble.BusyLoop, 't', true]]);
  const running = new FlowRun(flow);
  running.start(0);
  running.advance(0);
  expect(running.take().length).toBeLessThanOrEqual(100);
  expect(running.wake()).toBeGreaterThan(0);
});

it('names what is wrong', () => {
  const flow = chart([node('w', 'wait', { duration: '10' }), node('p', 'pwm', { pin: 'X', frequency: 'fast', duty: '200%' })]);
  expect(checkFlow(flow, ['A']).map((f) => [f.trouble, f.block])).toEqual([
    [FlowTrouble.NoStart, ''],
    [FlowTrouble.BadDuration, 'w'],
    [FlowTrouble.UnknownPin, 'p'],
    [FlowTrouble.BadFrequency, 'p'],
    [FlowTrouble.BadDuty, 'p'],
  ]);
});
