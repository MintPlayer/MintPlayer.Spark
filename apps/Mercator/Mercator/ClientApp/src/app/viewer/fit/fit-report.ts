import { formatAngle, formatDrawingLength, type ReadoutAngleUnit, type LengthScale } from '@mintplayer/mercator-core';
import { adjustmentReport, reportHtml, reportText, type Adjustment, type AdjustmentFormat, type AdjustmentLabels, type Report } from '@mintplayer/mercator-survey';
import type { FitPair } from './fit-rows';

// The report of a fit (docs/mercator_surveying_PRD.md D22): in the user's language and units, saved as text or as HTML.

type Translate = (key: string) => string;

/** The report's texts, from the page's translations. */
export function reportLabels(t: Translate): AdjustmentLabels {
  return {
    titleHelmertFreeScale: t('app.fitReportHelmertScale'),
    titleHelmertFixedScale: t('app.fitReportHelmert'),
    titleAffine: t('app.fitReportAffine'),
    pointsUsed: t('app.fitReportUsed'),
    pointsLeftOut: t('app.fitReportLeftOut'),
    redundancy: t('app.fitReportRedundancy'),
    sigma0: t('app.fitReportSigma'),
    tolerance: t('app.fitTolerance'),
    translationX: t('app.fitReportShiftX'),
    translationY: t('app.fitReportShiftY'),
    rotation: t('app.fitReportRotation'),
    scale: t('app.fitReportScale'),
    scaleX: t('app.fitReportScaleX'),
    scaleY: t('app.fitReportScaleY'),
    skew: t('app.fitReportSkew'),
    mirrored: t('app.fitReportMirrored'),
    yes: t('app.fitYes'),
    no: t('app.fitNo'),
    none: t('app.fitNone'),
    residualsTitle: t('app.fitReportPairs'),
    columnNumber: t('app.fitNumber'),
    columnDx: 'dx',
    columnDy: 'dy',
    columnLength: t('app.fitDistance'),
    columnState: t('app.fitState'),
    stateUsed: t('app.fitReportTaken'),
    stateLeftOut: t('app.fitReportNotTaken'),
    stateOutside: t('app.fitOutside'),
    suggestion: (number) => t('app.fitReportLeaveOutFirst').replace('{0}', number),
  };
}

/** The numbers written in the user's length unit and angle unit. */
export function reportFormat(scale: LengthScale, angle: ReadoutAngleUnit): AdjustmentFormat {
  return {
    length: (value) => formatDrawingLength(value, scale),
    single: (value) => formatDrawingLength(value, scale, { suffix: true }),
    scale: (value) => value.toFixed(8),
    angle: (radians) => formatAngle(radians, angle, 6),
    count: (value) => String(value),
  };
}

/** The report of a fit, with the pairs named as the table names them. */
export function fitReport(fit: Adjustment, pairs: readonly FitPair[], t: Translate, scale: LengthScale, angle: ReadoutAngleUnit, facts: readonly (readonly [string, string])[] = []): Report {
  const named: Adjustment = {
    ...fit,
    residuals: fit.residuals.map((residual, i) => ({ ...residual, number: pairs[i]?.label ?? residual.number })),
    suggestion: fit.suggestion === null ? null : (pairs.find((pair) => pair.key === fit.suggestion)?.label ?? fit.suggestion),
  };
  const report = adjustmentReport(named, reportLabels(t), reportFormat(scale, angle));
  return { ...report, facts: [...facts, ...report.facts] };
}

/** The report as a file's text, and the type and the name it is saved with. */
export function reportFile(report: Report, kind: 'text' | 'html', language: string): { readonly blob: Blob; readonly name: string } {
  return kind === 'html'
    ? { blob: new Blob([reportHtml(report, language)], { type: 'text/html;charset=utf-8' }), name: 'fit-report.html' }
    : { blob: new Blob([`﻿${reportText(report)}`], { type: 'text/plain;charset=utf-8' }), name: 'fit-report.txt' };
}

/** Saves a file through the browser. */
export function download(file: { readonly blob: Blob; readonly name: string }): void {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
