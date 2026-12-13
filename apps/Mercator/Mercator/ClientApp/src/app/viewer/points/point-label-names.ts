import type { PointLabel } from '@mintplayer/mercator-cad';

/**
 * What the layers of the survey points' labels are called in a drawing that has none yet (docs/mercator_surveying_PRD.md D7).
 * The page names them, in the user's language; the workers make them.
 */
export type PointLabelNames = Readonly<Record<PointLabel, string>>;

export const pointLabelNames = (translate: (key: string) => string): PointLabelNames => ({
  number: translate('app.pointLayerNumber'),
  height: translate('app.pointLayerHeight'),
  code: translate('app.pointLayerCode'),
});
