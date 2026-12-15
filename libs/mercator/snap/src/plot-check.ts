import type { Vec2 } from '@mintplayer/mercator-core';

// The check of a boundary plan before it is plotted (annotation PRD D12, from F3, article 2 of the ministerial decree of
// 18 November 2013 as replaced on 31 August 2021). It is a pure function over what the worker read from the drawing, and it
// returns codes: no text. The page says what each code means, in the user's language. It never stops the plot (D12).

/** A corner of a parcel as the plan shows it. */
export interface PlanCorner {
  readonly at: Vec2;
  /** The name shown at the corner; null when it has none. */
  readonly name: string | null;
  /** Whether a label with that name stands at the corner on the plan (D7). */
  readonly labelled: boolean;
  /** The bulge of the side that starts here. */
  readonly bulge: number;
  /** Whether a length label stands on the side that starts here. */
  readonly sideLabelled: boolean;
}

/** A parcel, new or adjoining, as the plan shows it. */
export interface PlanParcel {
  readonly id: string;
  /** New parcels have an area to show; the adjoining ones have not to (F3: "the area of every new parcel"). */
  readonly isNew: boolean;
  /** The parcel's name; null when it has none. */
  readonly name: string | null;
  /** The area shown on the plan, in square metres; null when none is. */
  readonly shownArea: number | null;
  readonly closed: boolean;
  readonly corners: readonly PlanCorner[];
  /** The source of its boundary is named (F3: "the source of every existing boundary"). */
  /** True or false where the drawing says so; null where it does not (the check then says "look yourself", never a guess). */
  readonly sourceNamed: boolean | null;
  /** An existing boundary, as opposed to one the surveyor sets out. */
  readonly existing: boolean;
}

/**
 * What a point of the list is on this plan: `present` where the drawing says so itself (a title block's field, a north arrow with
 * Mercator's key), `missing` where it should say and does not, `look` where only a person can tell (a municipality typed as
 * loose text). The check never guesses (D12).
 */
export type FactState = 'present' | 'missing' | 'look';

/** What the plan holds of the lists of F3. */
export interface PlanFacts {
  readonly scale: FactState;
  readonly north: FactState;
  readonly municipality: FactState;
  readonly cadastralDescription: FactState;
  readonly date: FactState;
  readonly coordinateSystem: FactState;
  readonly authorName: FactState;
  readonly authorSignature: FactState;
  readonly authorNumber: FactState;
  /** The shapes to zoom to for the facts of the title block (its insert), when there is one. */
  readonly titleBlock: readonly string[];
}

/** Where a shape of the plan stands: its handle (what a click selects), its place and the sheet it is on (null: model space or unknown). */
export interface PlanPlace {
  readonly handle: string;
  readonly at: Vec2 | null;
  readonly sheet: string | null;
}

/** A north arrow or a scale bar that belongs to a view (sheets round): stale when its view is gone, or has another scale or turn than the arrow or the bar was made with. */
export interface PlanArrow extends PlanPlace {
  readonly kind: 'north' | 'scaleBar';
  readonly stale: boolean;
}

export interface PlanData {
  readonly facts: PlanFacts;
  readonly parcels: readonly PlanParcel[];
  /** The table of coordinates: null when there is none; `matches` is false when it differs from the corners (D8). `place` is its insert, for a click on the finding. */
  readonly coordinateTable: { readonly id: string; readonly matches: boolean; readonly place?: PlanPlace } | null;
  /** The north arrows and scale bars that belong to a view. */
  readonly arrows?: readonly PlanArrow[];
  /** The typed numbers that differ from their measured length and nobody settled (D23). */
  readonly unsettledTyped: readonly string[];
}

export type PlanFindingCode =
  | 'noScale'
  | 'noNorth'
  | 'noMunicipality'
  | 'noCadastralDescription'
  | 'noDate'
  | 'noCoordinateSystem'
  | 'noAuthorName'
  | 'noAuthorSignature'
  | 'noAuthorNumber'
  | 'parcelNotClosed'
  | 'parcelWithoutName'
  | 'newParcelWithoutArea'
  | 'areaDiffers'
  | 'cornerWithoutName'
  | 'cornerNameTwice'
  | 'cornerNameNotShown'
  | 'sideWithoutLength'
  | 'noCoordinateTable'
  | 'coordinateTableStale'
  | 'northStale'
  | 'scaleBarStale'
  | 'sourceNotNamed'
  | 'typedNumberUnsettled'
  // Points of the list that only a person can check (F3): never found missing, always listed as "look yourself".
  | 'neighbours'
  | 'roads'
  | 'buildings'
  | 'easements';

/** One thing the plan misses: a code, the shapes it is about (ids) and a place on the drawing to zoom to (null when none). */
export interface PlanFinding {
  readonly code: PlanFindingCode;
  /** `missing`: the plan lacks it. `look`: the check cannot tell, so a person looks. */
  readonly status: 'missing' | 'look';
  /** The key of the text that says it, under `app.`: `plotCheck<Code>`, with `Look` after it for a `look`. The page owns the words. */
  readonly textKey: string;
  /** The handles of the shapes it is about (what a click selects), except for the findings that name a parcel's id. */
  readonly shapes: readonly string[];
  readonly at: Vec2 | null;
  /** The sheet (its block's handle) the shape is on, so that a click goes there; null for model space. */
  readonly sheet?: string | null;
}

/** The area of a ring with bulges, in the unit squared: the shoelace sum and the circle segment of every arc side. */
export function ringArea(corners: readonly Pick<PlanCorner, 'at' | 'bulge'>[]): number {
  let sum = 0;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length];
    sum += a.at[0] * b.at[1] - b.at[0] * a.at[1];
    if (a.bulge !== 0) {
      // The segment between the chord and the arc: r²/2 (θ - sin θ), θ = 4 atan(bulge), counted with the sign of the bulge.
      const chord = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
      const theta = 4 * Math.atan(Math.abs(a.bulge));
      const r = chord / (2 * Math.sin(theta / 2));
      sum += 2 * Math.sign(a.bulge) * ((r * r) / 2) * (theta - Math.sin(theta));
    }
  });
  return Math.abs(sum) / 2;
}

/** The points of F3's list that no drawing can show it holds: every plan lists them for a person to look at. */
export const LOOK_YOURSELF: readonly PlanFindingCode[] = ['neighbours', 'roads', 'buildings', 'easements'];

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** The key of the text of a finding: `app.plotCheck<Code>`, and `Look` after it where the check cannot tell. */
export const findingTextKey = (code: PlanFindingCode, status: PlanFinding['status']): string => `app.plotCheck${capital(code)}${status === 'look' ? 'Look' : ''}`;

/** The area is to the square metre (F3): a shown area off by more than half a square metre is another area. */
export const AREA_TOLERANCE = 0.5;

/**
 * The findings of a boundary plan, in the order of the decree's list. A plan that holds everything gives none. The check reads
 * only what it is given and decides nothing about the plot.
 */
export function checkBoundaryPlan(plan: PlanData): PlanFinding[] {
  const out: PlanFinding[] = [];
  const flag = (code: PlanFindingCode, shapes: readonly string[] = [], at: Vec2 | null = null, status: PlanFinding['status'] = 'missing', sheet: string | null = null): void => {
    out.push({ code, status, textKey: findingTextKey(code, status), shapes, at, sheet });
  };
  const fact = (state: FactState, code: PlanFindingCode, shapes: readonly string[] = []): void => {
    if (state !== 'present') flag(code, shapes, null, state);
  };
  const f = plan.facts;
  fact(f.municipality, 'noMunicipality', f.titleBlock);
  fact(f.cadastralDescription, 'noCadastralDescription', f.titleBlock);
  fact(f.date, 'noDate', f.titleBlock);
  fact(f.scale, 'noScale', f.titleBlock);
  fact(f.north, 'noNorth');
  fact(f.coordinateSystem, 'noCoordinateSystem', f.titleBlock);
  fact(f.authorName, 'noAuthorName', f.titleBlock);
  fact(f.authorSignature, 'noAuthorSignature', f.titleBlock);
  fact(f.authorNumber, 'noAuthorNumber', f.titleBlock);

  for (const parcel of plan.parcels) {
    const place = parcel.corners[0]?.at ?? null;
    if (!parcel.closed) flag('parcelNotClosed', [parcel.id], place);
    if (parcel.isNew && parcel.name === null) flag('parcelWithoutName', [parcel.id], place);
    if (parcel.isNew) {
      if (parcel.shownArea === null) flag('newParcelWithoutArea', [parcel.id], place);
      else if (parcel.closed && parcel.corners.length >= 3 && Math.abs(ringArea(parcel.corners) - parcel.shownArea) > AREA_TOLERANCE) flag('areaDiffers', [parcel.id], place);
    }
    const names = new Map<string, number>();
    parcel.corners.forEach((corner, i) => {
      if (corner.name === null || corner.name === '') flag('cornerWithoutName', [parcel.id], corner.at);
      else {
        names.set(corner.name, (names.get(corner.name) ?? 0) + 1);
        if (!corner.labelled) flag('cornerNameNotShown', [parcel.id], corner.at);
      }
      const last = i === parcel.corners.length - 1;
      if (!corner.sideLabelled && (parcel.closed || !last)) flag('sideWithoutLength', [parcel.id], corner.at);
    });
    for (const [name, count] of names) {
      if (count > 1) flag('cornerNameTwice', [parcel.id], parcel.corners.find((c) => c.name === name)?.at ?? null);
    }
    if (parcel.existing && parcel.sourceNamed !== true) flag('sourceNotNamed', [parcel.id], place, parcel.sourceNamed === null ? 'look' : 'missing');
  }

  if (plan.coordinateTable === null) flag('noCoordinateTable');
  else if (!plan.coordinateTable.matches) {
    const place = plan.coordinateTable.place;
    flag('coordinateTableStale', [place?.handle ?? plan.coordinateTable.id], place?.at ?? null, 'missing', place?.sheet ?? null);
  }
  // An arrow or a bar of a view that has changed or is gone shows another scale or north than its view (sheets round).
  for (const arrow of plan.arrows ?? []) if (arrow.stale) flag(arrow.kind === 'north' ? 'northStale' : 'scaleBarStale', [arrow.handle], arrow.at, 'missing', arrow.sheet);
  for (const id of plan.unsettledTyped) flag('typedNumberUnsettled', [id]);
  // What only a person can see: the neighbours' names, roads and watercourses, buildings, easements (F3).
  for (const code of LOOK_YOURSELF) flag(code, [], null, 'look');
  return out;
}

/** What a title block's attribute says of itself: its insert, its tag and value, and the field it fills in (`fieldOf`), if any. */
export interface PlanAttribute {
  readonly insert: string;
  readonly tag: string;
  readonly value: string;
  readonly field: 'scale' | 'date' | 'coordinateSystem' | 'sheetNumber' | 'sheetName' | 'drawingName' | 'sheetCount' | null;
}

/** What the worker reads from the drawing for the facts: attributes through MERCATOR_FIELD, and Mercator's own objects by their keys. */
export interface PlanSources {
  readonly attributes: readonly PlanAttribute[];
  /** The ids of north arrows (Mercator's key `north` on the object). */
  readonly northArrows: readonly string[];
  /** The ids of scale bars (key `scaleBar`). */
  readonly scaleBars: readonly string[];
  /** The scale n of 1:n of the sheet or the model, when it has one. */
  readonly scale: number | null;
  /** The drawing's coordinate system, when it has one. */
  readonly coordinateSystem: string | null;
}

const filled = (a: PlanAttribute | undefined): boolean => a !== undefined && a.value.trim() !== '';

/**
 * The facts of the list from what a drawing says of itself. Scale, date and coordinate system come from a title block's fields (or a
 * scale bar, a view's scale, the drawing's system); the north from a north arrow. A field that is there but empty is `missing`;
 * with no title block at all, the others are `look`: the plan may have the words as loose text, and the check does not read texts.
 * The municipality, the cadastral description and the author's name, signature and number have no field: always `look`.
 */
export function planFactsOf(sources: PlanSources): PlanFacts {
  const field = (kind: NonNullable<PlanAttribute['field']>): PlanAttribute | undefined => sources.attributes.find((a) => a.field === kind);
  const titleBlock = [...new Set(sources.attributes.filter((a) => a.field !== null).map((a) => a.insert))];
  const withField = (a: PlanAttribute | undefined, other: boolean): FactState => (filled(a) || other ? 'present' : a !== undefined ? 'missing' : 'look');
  return {
    scale: withField(field('scale'), sources.scaleBars.length > 0 || sources.scale !== null),
    north: sources.northArrows.length > 0 ? 'present' : 'missing',
    municipality: 'look',
    cadastralDescription: 'look',
    date: withField(field('date'), false),
    coordinateSystem: withField(field('coordinateSystem'), sources.coordinateSystem !== null),
    authorName: 'look',
    authorSignature: 'look',
    authorNumber: 'look',
    titleBlock,
  };
}
