// The report of an adjustment (docs/mercator_surveying_PRD.md D22). The texts come from the caller, which translates them, and the
// written numbers too, so this file knows no language and no unit.

import type { Adjustment } from './adjustment';
import type { Report } from './report';

export interface AdjustmentLabels {
  readonly titleHelmertFreeScale: string;
  readonly titleHelmertFixedScale: string;
  readonly titleAffine: string;
  readonly pointsUsed: string;
  readonly pointsLeftOut: string;
  readonly redundancy: string;
  readonly sigma0: string;
  readonly tolerance: string;
  readonly translationX: string;
  readonly translationY: string;
  readonly rotation: string;
  readonly scale: string;
  readonly scaleX: string;
  readonly scaleY: string;
  readonly skew: string;
  readonly mirrored: string;
  readonly yes: string;
  readonly no: string;
  /** Shown for a number that can't be given, such as sigma0 without redundancy. */
  readonly none: string;
  readonly residualsTitle: string;
  readonly columnNumber: string;
  readonly columnDx: string;
  readonly columnDy: string;
  readonly columnLength: string;
  readonly columnState: string;
  readonly stateUsed: string;
  readonly stateLeftOut: string;
  readonly stateOutside: string;
  /** The remark that names the point to leave out first. */
  readonly suggestion: (number: string) => string;
}

/** How the numbers are written: the caller's choice of decimals, unit and decimal sign. */
export interface AdjustmentFormat {
  /** The residuals, which stand in a table. */
  readonly length: (value: number) => string;
  /** A length that stands alone: a translation, the tolerance, sigma0. The caller's may name the unit; `length` without it. */
  readonly single?: (value: number) => string;
  /** A scale. */
  readonly scale: (value: number) => string;
  /** An angle, given in radians. */
  readonly angle: (radians: number) => string;
  readonly count: (value: number) => string;
}

export type AngleUnit = 'gon' | 'degree' | 'radian';

const PER_RADIAN: Readonly<Record<AngleUnit, number>> = { gon: 200 / Math.PI, degree: 180 / Math.PI, radian: 1 };

/** The usual way to write them: fixed decimals, and a true minus sign so a column lines up. A tiny negative is not written as −0. */
export function decimalFormat(decimals: { readonly length: number; readonly scale: number; readonly angle: number }, angleUnit: AngleUnit, sign = '.'): AdjustmentFormat {
  const fixed = (value: number, places: number): string => {
    const text = value.toFixed(places);
    const written = /^-0(\.0*)?$/u.test(text) ? text.slice(1) : text;
    return written.replace('-', '−').replace('.', sign);
  };
  return {
    length: (value) => fixed(value, decimals.length),
    scale: (value) => fixed(value, decimals.scale),
    angle: (radians) => fixed(radians * PER_RADIAN[angleUnit], decimals.angle),
    count: (value) => String(value),
  };
}

/** Makes the report of an adjustment: the parameters, the quality, and a residual per point, also of the points left out. */
export function adjustmentReport(result: Adjustment, labels: AdjustmentLabels, format: AdjustmentFormat): Report {
  const { model, parameters, residuals } = result;
  const title = model.kind === 'affine' ? labels.titleAffine : model.scale === 'free' ? labels.titleHelmertFreeScale : labels.titleHelmertFixedScale;
  const yesNo = (value: boolean): string => (value ? labels.yes : labels.no);
  const single = format.single ?? format.length;

  const facts: [string, string][] = [
    [labels.pointsUsed, format.count(result.used)],
    [labels.pointsLeftOut, format.count(residuals.length - result.used)],
    [labels.redundancy, format.count(result.redundancy)],
    [labels.sigma0, result.sigma0 === null ? labels.none : single(result.sigma0)],
  ];
  if (result.tolerance !== null) facts.push([labels.tolerance, single(result.tolerance)]);
  facts.push([labels.translationX, single(parameters.translation[0])], [labels.translationY, single(parameters.translation[1])], [labels.rotation, format.angle(parameters.rotation)]);
  if (parameters.kind === 'helmert') facts.push([labels.scale, format.scale(parameters.scale)]);
  else facts.push([labels.scaleX, format.scale(parameters.scaleX)], [labels.scaleY, format.scale(parameters.scaleY)], [labels.skew, format.angle(parameters.skew)], [labels.mirrored, yesNo(parameters.mirrored)]);

  const state = (r: Adjustment['residuals'][number]): string => (!r.used ? (r.outside ? `${labels.stateLeftOut}, ${labels.stateOutside}` : labels.stateLeftOut) : r.outside ? labels.stateOutside : labels.stateUsed);
  return {
    title,
    facts,
    tables: [
      {
        title: labels.residualsTitle,
        columns: [{ label: labels.columnNumber }, { label: labels.columnDx, right: true }, { label: labels.columnDy, right: true }, { label: labels.columnLength, right: true }, { label: labels.columnState }],
        rows: residuals.map((r) => [r.number, format.length(r.dx), format.length(r.dy), format.length(r.length), state(r)]),
      },
    ],
    remarks: result.suggestion === null ? [] : [labels.suggestion(result.suggestion)],
  };
}
