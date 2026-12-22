import type { GridPlace } from './job-station';

// Where the stations of a total station stood (docs/mercator_survey_upload_PRD.md D16, F11). A surveyor first measures every nail from
// the others, and then works from each of them. So the nails are a network that checks itself: a station is right when the nails it shot
// lie where the network has them. The stations are placed here one after the other, as they were set up, and every other measurement
// hangs on them.
//
// Nothing is adjusted: a station that fits stays on the nail the instrument used, and the differences are not spread over the network.
// The coordinates would be others than the instrument's own, and 761 points of the real jobs came out wrong that way instead of 222.
//
// The instrument turned its circle when it was set up: to the bearing from the coordinates it had of its nail to those of the nail of its
// shot back (the JobXML's orientation correction is that bearing less the circle: field scans PRD §8, "M8: the turn"). A
// correction that moves either nail turns the station by as much as that bearing changes (docs/mercator_field_scans_PRD.md D33), and so
// every station set up on a point it measured, one after the other.

/** How far a nail may lie from where its station saw it: the owner's measure for a network of nails. */
const NEAR = 0.005;
/** Beyond this the nails don't fit at all: the station stood somewhere else, or on another nail of that name. */
const WRONG = 0.1;

/** A point of the job, as far as a station can stand on it or shoot it. */
export interface NetworkPoint {
  /** Its place in the file: a station only knows what came before it. */
  readonly order: number;
  /** Every name it has had, as typed at the time. The last one is its name now. */
  readonly names: readonly string[];
  readonly isDeleted: boolean;
  /** A point of its own, and not only a shot back to one. */
  readonly isNormal: boolean;
  /** Where it is, for a point that was typed in or measured with GPS. */
  readonly given: GridPlace | null;
  /** For a point that was measured from a station: which one, and where that puts it. */
  readonly seen: { readonly from: NetworkStation; readonly at: (station: GridPlace, turn: number) => GridPlace } | null;
}

export interface NetworkStation {
  readonly order: number;
  /** The name of its nail, as typed when it was set up. */
  readonly name: string;
  /** A free station stands on no nail: the instrument computed its place, which is null when the job doesn't have it. */
  readonly free: { readonly place: GridPlace | null } | null;
  /** Its shots back to other nails. */
  readonly shots: readonly NetworkPoint[];
  /**
   * Its aim in the job without corrections (`PlacedStation.aim`): the station turns by as much as the bearing to that same nail differs now.
   * Absent or null, it keeps its directions: a free station, one whose bearing back a user typed in.
   */
  readonly aim?: NetworkAim | null;
  /**
   * The name of its first shot back, also of one measured by its angles alone, which checks nothing and isn't among `shots`: the instrument
   * was turned to a nail of that name all the same. Absent, the name of its first shot back in `shots`.
   */
  readonly turnedTo?: string;
  /**
   * A correction of its own (docs/mercator_field_scans_PRD.md D37): it stood this far east, north and up of where its nail or the instrument
   * puts it, in metres. Everything it measured moves along, and a station on a nail turns with its aim from there.
   */
  readonly shift?: { readonly x: number; readonly y: number; readonly z: number };
}

/** Where a station on a nail turned its circle to: a nail it shot back to, and the bearing from the station to it. */
export interface NetworkAim {
  /** In radians from north, clockwise. */
  readonly bearing: number;
  readonly nail: NetworkPoint;
}

export interface PlacedStation {
  /**
   * - `confirmed`: the nails it shot lie within 5 mm, or the network shows which nail it stood on;
   * - `near`: they lie up to 10 cm off. None of 3,956 real points of such stations was wrong;
   * - `unchecked`: it shot no nail with a known place, or is a free station with a single shot;
   * - `far`: they lie more than 10 cm off, and no other nail fits;
   * - `nowhere`: no point before it has its name, and its shots say nothing.
   */
  readonly state: 'confirmed' | 'near' | 'unchecked' | 'far' | 'nowhere';
  /** Null for `far` and `nowhere`: points that can be metres off have no business in a drawing. */
  readonly place: GridPlace | null;
  /** How far the nail that fits worst lies off, in metres; null when there is none. */
  readonly miss: number | null;
  /** The name of the nail that lies that far off (its last name); null when `miss` is. */
  readonly missNail: string | null;
  /** Two nails more than 10 cm apart have its name, and no shot says on which it stood: the last one measured is only a guess. */
  readonly hasTwoNails: boolean;
  /** Its place is such a guess, or hangs on one. */
  readonly isDoubtful: boolean;
  /** The nail of its first shot back, and the bearing to it from its place, as the instrument would have turned its circle; null without either. */
  readonly aim: NetworkAim | null;
  /** How far its directions are turned, because the bearing to its aim's nail changed since the job was read without corrections: 0 without any. */
  readonly turn: number;
  /**
   * The nail it was set up over, when the network knows which: null for a free station, one placed where two of its shots agree, and one
   * without a place (docs/mercator_field_scans_PRD.md D37).
   */
  readonly nail: NetworkPoint | null;
  /** Each of its shots back with the nail it was found to be: with `nail`, what ties it to the nails in the adjustment (D37). Empty without a place. */
  readonly ties: readonly NetworkTie[];
}

/** A shot back, and the nail it hit. */
export interface NetworkTie {
  readonly shot: NetworkPoint;
  readonly nail: NetworkPoint;
}

export interface Network {
  readonly stations: ReadonlyMap<NetworkStation, PlacedStation>;
  placeOf(point: NetworkPoint): GridPlace | null;
}

/** A shot back to a nail: which one, and how far it lies from where its station saw it. */
interface Sight {
  readonly shot: NetworkPoint;
  readonly nail: NetworkPoint;
  readonly miss: number;
}

const apart = (a: GridPlace, b: GridPlace): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Places every station, in the order they were set up. */
export function solveNetwork(points: readonly NetworkPoint[], stations: readonly NetworkStation[]): Network {
  const placed = new Map<NetworkStation, PlacedStation>();
  const placeOf = (point: NetworkPoint): GridPlace | null => {
    if (point.seen === null) return point.given;
    const station = placed.get(point.seen.from);
    return station === undefined || station.place === null ? null : point.seen.at(station.place, station.turn);
  };
  /** The nails a station was put on by a guess. */
  const guessed = new Set<NetworkPoint>();
  // What hangs on a guess, or is one, proves nothing about it: from a nail measured there, the shot back to the guessed nail always fits,
  // whichever of the two it was. In one real survey 58 points lay 34 m off that way, without a mark.
  const isShaky = (point: NetworkPoint): boolean => guessed.has(point) || (point.seen !== null && placed.get(point.seen.from)?.isDoubtful === true);
  const named = new Map<string, NetworkPoint[]>();
  for (const point of [...points].sort((a, b) => a.order - b.order)) {
    for (const name of new Set(point.names)) named.set(name, [...(named.get(name) ?? []), point]);
  }

  for (const station of [...stations].sort((a, b) => a.order - b.order)) {
    const nails = new Map<NetworkPoint, GridPlace>();
    for (const point of points) {
      const place = point.order < station.order ? placeOf(point) : null;
      if (place !== null) nails.set(point, place);
    }
    const isShot = new Set(station.shots);
    const namedNails = (name: string | undefined): NetworkPoint[] => (named.get(name ?? '') ?? []).filter((point) => nails.has(point) && !isShot.has(point));
    const live = (point: NetworkPoint): boolean => !point.isDeleted;
    const sights = station.shots
      .map((shot) => ({ shot, nails: namedNails(shot.names.at(-1)).filter(live) }))
      .filter((sight) => sight.nails.length > 0);

    /** The nail of each shot that lies nearest to where a station at `at`, turned by `turn`, sees it, and how far off. */
    const seenFrom = (at: GridPlace, turn: number): Sight[] =>
      sights.map((sight) => {
        const seen = sight.shot.seen!.at(at, turn);
        return sight.nails.map((nail) => ({ shot: sight.shot, nail, miss: apart(seen, nails.get(nail)!) })).reduce((a, b) => (b.miss < a.miss ? b : a));
      });
    const bearingTo = (at: GridPlace, nail: NetworkPoint): number => {
      const place = nails.get(nail)!;
      return Math.atan2(place.x - at.x, place.y - at.y);
    };
    /**
     * The aim of a station at `at`: the nail of its aim in the job without corrections, so that a correction never changes which nail it is.
     * Else the nail the instrument turned to: of the nails with the name of its first shot back (`turnedTo`), the last point of its own, or
     * else the first shot back to it. That rule explains the JobXML's orientation correction at all 89 real stations where the nails tell it apart; the
     * one nearest to where the shot lands, at 74 (field scans PRD §8, "M8: the turn").
     */
    const aimFrom = (at: GridPlace): NetworkAim | null => {
      const kept = station.aim?.nail;
      if (kept !== undefined && nails.has(kept)) return { bearing: bearingTo(at, kept), nail: kept };
      const name = station.turnedTo ?? sights.at(0)?.shot.names.at(-1);
      const candidates = name === undefined ? [] : namedNails(name).filter(live);
      const nail = candidates.filter((point) => point.isNormal).at(-1) ?? candidates.at(0);
      return nail === undefined ? null : { bearing: bearingTo(at, nail), nail };
    };
    /**
     * How far a station at `at` is turned: by as much as the bearing to the nail of its aim changed. Exactly 0 without an aim, when that nail
     * has no place now, and when nothing moved.
     */
    const turnAt = (at: GridPlace): number => {
      const aim = station.aim;
      if (aim === undefined || aim === null || !nails.has(aim.nail)) return 0;
      const bearing = bearingTo(at, aim.nail);
      return bearing === aim.bearing ? 0 : Math.atan2(Math.sin(bearing - aim.bearing), Math.cos(bearing - aim.bearing));
    };
    const worst = (seen: readonly Sight[]): number => Math.max(...seen.map(({ miss }) => miss));
    const worstNail = (seen: readonly Sight[]): string | null => (seen.length === 0 ? null : (seen.reduce((a, b) => (b.miss > a.miss ? b : a)).nail.names.at(-1) ?? null));
    const settle = (state: PlacedStation['state'], place: GridPlace | null, miss: number | null, more: { readonly hasTwoNails?: boolean; readonly on?: NetworkPoint; readonly stood?: NetworkPoint; readonly seen?: readonly Sight[]; readonly at?: GridPlace } = {}): void => {
      // The doubt of the nail it stands on goes along, unless a nail that has none fits: then that one shows where it stood.
      const isOnDoubt = more.on !== undefined ? isShaky(more.on) : (more.seen ?? []).some(({ nail }) => isShaky(nail));
      const isProven = (more.seen ?? []).some(({ nail, miss: off }) => off <= WRONG && !isShaky(nail));
      // A station without a place keeps the aim of the nail it was set up on: what a correction of that nail changes.
      const from = place ?? more.at ?? null;
      const aim = from === null ? null : aimFrom(from);
      const turn = place === null ? 0 : turnAt(place);
      placed.set(station, { state, place, miss, missNail: miss === null ? null : worstNail(more.seen ?? []), hasTwoNails: more.hasTwoNails === true, isDoubtful: more.hasTwoNails === true || (isOnDoubt && !isProven), aim, turn,
        nail: place === null ? null : (more.stood ?? more.on ?? null),
        ties: place === null ? [] : (more.seen ?? []).map(({ shot, nail }) => ({ shot, nail })),
      });
    };

    /** Where it stood, from where its nail or the instrument puts it: moved by its own correction. */
    const moved = (place: GridPlace): GridPlace => {
      const shift = station.shift;
      return shift === undefined ? place : { x: place.x + shift.x, y: place.y + shift.y, z: place.z === null ? null : place.z + shift.z };
    };

    if (station.free !== null) {
      const at = station.free.place === null ? null : moved(station.free.place);
      if (at === null) settle('nowhere', null, null);
      else if (sights.length === 0) settle('unchecked', at, null);
      else {
        // A free station keeps the place and the directions the instrument computed for it: it has no aim.
        const seen = freeSights(at, sights.map(({ shot, nails: found }) => ({ shot, seen: shot.seen!.at(at, 0), nails: found.map((nail) => ({ nail, place: nails.get(nail)! })) })));
        const miss = worst(seen);
        // A single distance leaves the station a whole circle to stand on: a shift of 20 mm went unseen one time in eight.
        if (miss <= NEAR) settle(sights.length > 1 ? 'confirmed' : 'unchecked', at, miss, { seen });
        else if (miss <= WRONG) settle('near', at, miss, { seen });
        else settle('far', null, miss, { seen });
      }
      continue;
    }

    // It stands on the point of its name that the instrument takes: the last one measured, and a point of its own before a shot back to
    // one. A point that was deleted afterwards was still there when the station was set up.
    const all = namedNails(station.name);
    const own = all.some(live) ? all.filter(live) : all;
    const on = own.filter((point) => point.isNormal).at(-1) ?? own.at(-1);
    const at = on === undefined ? null : nails.get(on)!;
    const here = at === null ? null : moved(at);
    if (at !== null && sights.length === 0) {
      const hasTwoNails = own.some((point) => apart(nails.get(point)!, at) > WRONG);
      settle('unchecked', here, null, { on, hasTwoNails });
      if (hasTwoNails) for (const point of own) if (apart(nails.get(point)!, at) <= WRONG) guessed.add(point);
      continue;
    }
    if (here !== null) {
      const seen = seenFrom(here, turnAt(here));
      const miss = worst(seen);
      if (miss <= WRONG) {
        settle(miss <= NEAR ? 'confirmed' : 'near', here, miss, { on, seen });
        continue;
      }
    }
    // Its nails don't fit there, or its name has no point. Then the network says where it stood: on another nail of its name, on a nail
    // that has another name by now, or where two of its shots agree.
    const fits = (place: GridPlace): boolean => sights.length > 0 && worst(seenFrom(moved(place), turnAt(moved(place)))) <= NEAR;
    const given = sights.flatMap((sight) =>
      sight.nails.map((nail): GridPlace => {
        const place = nails.get(nail)!;
        const seen = sight.shot.seen!.at(place, 0);
        return { x: 2 * place.x - seen.x, y: 2 * place.y - seen.y, z: place.z === null || seen.z === null ? null : 2 * place.z - seen.z };
      }),
    );
    const stoodOnNail =
      own.find((point) => fits(nails.get(point)!)) ??
      given.flatMap((place) => [...nails].filter(([point, other]) => live(point) && !isShot.has(point) && apart(other, place) <= NEAR).map(([point]) => point)).find((point) => fits(nails.get(point)!));
    const stoodOn = stoodOnNail !== undefined ? nails.get(stoodOnNail)! : sights.length > 1 ? given.find(fits) : undefined;
    if (stoodOn !== undefined) {
      const there = moved(stoodOn);
      const seen = seenFrom(there, turnAt(there));
      settle('confirmed', there, worst(seen), { seen, stood: stoodOnNail });
    } else if (here === null) settle('nowhere', null, null);
    else {
      const seen = seenFrom(here, turnAt(here));
      settle('far', null, worst(seen), { seen, at: here });
    }
  }
  return { stations: placed, placeOf };
}

/**
 * The shots of a free station against the nails: by their distances, and by the angles between them, because its circle had no direction
 * yet when it shot them. An angle counts as the distance it makes at the nearer of the two nails.
 */
function freeSights(at: GridPlace, sights: readonly { readonly shot: NetworkPoint; readonly seen: GridPlace; readonly nails: readonly { readonly nail: NetworkPoint; readonly place: GridPlace }[] }[]): Sight[] {
  const bearing = (to: GridPlace): number => Math.atan2(to.y - at.y, to.x - at.x);
  const found = sights.map(({ shot, seen, nails }) => {
    const reach = apart(seen, at);
    const { nail, place } = nails.reduce((a, b) => (Math.abs(apart(b.place, at) - reach) < Math.abs(apart(a.place, at) - reach) ? b : a));
    return { shot, nail, reach, along: Math.abs(apart(place, at) - reach), turn: bearing(place) - bearing(seen) };
  });
  return found.map(({ shot, nail, reach, along, turn }) => {
    const angle = Math.atan2(Math.sin(turn - found[0].turn), Math.cos(turn - found[0].turn));
    return { shot, nail, miss: Math.max(along, Math.abs(angle) * Math.min(reach, found[0].reach)) };
  });
}
