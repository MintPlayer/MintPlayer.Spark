import { describe, expect, it } from 'vitest';
import { adjustableStations, adjustStations, movedOverlaps, type AdjustingStation, type JobAdjustment, type OverlapTie } from './job-adjustment';
import type { GridPlace } from './job-station';
import type { InstrumentPrecision, StationPlace, StationTie } from './job-total-station';

// The adjustment of a job's stations (docs/mercator_field_scans_PRD.md D37, S7): a made-up network in Lambert-sized coordinates, measured as an
// instrument would from where each station truly stood and placed by the job from where it says each stood.

const PRECISION: InstrumentPrecision = { distance: 0.001, ppm: 1.5, centring: 0.003, angle: Math.PI / 648_000 };
const at = (x: number, y: number, z = 0): GridPlace => ({ x: 150_000 + x, y: 170_000 + y, z: 20 + z });
const angle = (from: GridPlace, to: GridPlace): number => Math.atan2(to.y - from.y, to.x - from.x);
const rotate = (x: number, y: number, turn: number): [number, number] => [Math.cos(turn) * x - Math.sin(turn) * y, Math.sin(turn) * x + Math.cos(turn) * y];

/** Given nails: four control points around, and the nail each station stands on. */
const NAILS = new Map<number, GridPlace>([
  [1, at(-40, 30, 1)],
  [2, at(40, 50, -1)],
  [3, at(130, 40, 2)],
  [4, at(50, -40, 0)],
  [11, at(0, 0)],
  [12, at(30, 0, 0.5)],
  [13, at(60, 10, 1)],
  [14, at(90, 0, 0.2)],
]);

interface Setup {
  readonly record: number;
  readonly nail: number;
  readonly aim: number;
  readonly shots: readonly number[];
}

const SETUPS: readonly Setup[] = [
  { record: 21, nail: 11, aim: 1, shots: [1, 4] },
  { record: 22, nail: 12, aim: 2, shots: [2, 4] },
  { record: 23, nail: 13, aim: 2, shots: [2, 3] },
  { record: 24, nail: 14, aim: 3, shots: [3, 4] },
];

/** A station's own error: where it truly stood less where its nail is, and how much further its circle is turned than its aim says. */
interface Own {
  readonly shift?: readonly [number, number, number];
  readonly turn?: number;
}

/** A deviate of the normal distribution that is the same every run. */
function normal(seed: number): () => number {
  let state = seed;
  const uniform = (): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return (state + 1) / 2_147_483_649;
  };
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

const OVERLAP_SIGMA = 0.0005;
const OVERLAP_TURN = 5e-6;
/** What the adjustment never trusts an overlap better than (OVERLAP_FLOOR): the noise of a made-up overlap is both together. */
const FLOOR = [0.001, 0.001, 0.001, 2 * (Math.PI / 648_000)];

/** The network measured: each station shoots its nails from where it truly stood, and each two neighbours' scans overlap. */
function survey(own: ReadonlyMap<number, Own>, noise: () => number = () => 0): { stations: AdjustingStation[]; ties: StationTie[]; overlaps: OverlapTie[] } {
  const totals = new Map<number, { d: readonly [number, number, number]; t: number }>();
  for (const setup of SETUPS) {
    const s = NAILS.get(setup.nail)!;
    const { shift: d = [0, 0, 0], turn = 0 } = own.get(setup.record) ?? {};
    // Its circle was turned to its aim from where it truly stood, as if from its nail: everything it measured is turned by the difference too.
    const aim = NAILS.get(setup.aim)!;
    totals.set(setup.record, { d, t: turn + angle({ x: s.x + d[0], y: s.y + d[1], z: null }, aim) - angle(s, aim) });
  }
  const ties: StationTie[] = [];
  let reading = 1000;
  for (const setup of SETUPS) {
    const s = NAILS.get(setup.nail)!;
    const { d, t } = totals.get(setup.record)!;
    ties.push({ station: setup.record, kind: 'on', shot: null, nail: setup.nail, seen: { x: s.x + 0.003 * noise(), y: s.y + 0.003 * noise(), z: s.z! + 0.002 * noise() }, at: s, from: null });
    for (const nail of setup.shots) {
      const n = NAILS.get(nail)!;
      // Where the job puts it: from the nail, turned as the circle was.
      const [rx, ry] = rotate(n.x - s.x - d[0], n.y - s.y - d[1], -t);
      const reach = Math.hypot(rx, ry);
      const along = noise() * Math.hypot(PRECISION.distance + PRECISION.ppm * 1e-6 * reach, PRECISION.centring);
      const across = noise() * Math.hypot(PRECISION.angle * reach, PRECISION.centring);
      const up = noise() * Math.hypot(PRECISION.angle * reach, 0.002);
      const [ux, uy] = [rx / reach, ry / reach];
      const seen = { x: s.x + rx + ux * along - uy * across, y: s.y + ry + uy * along + ux * across, z: n.z! - d[2] + up };
      ties.push({ station: setup.record, kind: 'shot', shot: reading++, nail, seen, at: n, from: null });
    }
  }
  const overlaps: OverlapTie[] = [];
  for (let i = 1; i < SETUPS.length; i++) {
    const [a, b] = [SETUPS[i - 1], SETUPS[i]];
    const [sa, sb] = [NAILS.get(a.nail)!, NAILS.get(b.nail)!];
    const [ta, tb] = [totals.get(a.record)!, totals.get(b.record)!];
    const sigmas = [OVERLAP_SIGMA, OVERLAP_SIGMA, OVERLAP_SIGMA, OVERLAP_TURN].map((sigma, k) => Math.hypot(sigma, FLOOR[k]));
    overlaps.push({
      from: a.record,
      to: b.record,
      shift: [
        tb.d[0] - ta.d[0] + ta.t * (sb.y - sa.y) + sigmas[0] * noise(),
        tb.d[1] - ta.d[1] - ta.t * (sb.x - sa.x) + sigmas[1] * noise(),
        tb.d[2] - ta.d[2] + sigmas[2] * noise(),
      ],
      turn: tb.t - ta.t + sigmas[3] * noise(),
      covariance: [OVERLAP_SIGMA ** 2, 0, 0, 0, 0, OVERLAP_SIGMA ** 2, 0, 0, 0, 0, OVERLAP_SIGMA ** 2, 0, 0, 0, 0, OVERLAP_TURN ** 2],
    });
  }
  const stations = SETUPS.map((setup) => ({ record: setup.record, place: NAILS.get(setup.nail)!, precision: PRECISION, aim: setup.aim }));
  return { stations, ties, overlaps };
}

const adjust = (own: ReadonlyMap<number, Own>): JobAdjustment => {
  const { stations, ties, overlaps } = survey(own);
  return adjustStations(stations, ties, overlaps)!;
};
const proposed = (adjustment: JobAdjustment): string[] =>
  adjustment.stations.flatMap(({ record, proposes }) => (['plan', 'height', 'turn'] as const).filter((part) => proposes[part]).map((part) => `${record} ${part}`));

describe('the adjustment of a job (S7)', () => {
  it('finds nothing to correct where everything fits', () => {
    const adjustment = adjust(new Map());
    for (const station of adjustment.stations) {
      expect(Math.hypot(...station.shift)).toBeLessThan(1e-6);
      expect(Math.abs(station.turn)).toBeLessThan(1e-9);
      expect(station.fixes).toEqual({ plan: true, height: true, turn: true });
    }
    expect(proposed(adjustment)).toEqual([]);
    expect(adjustment.misfits.filter((misfit) => misfit.isLeftOut)).toEqual([]);
    expect(adjustment.varianceFactor).toBeLessThan(1e-6);
  });

  it('proposes the station that stood elsewhere than its nail, and no other: the tie to that nail is what is left out', () => {
    const shift = [0.024, -0.018, 0.02] as const;
    const adjustment = adjust(new Map([[22, { shift }]]));
    const station = adjustment.stations.find(({ record }) => record === 22)!;
    shift.forEach((part, i) => expect(Math.abs(station.shift[i] - part)).toBeLessThan(0.0003));
    // Its circle was turned to its aim from where it stood: that turn follows from its place, and is no correction of its own.
    expect(Math.abs(station.turn)).toBeLessThan(1e-5);
    expect(proposed(adjustment)).toEqual(['22 plan', '22 height']);
    expect(adjustment.misfits.filter((misfit) => misfit.isLeftOut).map(({ kind, station: at }) => `${at} ${kind}`)).toEqual(['22 on']);
  });

  it('proposes the turn of a station whose circle was turned wrong, and no other', () => {
    const adjustment = adjust(new Map([[23, { turn: (0.1 * Math.PI) / 180 }]]));
    const station = adjustment.stations.find(({ record }) => record === 23)!;
    expect(Math.abs(station.turn - (0.1 * Math.PI) / 180)).toBeLessThan(1e-5);
    expect(Math.hypot(...station.shift)).toBeLessThan(0.0003);
    expect(proposed(adjustment)).toEqual(['23 turn']);
  });

  it('says nothing of a station that nothing ties', () => {
    const { stations, ties, overlaps } = survey(new Map());
    const adjustment = adjustStations([...stations, { record: 99, place: at(200, 200), precision: PRECISION, aim: null }], ties, overlaps)!;
    const alone = adjustment.stations.find(({ record }) => record === 99)!;
    expect(alone.fixes).toEqual({ plan: false, height: false, turn: false });
    expect(alone.proposes).toEqual({ plan: false, height: false, turn: false });
  });

  it('gives uncertainties that chance bears out', () => {
    const random = normal(7);
    const runs = 400;
    const found: number[][] = [];
    let formal: readonly number[] = [];
    for (let run = 0; run < runs; run++) {
      const { stations, ties, overlaps } = survey(new Map(), random);
      const station = adjustStations(stations, ties, overlaps)!.stations.find(({ record }) => record === 22)!;
      found.push([...station.shift, station.turn]);
      formal = station.covariance;
    }
    for (let part = 0; part < 4; part++) {
      const spread = Math.sqrt(found.reduce((total, values) => total + values[part] ** 2, 0) / runs);
      expect(spread / Math.sqrt(formal[part * 5])).toBeGreaterThan(0.85);
      expect(spread / Math.sqrt(formal[part * 5])).toBeLessThan(1.15);
    }
  });
});

describe('a free station', () => {
  // Station 25 found its place from three given nails; it truly stood 30 mm further, and its scans overlap 24's. The shots it found its place by
  // were taken before its circle had a direction: they are turned by what their directions miss, which the reader takes out but a moved place
  // puts back. That is no turn of the station's own: its scans, turned as the instrument turned its circle, aren't.
  const truth = at(120, 20, 0.3);
  const error = [0.024, -0.018, 0] as const;
  const place = { x: truth.x - error[0], y: truth.y - error[1], z: truth.z };
  const orientation = 0.004;
  const free = (shot: number, nail: number): StationTie => {
    const n = NAILS.get(nail)!;
    const [rx, ry] = rotate(n.x - truth.x, n.y - truth.y, orientation);
    return { station: 25, kind: 'resection', shot, nail, seen: { x: place.x + rx, y: place.y + ry, z: n.z! }, at: n, from: null };
  };

  it('is corrected by its place alone: the orientation of those shots is theirs', () => {
    const { stations, ties, overlaps } = survey(new Map());
    const adjustment = adjustStations(
      [...stations, { record: 25, place, precision: PRECISION, aim: null }],
      [...ties, free(2001, 3), free(2002, 4), free(2003, 2)],
      [...overlaps, { from: 24, to: 25, shift: [error[0], error[1], 0], turn: 0, covariance: [1e-6, 0, 0, 0, 0, 1e-6, 0, 0, 0, 0, 1e-6, 0, 0, 0, 0, 1e-10] }],
    )!;
    const station = adjustment.stations.find(({ record }) => record === 25)!;
    error.forEach((part, i) => expect(Math.abs(station.shift[i] - part)).toBeLessThan(0.0003));
    expect(Math.abs(station.turn)).toBeLessThan(1e-5);
    expect(proposed(adjustment)).toEqual(['25 plan']);
  });
});

/** A station of a read, on its nail and confirmed. */
const placed = (record: number, place: GridPlace, turn = 0): StationPlace => ({
  record,
  name: `S${record}`,
  kind: 'nail',
  place,
  state: 'confirmed',
  isDoubtful: false,
  miss: null,
  instrumentHeight: 1.5,
  refraction: 0.13,
  ppm: 0,
  onlyScans: false,
  precision: PRECISION,
  bearingBack: null,
  aim: null,
  turn,
});

describe('adjustableStations', () => {
  it('takes the stations whose place, height and precision the job knows, and that aren\'t in doubt, with the nail of their aim', () => {
    const stations = adjustableStations([
      { ...placed(1, at(0, 0)), aim: { bearing: 0.5, nail: 77 } },
      { ...placed(2, at(10, 0)), state: 'near' },
      { ...placed(3, at(20, 0)), state: 'unchecked' },
      { ...placed(4, at(30, 0)), state: 'far' },
      { ...placed(5, at(40, 0)), isDoubtful: true },
      { ...placed(6, at(50, 0)), precision: null },
      { ...placed(7, { ...at(60, 0), z: null }) },
      { ...placed(8, at(70, 0)), place: null, state: 'nowhere' },
    ]);
    expect(stations.map(({ record, aim }) => [record, aim])).toEqual([
      [1, 77],
      [2, null],
      [3, null],
    ]);
    expect(stations[0]).toEqual({ record: 1, place: at(0, 0), precision: PRECISION, aim: 77 });
  });
});

describe('movedOverlaps', () => {
  const own = [placed(21, at(0, 0)), placed(22, at(30, 0)), placed(23, at(30, 40))];
  const overlap = (from: number, to: number): OverlapTie => ({ from, to, shift: [0.001, 0.002, 0.003], turn: 0.0001, covariance: Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? 1e-6 : 0)) });

  it('takes a scan along with the station it follows, and back with its own', () => {
    // 21 turned 0.001 rad clockwise, as its directions; 22 moved 10 mm east and 5 mm up.
    const now = [placed(21, at(0, 0), 0.001), placed(22, { ...at(30, 0), x: at(30, 0).x + 0.01, z: at(30, 0).z! + 0.005 }), own[2]];
    const [moved] = movedOverlaps([overlap(21, 22)], own, now);
    // 22's scan follows 21's, turned 0.001 rad the other way about a point 30 m east of it: 30 mm south, less its own 10 mm east.
    expect(moved.shift.map((part) => Number(part.toFixed(9)))).toEqual([-0.009, -0.028, -0.002]);
    expect(moved.turn).toBeCloseTo(0.0001 - 0.001, 12);
    expect(moved.covariance).toEqual(overlap(21, 22).covariance);
  });

  it('agrees with the adjustment: the scans of a station a correction turned are turned back, and nothing else moves', () => {
    // 23 is tied by its scans alone, which fit where the job put them; a correction turns it 0.001 rad clockwise, and its scans with it.
    const { stations, ties, overlaps } = survey(new Map());
    const jobs = stations.map((station) => placed(station.record, station.place));
    const turned = jobs.map((station) => (station.record === 23 ? { ...station, turn: 0.001 } : station));
    const adjustment = adjustStations(stations, ties.filter(({ station }) => station !== 23), movedOverlaps(overlaps, jobs, turned))!;
    const back = adjustment.stations.find(({ record }) => record === 23)!;
    expect(back.turn).toBeCloseTo(0.001, 7);
    expect(Math.hypot(...back.shift)).toBeLessThan(1e-5);
    expect(proposed(adjustment)).toEqual(['23 turn']);
    expect(adjustment.misfits.filter(({ isLeftOut }) => isLeftOut)).toEqual([]);
  });

  it('leaves an overlap whose stations stay as it was', () => {
    expect(movedOverlaps([overlap(21, 23)], own, [own[0], placed(22, at(31, 0)), own[2]])).toEqual([overlap(21, 23)]);
  });
});

describe('a station that stands on a nail an earlier one measured', () => {
  // Station 31 stands on a given nail and its circle is turned 0.002 rad too far: the nail 43 it measured lies off by as much. Station 32 stood on
  // that nail where it truly is, and turned its circle to 31's nail: it follows 31's correction, and needs none of its own.
  const turn = 0.002;
  const s1 = at(0, 0);
  const truth = at(40, 30, 0.5);
  const [mx, my] = rotate(truth.x - s1.x, truth.y - s1.y, -turn);
  const m = { x: s1.x + mx, y: s1.y + my, z: truth.z };
  const given = new Map<number, GridPlace>([[41, s1], [42, at(60, 0)], [44, at(-30, 40)]]);
  const shoot = (station: number, s: GridPlace, d: readonly number[], t: number, nail: number, n: GridPlace, from: number | null, shot: number): StationTie => {
    const [rx, ry] = rotate(n.x - s.x - d[0], n.y - s.y - d[1], -t);
    return { station, kind: 'shot', shot, nail, seen: { x: s.x + rx, y: s.y + ry, z: n.z! - d[2] }, at: n, from };
  };
  const d2 = [truth.x - m.x, truth.y - m.y, 0];
  const t2 = angle(truth, s1) - angle(m, s1);
  const ties: StationTie[] = [
    { station: 31, kind: 'on', shot: null, nail: 41, seen: s1, at: s1, from: null },
    shoot(31, s1, [0, 0, 0], turn, 42, given.get(42)!, null, 1001),
    shoot(31, s1, [0, 0, 0], turn, 44, given.get(44)!, null, 1002),
    { station: 32, kind: 'on', shot: null, nail: 43, seen: m, at: m, from: 31 },
    shoot(32, m, d2, t2, 41, s1, null, 1003),
    shoot(32, m, d2, t2, 42, given.get(42)!, null, 1004),
  ];
  const overlaps: OverlapTie[] = [
    { from: 31, to: 32, shift: [d2[0] + turn * (m.y - s1.y), d2[1] - turn * (m.x - s1.x), 0], turn: t2 - turn, covariance: [1e-6, 0, 0, 0, 0, 1e-6, 0, 0, 0, 0, 1e-6, 0, 0, 0, 0, 1e-10] },
  ];
  const stations: AdjustingStation[] = [
    { record: 31, place: s1, precision: PRECISION, aim: 42 },
    { record: 32, place: m, precision: PRECISION, aim: 41 },
  ];

  it('proposes the earlier station alone: the later one follows its nail and its aim', () => {
    const adjustment = adjustStations(stations, ties, overlaps)!;
    const [first, second] = adjustment.stations;
    expect(Math.abs(first.turn - turn)).toBeLessThan(2e-5);
    expect(Math.hypot(...second.shift)).toBeLessThan(0.0005);
    expect(Math.abs(second.turn)).toBeLessThan(2e-5);
    expect(proposed(adjustment)).toEqual(['31 turn']);
  });
});
