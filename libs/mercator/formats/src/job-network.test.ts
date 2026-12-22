import { solveNetwork, type NetworkPoint, type NetworkStation } from './job-network';

// docs/mercator_survey_upload_PRD.md D8-D10, D16: where each station stood, from the nails it shot. The nails are invented.

let order = 0;
beforeEach(() => (order = 0));

const point = (names: string | readonly string[], more: Partial<NetworkPoint>): NetworkPoint => ({
  order: ++order,
  names: typeof names === 'string' ? [names] : names,
  isDeleted: false,
  isNormal: true,
  given: null,
  seen: null,
  ...more,
});
/** A nail with a known place, in metres. */
const nail = (names: string | readonly string[], x: number, y: number, more: Partial<NetworkPoint> = {}): NetworkPoint => point(names, { given: { x, y, z: 0 }, ...more });
/** A point that a station saw this far to the east and to the north. */
const seen = (name: string, from: NetworkStation, east: number, north: number, more: Partial<NetworkPoint> = {}): NetworkPoint =>
  point(name, { seen: { from, at: (at) => ({ x: at.x + east, y: at.y + north, z: null }) }, ...more });

const station = (name: string, free: NetworkStation['free'] = null): NetworkStation & { readonly shots: NetworkPoint[] } => ({ order: ++order, name, free, shots: [] });
/** A shot back to a nail, which is no point of its own. */
const shoot = (from: NetworkStation & { readonly shots: NetworkPoint[] }, name: string, east: number, north: number): NetworkPoint => {
  const shot = seen(name, from, east, north, { isNormal: false });
  from.shots.push(shot);
  return shot;
};

describe('a station on a nail', () => {
  it('stands on the nail of its name, and is confirmed by the nails it shot', () => {
    const [a, b] = [nail('A', 100, 100), nail('B', 200, 100)];
    const on = station('A');
    const shot = shoot(on, 'B', 100.003, 0);
    const p = seen('P', on, 10, 20);
    const network = solveNetwork([a, b, shot, p], [on]);
    expect(network.stations.get(on)).toEqual({ state: 'confirmed', place: { x: 100, y: 100, z: 0 }, miss: expect.closeTo(0.003, 9), missNail: 'B', hasTwoNails: false, isDoubtful: false, aim: { bearing: Math.PI / 2, nail: b }, turn: 0, nail: a, ties: [{ shot, nail: b }] });
    expect(network.placeOf(p)).toEqual({ x: 110, y: 120, z: null });
  });

  it('is placed from nail to nail: each one was measured from the station before it', () => {
    const a = nail('A', 0, 0);
    const first = station('A');
    const b = seen('B', first, 50, 0);
    const second = station('B');
    const c = seen('C', second, 0, 50);
    const shot = shoot(second, 'A', -50, 0);
    const network = solveNetwork([a, b, c, shot], [second, first]);
    expect(network.stations.get(first)).toMatchObject({ state: 'unchecked', isDoubtful: false });
    expect(network.stations.get(second)).toMatchObject({ state: 'confirmed', place: { x: 50, y: 0 } });
    expect(network.placeOf(c)).toMatchObject({ x: 50, y: 50 });
  });

  it('is near when the nail lies up to 10 cm off, and has no place beyond that', () => {
    const solve = (off: number) => {
      const on = station('A');
      const points = [nail('A', 0, 0, { order: 0 }), nail('B', 100, 0, { order: 0 }), shoot(on, 'B', 100 + off, 0), seen('P', on, 1, 1)];
      const network = solveNetwork(points, [on]);
      return { ...network.stations.get(on)!, p: network.placeOf(points[3]) };
    };
    expect(solve(0.02)).toMatchObject({ state: 'near', place: { x: 0, y: 0 }, miss: expect.closeTo(0.02, 9), isDoubtful: false, p: { x: 1, y: 1 } });
    expect(solve(0.3)).toMatchObject({ state: 'far', place: null, miss: expect.closeTo(0.3, 9), missNail: 'B', p: null });
  });

  it('says which nail lies the furthest off', () => {
    const on = station('A');
    const points = [nail('A', 0, 0, { order: 0 }), nail('B', 100, 0, { order: 0 }), nail('C', 0, 100, { order: 0 }), shoot(on, 'B', 100.02, 0), shoot(on, 'C', 0, 100.04)];
    expect(solveNetwork(points, [on]).stations.get(on)).toMatchObject({ state: 'near', missNail: 'C' });
  });

  it('does not stand on a nail that was measured after it was set up, or only by itself', () => {
    const on = station('A');
    const points = [shoot(on, 'A', 0, 0), nail('A', 5, 5)];
    expect(solveNetwork(points, [on]).stations.get(on)).toMatchObject({ state: 'nowhere', place: null, miss: null });
  });

  it('stands on a nail that was renamed, under the name it had', () => {
    const points = [nail(['A', 'N9'], 3, 4)];
    const [before, after] = [station('A'), station('N9')];
    const network = solveNetwork(points, [before, after]);
    expect([network.stations.get(before)!.place, network.stations.get(after)!.place]).toEqual([{ x: 3, y: 4, z: 0 }, { x: 3, y: 4, z: 0 }]);
  });

  it('stands on a deleted nail only when no other has its name', () => {
    const gone = nail('A', 1, 1, { isDeleted: true });
    const alone = station('A');
    expect(solveNetwork([gone], [alone]).stations.get(alone)!.place).toMatchObject({ x: 1, y: 1 });
    const live = nail('A', 1.01, 1, { order: 0 });
    expect(solveNetwork([gone, live], [alone]).stations.get(alone)!.place).toMatchObject({ x: 1.01, y: 1 });
  });

  it('takes a point of its own before a shot back to one that came later', () => {
    const own = nail('A', 0, 0);
    const again = nail('A', 0.02, 0, { isNormal: false });
    const on = station('A');
    expect(solveNetwork([own, again], [on]).stations.get(on)).toMatchObject({ place: { x: 0, y: 0 }, hasTwoNails: false });
  });
});

describe('a station on a name that two nails have', () => {
  it('stands on the last one when no shot decides, and everything that hangs on it is doubtful', () => {
    const [one, two] = [nail('A', 0, 0), nail('A', 30, 0)];
    const on = station('A');
    const b = seen('B', on, 100, 0);
    const next = station('B');
    const p = seen('P', next, 1, 1);
    const network = solveNetwork([one, two, b, p], [on, next]);
    expect(network.stations.get(on)).toMatchObject({ state: 'unchecked', place: { x: 30, y: 0 }, hasTwoNails: true, isDoubtful: true });
    expect(network.stations.get(next)).toMatchObject({ state: 'unchecked', place: { x: 130, y: 0 }, hasTwoNails: false, isDoubtful: true });
  });

  it('is not proven by a shot back to the nail that was guessed, which fits whichever of the two it was', () => {
    const points = [nail('A', 0, 0), nail('A', 30, 0)];
    const on = station('A');
    points.push(seen('B', on, 100, 0));
    const next = station('B');
    points.push(shoot(next, 'A', -100, 0));
    // Back on the first nail, with a shot to the one that was measured from it: that fits too.
    const again = station('A');
    points.push(shoot(again, 'B', 100, 0));
    const network = solveNetwork(points, [on, next, again]);
    expect([next, again].map((at) => [network.stations.get(at)!.state, network.stations.get(at)!.isDoubtful])).toEqual([['confirmed', true], ['confirmed', true]]);
  });

  it('is proven by a nail that was measured from elsewhere', () => {
    const points = [nail('A', 0, 0), nail('A', 30, 0), nail('C', 130, 60)];
    const on = station('A');
    points.push(seen('B', on, 100, 0));
    const next = station('B');
    points.push(shoot(next, 'A', -100, 0), shoot(next, 'C', 0, 60));
    expect(solveNetwork(points, [on, next]).stations.get(next)).toMatchObject({ state: 'confirmed', isDoubtful: false });
  });

  it('stands on the one its shots fit, and nothing is doubtful', () => {
    const points = [nail('A', 0, 0), nail('A', 30, 0), nail('B', 0, 50)];
    const on = station('A');
    expect(solveNetwork([...points, shoot(on, 'B', 0, 50)], [on]).stations.get(on)).toMatchObject({ state: 'confirmed', place: { x: 0, y: 0 }, hasTwoNails: false, isDoubtful: false });
  });

  it('is no doubt when the two lie within 10 cm: the nail was measured twice', () => {
    const points = [nail('A', 0, 0), nail('A', 0.06, 0)];
    const on = station('A');
    expect(solveNetwork(points, [on]).stations.get(on)).toMatchObject({ state: 'unchecked', place: { x: 0.06, y: 0 }, hasTwoNails: false, isDoubtful: false });
  });
});

describe('a station whose name does not lead to its nail', () => {
  it('stands on the nail its shots show, whatever its name', () => {
    const points = [nail('N7', 10, 10), nail('B', 60, 10)];
    const on = station('typo');
    const shot = shoot(on, 'B', 50.002, 0);
    expect(solveNetwork([...points, shot], [on]).stations.get(on)).toMatchObject({ state: 'confirmed', place: { x: 10, y: 10 } });
  });

  it('stands where two of its shots agree, also when no nail was measured there', () => {
    const points = [nail('B', 60, 10), nail('C', 10, 80)];
    const on = station('X');
    const shots = [shoot(on, 'B', 50, 0), shoot(on, 'C', 0, 70.002)];
    const placed = solveNetwork([...points, ...shots], [on]).stations.get(on)!;
    expect(placed.state).toBe('confirmed');
    expect(Math.hypot(placed.place!.x - 10, placed.place!.y - 10)).toBeLessThan(0.003);
  });

  it('is nowhere when a single shot is all there is, or two that do not agree', () => {
    const points = [nail('B', 60, 10), nail('C', 10, 80)];
    const single = station('X');
    expect(solveNetwork([...points, shoot(single, 'B', 50, 0)], [single]).stations.get(single)).toMatchObject({ state: 'nowhere', place: null });
    const torn = station('X');
    expect(solveNetwork([...points, shoot(torn, 'B', 50, 0), shoot(torn, 'C', 3, 70)], [torn]).stations.get(torn)).toMatchObject({ state: 'nowhere', place: null });
  });
});

describe('a free station', () => {
  const nails = (): NetworkPoint[] => [nail('A', 100, 0), nail('B', 0, 100)];
  /** What it sees of a nail with its circle turned by an angle, which a free station's is until its place is computed. */
  const turned = (x: number, y: number, by: number): [number, number] => [x * Math.cos(by) - y * Math.sin(by), x * Math.sin(by) + y * Math.cos(by)];

  it('stands where the instrument found it, and its shots confirm it by their distances and the angle between them', () => {
    const points = nails();
    const on = station('F', { place: { x: 0, y: 0, z: 0 } });
    const shots = [shoot(on, 'A', ...turned(100, 0, 0.7)), shoot(on, 'B', ...turned(0, 100.002, 0.7))];
    expect(solveNetwork([...points, ...shots], [on]).stations.get(on)).toMatchObject({ state: 'confirmed', place: { x: 0, y: 0 }, miss: expect.closeTo(0.002, 6), missNail: 'B' });
  });

  it('is not confirmed by a single shot, which leaves it a whole circle to stand on', () => {
    const points = nails();
    const on = station('F', { place: { x: 0, y: 0, z: 0 } });
    expect(solveNetwork([...points, shoot(on, 'A', 100, 0)], [on]).stations.get(on)).toMatchObject({ state: 'unchecked', place: { x: 0, y: 0 } });
  });

  it('has no place when the angle between its nails is another, also when both distances fit', () => {
    const points = nails();
    const on = station('F', { place: { x: 0, y: 0, z: 0 } });
    const shots = [shoot(on, 'A', 100, 0), shoot(on, 'B', ...turned(0, 100, 0.01))];
    expect(solveNetwork([...points, ...shots], [on]).stations.get(on)).toMatchObject({ state: 'far', place: null, miss: expect.closeTo(1, 2), missNail: expect.stringMatching(/^[AB]$/u) });
  });

  it('is nowhere when the job has no result for it', () => {
    const on = station('F', { place: null });
    const p = seen('P', on, 1, 1);
    const network = solveNetwork([...nails(), p], [on]);
    expect([network.stations.get(on)!.state, network.placeOf(p)]).toEqual(['nowhere', null]);
  });
});

describe('a station turned by a correction (field scans PRD D33)', () => {
  /** A shot back seen this far to the east and to the north, turned with the station. */
  const turning = (from: NetworkStation & { readonly shots: NetworkPoint[] }, name: string, east: number, north: number): NetworkPoint => {
    const shot = point(name, {
      isNormal: false,
      seen: { from, at: (at, turn) => ({ x: at.x + east * Math.cos(turn) + north * Math.sin(turn), y: at.y + north * Math.cos(turn) - east * Math.sin(turn), z: null }) },
    });
    from.shots.push(shot);
    return shot;
  };

  it('turns by as much as the bearing to the nail of its aim changed, and not to another nail of that name that lies nearer', () => {
    // A was corrected 1 m to the north. B has two nails 4 mm apart; the instrument was turned to the first.
    const a = nail('A', 0, 1);
    const [b, other] = [nail('B', 100, 0), nail('B', 100, 0.004)];
    const on = { ...station('A'), aim: { bearing: Math.PI / 2, nail: b } };
    const shot = turning(on, 'B', 100, 0);
    const network = solveNetwork([a, b, other, shot], [on]);
    const turn = Math.atan2(100, -1) - Math.PI / 2;
    expect(network.stations.get(on)).toMatchObject({ place: { x: 0, y: 1, z: 0 }, aim: { bearing: Math.atan2(100, -1), nail: b }, turn: expect.closeTo(turn, 15) });
    expect(network.placeOf(shot)).toMatchObject({ x: expect.closeTo(100 * Math.sin(Math.PI / 2 + turn), 9), y: expect.closeTo(1 + 100 * Math.cos(Math.PI / 2 + turn), 9) });
  });

  it('was turned to the last nail of its own of the name, or else to the first shot back to it, as the JobXML shows', () => {
    // Its shot lands on the first B, and the instrument turned to the second all the same.
    const a = nail('A', 0, 0);
    const [b, later] = [nail('B', 100, 0), nail('B', 100, 0.004)];
    const on = station('A');
    turning(on, 'B', 100, 0);
    // C is no point of its own: two shots back from the first station, and the second station turned to the first of them.
    const first = station('A');
    const [c] = [turning(first, 'C', 50, 0), turning(first, 'C', 50, 0.003)];
    const second = station('A');
    turning(second, 'C', 50, 0.003);
    const network = solveNetwork([a, b, later, ...on.shots, ...first.shots, ...second.shots], [on, first, second]);
    expect([network.stations.get(on)!.aim!.nail, network.stations.get(second)!.aim!.nail]).toEqual([later, c]);
  });

  it('does not turn when nothing moved, nor without an aim, nor when the nail of its aim has no place', () => {
    const a = nail('A', 0, 0);
    const b = nail('B', 100, 0);
    const same = { ...station('A'), aim: { bearing: Math.PI / 2, nail: b } };
    turning(same, 'B', 100, 0);
    const none = station('A');
    turning(none, 'B', 100, 0);
    const lost = point('B', { seen: { from: station('Z'), at: (at) => at } });
    const gone = { ...station('A'), aim: { bearing: 1, nail: lost } };
    turning(gone, 'B', 100, 0);
    const network = solveNetwork([a, b, lost, ...same.shots, ...none.shots, ...gone.shots], [same, none, gone]);
    expect([same, none, gone].map((placed) => network.stations.get(placed)!.turn)).toEqual([0, 0, 0]);
  });
});
