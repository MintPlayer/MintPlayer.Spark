import { describe, expect, it } from 'vitest';
import { AnimationController, keyName, TIMELINE_FPS } from './animation-controller';
import type { AnimationAckResponse, AnimationRequest, AnimationStateResponse, TimelineRow } from './animation.protocol';

// M7, D17: the Timeline's state: clips new, rename and delete through the worker, the time and playing, the keys selected, and the
// Animate mode's edit.

const row: TimelineRow = {
  id: '2F',
  kind: 'shape',
  label: 'LINE 2F',
  tracks: [
    { index: 0, property: 0, vertex: -1, base: [0, 0, 0], keys: [{ time: 0, easing: 0, values: [0, 0, 0] }, { time: 0.5, easing: 0, values: [1, 0, 0] }, { time: 1, easing: 0, values: [2, 0, 0] }] },
  ],
};

const make = (editing = true) => {
  const sent: AnimationRequest[] = [];
  const said: string[] = [];
  const frames: ((now: number) => void)[] = [];
  const controller = new AnimationController(
    (request) => sent.push(request),
    (message) => said.push(message),
    () => editing,
    () => 'Animation',
    (callback) => frames.push(callback),
    () => undefined,
  );
  const state = (clip: number | null, clips = [{ id: 1, name: 'spin', duration: 2, loops: true }], rows: TimelineRow[] = [row]): void =>
    controller.fromState({ type: 'animState', clips, clip, rows } satisfies AnimationStateResponse);
  const ack = (seq: number, refused: AnimationAckResponse['refused'] = null, clip: number | null = null): void =>
    controller.fromAck({ type: 'animAck', seq, refused, clip });
  return { controller, sent, said, frames, state, ack };
};

describe('the clips', () => {
  it('a new clip is asked of the worker and opened when it is made', async () => {
    const { controller, sent, state, ack } = make();
    state(null);
    const made = controller.newClip('blink');
    expect(sent.at(-1)).toMatchObject({ type: 'animation', name: 'Animation', op: { kind: 'clip', change: { kind: 'new', name: 'blink' } } });
    ack(sent.at(-1)!.seq, null, 2);
    expect(await made).toBeNull();
    expect(sent.at(-1)!.op).toEqual({ kind: 'open', clip: 2 });
  });

  it('a name in use is refused at once, without asking', async () => {
    const { controller, sent, state } = make();
    state(null);
    const before = sent.length;
    expect(await controller.newClip('SPIN')).toBe('duplicate');
    expect(sent).toHaveLength(before);
  });

  it('rename, delete, length and loop are one request each, and the answer is the refusal', async () => {
    const { controller, sent, state, ack } = make();
    state(1);
    const renamed = controller.renameClip(1, 'x');
    ack(sent.at(-1)!.seq, 'duplicate');
    expect(await renamed).toBe('duplicate');
    void controller.deleteClip(1);
    expect(sent.at(-1)!.op).toEqual({ kind: 'clip', change: { kind: 'delete', id: 1 } });
    void controller.setDuration(1, 3);
    expect(sent.at(-1)!.op).toEqual({ kind: 'clip', change: { kind: 'duration', id: 1, duration: 3 } });
    void controller.setLoops(1, false);
    expect(sent.at(-1)!.op).toEqual({ kind: 'clip', change: { kind: 'loops', id: 1, loops: false } });
  });

  it('a state without the open clip (it was deleted) stops playing and drops the Animate mode with it', () => {
    const { controller, state } = make();
    state(1);
    controller.play();
    controller.animate.set(true);
    state(null, []);
    expect(controller.playing()).toBe(false);
    expect(controller.clipId()).toBeNull();
    expect(controller.animateEdit()).toBeUndefined();
  });
});

describe('the time', () => {
  it('seeks to a frame, inside the clip, and asks for that frame', () => {
    const { controller, sent, state } = make();
    state(1);
    controller.seek(0.51);
    expect(controller.time()).toBeCloseTo(15 / TIMELINE_FPS, 9);
    expect(sent.at(-1)!.op).toEqual({ kind: 'frame', time: controller.time() });
    controller.seek(99);
    expect(controller.time()).toBe(2);
    controller.seek(-1);
    expect(controller.time()).toBe(0);
  });

  it('asks for one frame at a time and sends the newest wish when the answer comes', () => {
    const { controller, sent, state } = make();
    state(1);
    controller.seek(0.1);
    controller.seek(0.2);
    controller.seek(0.3);
    expect(sent.filter((r) => r.op.kind === 'frame')).toHaveLength(1);
    controller.fromFrame({ type: 'animFrame', owner: '1', time: 0.1, tiles: [], snaps: null, ms: 1.5 });
    const frames = sent.filter((r) => r.op.kind === 'frame');
    expect(frames).toHaveLength(2);
    expect(frames[1].op).toMatchObject({ time: controller.time() });
    expect(controller.frameMs()).toBe(1.5);
  });

  it('plays: the time follows the clock, a loop wraps, and a clip that does not loop stops at its end', () => {
    const { controller, frames, state } = make();
    state(1);
    controller.play();
    expect(controller.playing()).toBe(true);
    frames.shift()!(1000);
    frames.shift()!(2500);
    expect(controller.time()).toBeCloseTo(1.5, 9);
    frames.shift()!(3000);
    // 2 s long, looping: 2 wraps to 0.
    expect(controller.time()).toBeCloseTo(0, 9);
    controller.pause();
    state(1, [{ id: 1, name: 'spin', duration: 1, loops: false }]);
    controller.seek(0);
    frames.length = 0;
    controller.play();
    frames.shift()!(100);
    frames.shift()!(1600);
    expect(controller.time()).toBe(1);
    expect(controller.playing()).toBe(false);
  });

  it('pausing cancels the next display frame', () => {
    const { controller, frames, state } = make();
    state(1);
    controller.play();
    controller.pause();
    expect(controller.playing()).toBe(false);
    // A tick that was already queued does nothing.
    frames.shift()?.(10);
    expect(controller.time()).toBe(0);
  });
});

describe('the keys', () => {
  it('a click selects, Shift adds, and a second Shift click leaves', () => {
    const { controller, state } = make();
    state(1);
    controller.select(keyName('2F', 0, 0), false);
    controller.select(keyName('2F', 0, 0.5), true);
    expect(controller.selection().size).toBe(2);
    controller.select(keyName('2F', 0, 0.5), true);
    expect([...controller.selection()]).toEqual([keyName('2F', 0, 0)]);
    controller.select(keyName('2F', 0, 1), false);
    expect([...controller.selection()]).toEqual([keyName('2F', 0, 1)]);
  });

  it('names the selected keys for the worker by their place in the track', () => {
    const { controller, state } = make();
    state(1);
    controller.select(keyName('2F', 0, 0.5), false);
    controller.select(keyName('2F', 0, 1), true);
    expect(controller.selectedKeys()).toEqual([{ row: '2F', track: 0, key: 1 }, { row: '2F', track: 0, key: 2 }]);
  });

  it('a retime snaps to frames, is kept inside the clip, and takes the selection along', () => {
    const { controller, sent, state } = make();
    state(1);
    controller.select(keyName('2F', 0, 1), false);
    controller.retime(0.5);
    expect(sent.at(-1)!.op).toEqual({ kind: 'keys', change: { kind: 'retime', keys: [{ row: '2F', track: 0, key: 2 }], delta: 0.5 } });
    expect([...controller.selection()]).toEqual([keyName('2F', 0, 1.5)]);
    // A delta that would leave the clip is cut to what fits.
    controller.selection.set(new Set([keyName('2F', 0, 1)]));
    controller.retime(5);
    expect(sent.at(-1)!.op).toMatchObject({ change: { delta: 1 } });
  });

  it('a retime of less than a frame does nothing, and nothing is changed from a tab that only looks', () => {
    const { controller, sent, state } = make();
    state(1);
    controller.select(keyName('2F', 0, 1), false);
    const before = sent.length;
    controller.retime(0.001);
    expect(sent).toHaveLength(before);
    const looking = make(false);
    looking.state(1);
    looking.controller.select(keyName('2F', 0, 1), false);
    looking.controller.retime(0.5);
    looking.controller.setEasing(4);
    looking.controller.deleteSelected();
    expect(looking.sent.filter((r) => r.op.kind === 'keys')).toHaveLength(0);
  });

  it('easing and delete are sent for the selection, and delete clears it', () => {
    const { controller, sent, state } = make();
    state(1);
    controller.select(keyName('2F', 0, 0.5), false);
    controller.setEasing(3);
    expect(sent.at(-1)!.op).toEqual({ kind: 'keys', change: { kind: 'easing', keys: [{ row: '2F', track: 0, key: 1 }], easing: 3 } });
    controller.deleteSelected();
    expect(sent.at(-1)!.op).toMatchObject({ change: { kind: 'delete' } });
    expect(controller.selection().size).toBe(0);
  });

  it('copy and paste: the spread is kept and the earliest goes to the current time', () => {
    const { controller, sent, state } = make();
    state(1);
    controller.select(keyName('2F', 0, 0.5), false);
    controller.select(keyName('2F', 0, 1), true);
    controller.copySelected();
    controller.seek(1);
    controller.paste('2F');
    const change = (sent.at(-1)!.op as unknown as { change: { kind: string; time: number; row: string; items: { offset: number }[] } }).change;
    expect(change).toMatchObject({ kind: 'paste', row: '2F', time: 1 });
    expect(change.items.map((item) => item.offset)).toEqual([0, 0.5]);
  });

  it('a state drops a selection of keys that are gone', () => {
    const { controller, state } = make();
    state(1);
    controller.select(keyName('2F', 0, 0.5), false);
    state(1, undefined, []);
    expect(controller.selection().size).toBe(0);
  });
});

describe('the Animate mode', () => {
  it('needs an open clip: without one it says so and stays off', () => {
    const { controller, said, state } = make();
    state(null);
    controller.toggleAnimate();
    expect(controller.animate()).toBe(false);
    expect(said).toEqual(['animateNoClip']);
  });

  it('gives a modify command the clip and the time, only while it is on', () => {
    const { controller, state } = make();
    state(1);
    expect(controller.animateEdit()).toBeUndefined();
    controller.toggleAnimate();
    controller.seek(0.5);
    expect(controller.animateEdit()).toEqual({ clip: 1, time: controller.time() });
    controller.toggleAnimate();
    expect(controller.animateEdit()).toBeUndefined();
  });

  it('closing the clip turns it off', () => {
    const { controller, state } = make();
    state(1);
    controller.toggleAnimate();
    controller.open(null);
    expect(controller.animate()).toBe(false);
  });
});
