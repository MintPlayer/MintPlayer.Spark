import { stationShifts } from './job-corrections';
import type { GridPlace } from './job-station';
import type { InstrumentPrecision, StationPlace, StationTie } from './job-total-station';
import { cholesky, choleskyInverse, choleskySolve } from './least-squares';

/**
 * The adjustment of a job's stations (docs/mercator_field_scans_PRD.md D37): every tie of a station to a nail and every overlap between two of
 * its scans in one least-squares solution, for each station's shift, height and turn, with how certain each is. A station's correction moves
 * everything it measured: a point P by d + θ·k×(P − s), with s its place, d its shift and height and θ its turn, counter-clockwise. A nail
 * measured from a station moves with it; a nail whose place the job was given stays where it is: the job's frame is its given points.
 *
 * Each observation is weighed by the instrument's own precision: a distance by its millimetre and millionths, a direction by its angles' 1″ at
 * the distance, and a nail or a target off centre by the centring the job has. A height as measured with a tape, an instrument's or a target's,
 * by INSTRUMENT_HEIGHT. An overlap by what its match says of itself, but never better than OVERLAP_FLOOR.
 */

/**
 * A station the adjustment corrects: where the job puts it, how precisely its instrument measures, and the nail of its aim (`StationPlace.aim`),
 * which it turns with; null for a free station.
 */
export interface AdjustingStation {
  readonly record: number;
  readonly place: GridPlace;
  readonly precision: InstrumentPrecision;
  readonly aim: number | null;
}

/**
 * Two scans matched where they overlap: how the scan of station `to` has to move, about that station, to lie on the scan of station `from`
 * (east, north and up in metres; the turn in radians, counter-clockwise), and the covariance of those four, 4 × 4 row by row.
 */
export interface OverlapTie {
  readonly from: number;
  readonly to: number;
  readonly shift: readonly [number, number, number];
  readonly turn: number;
  readonly covariance: readonly number[];
}

/**
 * What the adjustment makes of a station: its own correction, beyond what it inherits from the nails it stands on and turned to, which follow
 * the stations that measured them.
 */
export interface StationCorrection {
  readonly record: number;
  /** East, north and up, in metres. */
  readonly shift: readonly [number, number, number];
  /** In radians, counter-clockwise about the station. */
  readonly turn: number;
  /** East, north, up and the turn, 4 × 4 row by row. */
  readonly covariance: readonly number[];
  /** What was measured fixes its plan, its height and its turn: an unknown nothing fixes keeps a guess of a metre, which says nothing. */
  readonly fixes: { readonly plan: boolean; readonly height: boolean; readonly turn: boolean };
  /** Each part that is clearly larger than its uncertainty, beyond what chance gives one time in a thousand: a correction to propose. */
  readonly proposes: { readonly plan: boolean; readonly height: boolean; readonly turn: boolean };
}

/** What is left of an observation after the adjustment. */
export interface AdjustedMisfit {
  readonly kind: StationTie['kind'] | 'overlap';
  /** The station of a tie, or the `to` of an overlap. */
  readonly station: number;
  /** The nail of a tie, or the `from` of an overlap. */
  readonly other: number;
  /** In metres, in plan, and in height: null without one. */
  readonly plan: number;
  readonly height: number | null;
  /**
   * The largest of its parts over the uncertainty of that part's misfit (Baarda's w): beyond 3.29 one time in a thousand by chance. 0 for one
   * left out, and for one that nothing else checks.
   */
  readonly test: number;
  /** Left out, as the least likely observation while one lay beyond chance: what carries an error. */
  readonly isLeftOut: boolean;
  /** Left out with another that disagrees with it as much, and only it checks: one of them is wrong, and nothing says which. */
  readonly isConflict: boolean;
}

export interface JobAdjustment {
  /** In the order they were given. */
  readonly stations: readonly StationCorrection[];
  readonly misfits: readonly AdjustedMisfit[];
  /** Σ of the squared misfits of unit weight over the redundancy, the observations left out not counted: about 1 when the weights tell the truth. NaN without any redundancy. */
  readonly varianceFactor: number;
  /** Observations less what the unknowns take: the sum of the redundancy numbers. */
  readonly redundancy: number;
}

/** The states of a station whose place the adjustment can take: its nails checked it, near enough, or nothing could. */
const ADJUSTABLE: ReadonlySet<StationPlace['state']> = new Set(['confirmed', 'near', 'unchecked']);

/**
 * The stations of a read that the adjustment corrects: placed, with a height and the instrument's precision, and not in doubt. A station far
 * from its nails, on a nail of two places or placed nowhere is left out: the job doesn't know where it stood.
 */
export function adjustableStations(places: readonly StationPlace[]): AdjustingStation[] {
  return places.flatMap((station) =>
    station.place === null || station.place.z === null || station.precision === null || station.isDoubtful || !ADJUSTABLE.has(station.state)
      ? []
      : [{ record: station.record, place: station.place, precision: station.precision, aim: station.aim?.nail ?? null }],
  );
}

/**
 * The overlaps matched where the job's own stations put the scans (`own`), as they are once the corrections move those stations (`now`): a
 * scan moves with its station (D23). When A's scan turns by α about A, B's has to follow it by α·k×(s_B − s_A) and turn by as much; when B's
 * own scan moves, the shift that put it on A's is that much less.
 */
export function movedOverlaps(overlaps: readonly OverlapTie[], own: readonly StationPlace[], now: readonly StationPlace[]): OverlapTie[] {
  const moves = new Map(stationShifts(own, now).map((shift) => [shift.record, shift]));
  const places = new Map(own.map((station) => [station.record, station.place]));
  return overlaps.map((overlap) => {
    const [a, b] = [moves.get(overlap.from), moves.get(overlap.to)];
    const [sa, sb] = [places.get(overlap.from), places.get(overlap.to)];
    if ((a === undefined && b === undefined) || sa == null || sb == null) return overlap;
    // The shifts' turns are clockwise, as the directions; an overlap's is counter-clockwise.
    const [ax, ay, az, alpha] = a === undefined ? [0, 0, 0, 0] : [a.dx, a.dy, a.dz, -a.turn];
    const [bx, by, bz, beta] = b === undefined ? [0, 0, 0, 0] : [b.dx, b.dy, b.dz, -b.turn];
    const [x, y, z] = overlap.shift;
    return {
      ...overlap,
      shift: [x + ax - bx - alpha * (sb.y - sa.y), y + ay - by + alpha * (sb.x - sa.x), z + az - bz],
      turn: overlap.turn + alpha - beta,
    };
  });
}

/** A height measured with a tape: an instrument's above its nail, a target's above its point. */
const INSTRUMENT_HEIGHT = 0.002;
/** An overlap is never trusted better than this, in plan, in height and in its turn: what the scans themselves are placed by. */
const OVERLAP_FLOOR = [0.001, 0.001, 0.001, 2 * (Math.PI / 648_000)];
/** A nail and a target are never taken for better centred than this. */
const LEAST_CENTRING = 0.001;
/** What every unknown is held to before anything was measured: a metre and a tenth of a radian, which fixes nothing but keeps the solution. */
const GUESS = [1, 1, 1, 0.1];
/** Fixed: its uncertainty is under a tenth of the guess's. */
const FIXED = 0.1;
/** Beyond chance one time in a thousand: one part (normal), and a plan's two together (χ² of 2). */
const SIGNIFICANT_ONE = 3.29;
const SIGNIFICANT_TWO = 13.82;

/** A linear combination of unknowns, by index. */
type Row = Map<number, number>;

interface Group {
  readonly kind: AdjustedMisfit['kind'];
  readonly station: number;
  readonly other: number;
  readonly rows: readonly Row[];
  readonly values: readonly number[];
  /** The factor L of the rows' covariance, k × k. */
  readonly l: Float64Array;
  readonly plan: readonly number[];
  readonly height: number | null;
}

/**
 * Adjusts the stations. `ties` and `overlaps` that name a station that isn't among `stations` are left out; a nail measured from such a station
 * counts as given. Null when the normal equations can't be solved, which the guesses keep from happening.
 */
export function adjustStations(stations: readonly AdjustingStation[], ties: readonly StationTie[], overlaps: readonly OverlapTie[]): JobAdjustment | null {
  const indexOf = new Map(stations.map((station, i) => [station.record, i]));
  const byRecord = new Map(stations.map((station) => [station.record, station]));
  const groups: Group[] = [];
  // The shots a free station found its place by have an orientation of their own, after the stations' four unknowns each: as a direction set
  // has in a network. Its scans turn with the station's own turn, which only they fix.
  const orientationOf = new Map<number, number>();
  for (const tie of ties) {
    if (tie.kind === 'resection' && indexOf.has(tie.station) && !orientationOf.has(tie.station)) orientationOf.set(tie.station, 4 * stations.length + orientationOf.size);
  }

  /** How the correction of station `record` moves the point P: three rows, for east, north and up; turned about the unknown `turnAt`. */
  const moves = (record: number | null, p: GridPlace, sign: number, turnAt?: number): [Row, Row, Row] => {
    const [x, y, z]: [Row, Row, Row] = [new Map(), new Map(), new Map()];
    const index = record === null ? undefined : indexOf.get(record);
    if (index === undefined) return [x, y, z];
    const s = byRecord.get(record!)!.place;
    const turn = turnAt ?? 4 * index + 3;
    x.set(4 * index, sign).set(turn, -sign * (p.y - s.y));
    y.set(4 * index + 1, sign).set(turn, sign * (p.x - s.x));
    z.set(4 * index + 2, sign);
    return [x, y, z];
  };
  const sum = (...rows: { readonly row: Row; readonly times: number }[]): Row => {
    const out: Row = new Map();
    for (const { row, times } of rows) for (const [at, value] of row) out.set(at, (out.get(at) ?? 0) + times * value);
    return out;
  };
  const push = (group: Omit<Group, 'l'>, sigmas: readonly number[]): void => {
    const covariance = new Float64Array(sigmas.length * sigmas.length);
    sigmas.forEach((sigma, i) => (covariance[i * sigmas.length + i] = sigma * sigma));
    groups.push({ ...group, l: cholesky(sigmas.length, covariance)! });
  };

  for (const tie of ties) {
    const station = byRecord.get(tie.station);
    if (station === undefined) continue;
    const { precision, place: s } = station;
    const centring = Math.max(precision.centring, LEAST_CENTRING);
    // The station's correction moves where it sees the nail; the correction of the station that measured the nail moves the nail.
    const [qx, qy, qz] = moves(tie.station, tie.kind === 'on' ? s : tie.seen, 1, tie.kind === 'resection' ? orientationOf.get(tie.station) : undefined);
    const [nx, ny, nz] = moves(tie.from, tie.at, -1);
    const x = sum({ row: qx, times: 1 }, { row: nx, times: 1 });
    const y = sum({ row: qy, times: 1 }, { row: ny, times: 1 });
    const z = sum({ row: qz, times: 1 }, { row: nz, times: 1 });
    const [ex, ey] = [tie.at.x - tie.seen.x, tie.at.y - tie.seen.y];
    const hasHeight = tie.at.z !== null && tie.seen.z !== null && s.z !== null;
    const ez = hasHeight ? tie.at.z! - tie.seen.z! : 0;
    const base = { kind: tie.kind, station: tie.station, other: tie.nail };
    if (tie.kind === 'on') {
      push({ ...base, rows: hasHeight ? [x, y, z] : [x, y], values: hasHeight ? [ex, ey, ez] : [ex, ey], plan: [0, 1], height: hasHeight ? 2 : null }, hasHeight ? [centring, centring, INSTRUMENT_HEIGHT] : [centring, centring]);
      continue;
    }
    // A reading: along its line and across it, which the distance and the angle measure apart.
    const reach = Math.hypot(tie.seen.x - s.x, tie.seen.y - s.y);
    if (reach < 0.1) continue;
    const [ux, uy] = [(tie.seen.x - s.x) / reach, (tie.seen.y - s.y) / reach];
    const across = sum({ row: x, times: -uy }, { row: y, times: ux });
    const acrossSigma = Math.hypot(precision.angle * reach, centring);
    if (tie.kind === 'aim') {
      push({ ...base, rows: [across], values: [-uy * ex + ux * ey], plan: [0], height: null }, [acrossSigma]);
      continue;
    }
    const along = sum({ row: x, times: ux }, { row: y, times: uy });
    const alongSigma = Math.hypot(precision.distance + precision.ppm * 1e-6 * reach, centring);
    const rows = [along, across, ...(hasHeight ? [z] : [])];
    const values = [ux * ex + uy * ey, -uy * ex + ux * ey, ...(hasHeight ? [ez] : [])];
    const sigmas = [alongSigma, acrossSigma, ...(hasHeight ? [Math.hypot(precision.angle * reach, INSTRUMENT_HEIGHT)] : [])];
    push({ ...base, rows, values, plan: [0, 1], height: hasHeight ? 2 : null }, sigmas);
  }

  for (const overlap of overlaps) {
    const [a, b] = [indexOf.get(overlap.from), indexOf.get(overlap.to)];
    if (a === undefined || b === undefined || a === b || overlap.covariance.length !== 16 || !overlap.covariance.every(Number.isFinite)) continue;
    const [sa, sb] = [stations[a].place, stations[b].place];
    // d_B − d_A − θ_A·k×(s_B − s_A) = the shift, θ_B − θ_A = the turn.
    const x: Row = new Map([[4 * b, 1], [4 * a, -1], [4 * a + 3, sb.y - sa.y]]);
    const y: Row = new Map([[4 * b + 1, 1], [4 * a + 1, -1], [4 * a + 3, -(sb.x - sa.x)]]);
    const z: Row = new Map([[4 * b + 2, 1], [4 * a + 2, -1]]);
    const turn: Row = new Map([[4 * b + 3, 1], [4 * a + 3, -1]]);
    const hasHeight = sa.z !== null && sb.z !== null;
    const parts = hasHeight ? [0, 1, 2, 3] : [0, 1, 3];
    const covariance = new Float64Array(parts.length * parts.length);
    parts.forEach((i, r) => parts.forEach((j, c) => (covariance[r * parts.length + c] = overlap.covariance[i * 4 + j] + (i === j ? OVERLAP_FLOOR[i] ** 2 : 0))));
    const l = cholesky(parts.length, covariance);
    if (l === null) continue;
    const all = [x, y, z, turn];
    groups.push({
      kind: 'overlap',
      station: overlap.to,
      other: overlap.from,
      rows: parts.map((i) => all[i]),
      values: parts.map((i) => (i === 3 ? overlap.turn : overlap.shift[i])),
      l,
      plan: [0, 1],
      height: hasHeight ? 2 : null,
    });
  }

  const n = 4 * stations.length + orientationOf.size;
  const guesses = Float64Array.from({ length: n }, (_, i) => (i < 4 * stations.length ? GUESS[i % 4] : GUESS[3]));
  const white = groups.map(whitened);
  // Baarda's data snooping: the observation whose misfit is the least likely, over its own uncertainty, is left out and the rest solved again,
  // as long as one lies beyond chance. What carries an error (a station set up over another nail than its name's, a height mistyped) would
  // otherwise pull the stations it touches, and through them the others, toward it.
  const rejected = new Set<number>();
  const conflicts = new Set<number>();
  let solved = solveGroups(guesses, white, rejected);
  if (solved === null) return null;
  while (rejected.size < groups.length / 2) {
    let worst = -1;
    for (let g = 0; g < groups.length; g++) if (!rejected.has(g) && (worst === -1 || solved.tests[g] > solved.tests[worst])) worst = g;
    if (worst === -1 || !(solved.tests[worst] > SIGNIFICANT_ONE)) break;
    // Observations that only check each other disagree as much as each other: nothing says which one is wrong. Each is left out, as a
    // conflict, rather than the difference split between them.
    const { tests } = solved;
    const tied = tests.flatMap((test, g) => (g !== worst && !rejected.has(g) && Math.abs(test - tests[worst]) <= TIED * tests[worst] ? [g] : []));
    for (const g of [worst, ...tied]) rejected.add(g);
    if (tied.length > 0) for (const g of [worst, ...tied]) conflicts.add(g);
    const again = solveGroups(guesses, white, rejected);
    if (again === null) {
      for (const g of [worst, ...tied]) rejected.delete(g);
      break;
    }
    solved = again;
  }
  const { values, covariance, tests, redundancy, squares } = solved;

  const misfits = groups.map((group, g): AdjustedMisfit => {
    const left = group.rows.map((row, r) => [...row].reduce((total, [i, a]) => total + a * values[i], 0) - group.values[r]);
    return {
      kind: group.kind,
      station: group.station,
      other: group.other,
      plan: Math.hypot(...group.plan.map((r) => left[r])),
      height: group.height === null ? null : Math.abs(left[group.height]),
      test: tests[g],
      isLeftOut: rejected.has(g),
      isConflict: conflicts.has(g),
    };
  });

  const corrections = stations.map((station, k): StationCorrection => {
    // What the solution moves the station's measurements by, less what it inherits: the reader moves a station on a nail with that nail, and
    // turns it by as much as the bearing to its aim changed (M8). Its own correction is the rest, and what is proposed.
    const at = 4 * k;
    const own: Row[] = [0, 1, 2, 3].map((i) => new Map([[at + i, 1]]));
    const s = station.place;
    const on = ties.find((tie) => tie.station === station.record && tie.kind === 'on');
    if (on !== undefined && on.from !== null) {
      moves(on.from, on.at, -1).forEach((row, i) => (own[i] = sum({ row: own[i], times: 1 }, { row, times: 1 })));
    }
    const aim = station.aim === null ? undefined : ties.find((tie) => tie.station === station.record && tie.nail === station.aim && tie.kind !== 'on');
    const reach = aim === undefined ? 0 : (aim.at.x - s.x) ** 2 + (aim.at.y - s.y) ** 2;
    if (aim !== undefined && reach > 0.01) {
      // The bearing's change, counter-clockwise: (Δx·(δN_y − d_y) − Δy·(δN_x − d_x)) / D², d the station's whole move.
      const [nx, ny] = moves(aim.from, aim.at, 1);
      const [ex, ey] = [(aim.at.x - s.x) / reach, (aim.at.y - s.y) / reach];
      own[3] = sum({ row: own[3], times: 1 }, { row: ny, times: -ex }, { row: new Map([[at + 1, 1]]), times: ex }, { row: nx, times: ey }, { row: new Map([[at, 1]]), times: -ey });
    }
    const [dx, dy, dz, theta] = own.map((row) => [...row].reduce((total, [i, a]) => total + a * values[i], 0));
    const c = Array.from({ length: 16 }, (_, i) => {
      let total = 0;
      for (const [p, a] of own[Math.floor(i / 4)]) for (const [q, b] of own[i % 4]) total += a * b * covariance[p * n + q];
      return total;
    });
    const fixes = {
      plan: Math.sqrt(Math.max(c[0], c[5])) < FIXED * GUESS[0],
      height: Math.sqrt(c[10]) < FIXED * GUESS[2],
      turn: Math.sqrt(c[15]) < FIXED * GUESS[3],
    };
    // The plan's two parts together: dᵀ·C⁻¹·d, C the 2 × 2 of east and north.
    const determinant = c[0] * c[5] - c[1] * c[4];
    const planTest = determinant > 0 ? (dx * dx * c[5] - 2 * dx * dy * c[1] + dy * dy * c[0]) / determinant : 0;
    return {
      record: station.record,
      shift: [dx, dy, dz],
      turn: theta,
      covariance: c,
      fixes,
      proposes: {
        plan: fixes.plan && planTest > SIGNIFICANT_TWO,
        height: fixes.height && station.place.z !== null && Math.abs(dz) > SIGNIFICANT_ONE * Math.sqrt(c[10]),
        turn: fixes.turn && Math.abs(theta) > SIGNIFICANT_ONE * Math.sqrt(c[15]),
      },
    };
  });
  return { stations: corrections, misfits, varianceFactor: redundancy > 0.5 ? squares / redundancy : Number.NaN, redundancy };
}

interface WhiteRow {
  readonly row: Row;
  readonly value: number;
}

interface Solved {
  readonly values: Float64Array;
  readonly covariance: Float64Array;
  /** Each group's largest misfit over its own uncertainty (Baarda's w); 0 for one left out, and for one nothing else checks. */
  readonly tests: readonly number[];
  /** Σ of the redundancy numbers of the groups kept: observations less what the unknowns take. */
  readonly redundancy: number;
  readonly squares: number;
}

/** A group whose misfit is checked by less than this share of it is not tested: nothing else says whether it is right. */
const LEAST_REDUNDANCY = 0.01;
/** Two tests this close are the same: the observations only check each other. */
const TIED = 1e-3;

/** Solves with the groups that aren't left out; the guesses, one for each unknown, keep the normal equations positive definite. */
function solveGroups(guesses: Float64Array, white: readonly (readonly WhiteRow[])[], rejected: ReadonlySet<number>): Solved | null {
  const n = guesses.length;
  const matrix = new Float64Array(n * n);
  const vector = new Float64Array(n);
  white.forEach((rows, g) => {
    if (rejected.has(g)) return;
    for (const { row, value } of rows) {
      for (const [i, a] of row) {
        vector[i] += a * value;
        for (const [j, b] of row) matrix[i * n + j] += a * b;
      }
    }
  });
  for (let i = 0; i < n; i++) matrix[i * n + i] += 1 / guesses[i] ** 2;
  const factor = cholesky(n, matrix);
  if (factor === null) return null;
  const values = choleskySolve(n, factor, vector);
  const covariance = choleskyInverse(n, factor);
  let redundancy = 0;
  let squares = 0;
  const tests = white.map((rows, g) => {
    if (rejected.has(g)) return 0;
    let test = 0;
    for (const { row, value } of rows) {
      // The misfit of a row of unit weight, and its own variance: 1 − aᵀ·N⁻¹·a, the share of it the other observations check.
      let fitted = 0;
      let taken = 0;
      for (const [i, a] of row) {
        fitted += a * values[i];
        for (const [j, b] of row) taken += a * b * covariance[i * n + j];
      }
      const misfit = fitted - value;
      const share = 1 - taken;
      redundancy += Math.max(0, share);
      squares += misfit * misfit;
      if (share > LEAST_REDUNDANCY) test = Math.max(test, Math.abs(misfit) / Math.sqrt(share));
    }
    return test;
  });
  return { values, covariance, tests, redundancy, squares };
}

/** A group's rows made independent and of unit weight: L⁻¹·A and L⁻¹·ℓ. */
function whitened(group: Group): WhiteRow[] {
  const k = group.rows.length;
  const out: { row: Row; value: number }[] = [];
  for (let i = 0; i < k; i++) {
    const row: Row = new Map(group.rows[i]);
    let value = group.values[i];
    for (let j = 0; j < i; j++) {
      const times = group.l[i * k + j];
      for (const [at, a] of out[j].row) row.set(at, (row.get(at) ?? 0) - times * a);
      value -= times * out[j].value;
    }
    const pivot = group.l[i * k + i];
    for (const [at, a] of row) row.set(at, a / pivot);
    out.push({ row, value: value / pivot });
  }
  return out;
}
