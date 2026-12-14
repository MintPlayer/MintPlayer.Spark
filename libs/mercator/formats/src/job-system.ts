// The coordinate system of a Belgian GPS job, as the instrument's software writes it into a .job (docs/mercator_surveying_PRD.md D34):
// Belgian Lambert 72 on the international ellipsoid, the seven-parameter datum with NGI's correction grid "Belgium (2005)", no
// adjustment, and the height model hBG18. These are the bodies of its records from the fourth byte on (the first three are the record's
// own tag), as hexadecimal text: the ellipsoid (0x24), the datum (0x25), the projection with its false origin and grid (0x26), the
// horizontal adjustment (0x27), the vertical adjustment (0x28) and the system's names (0x57). 105 of the 106 real GPS jobs hold exactly
// these bytes; the other one has the older height model HBG03. A job that holds anything else is another system
// than the one its points were checked in, and is refused.

export const BELGIAN_LAMBERT_72_RECORDS: Readonly<Record<number, string>> = {
  0x24: '00000000e55458414ffd182b1e956b3f',
  0x25: '010045d37e404260bb3e54a5203b7e95c2beff3045a0e0bae23ef418e59997b75a400327dbc01d264ac06a334e4354ee59408db72c560100f03f00',
  0x26: '07001a2d4454fb21f93fbdde26389d83b33fa0c8eb85f3cce17f2731081c8699544177be9f1a804f0241a0c8eb85f3cce17fa0c8eb85f3cce17f000080ba30f6ac93ec3f9e9ec2040ad5eb3f0000000000000000000042656c6769756d2028323030352900000000000000000000f03fa0c8eb85f3cce17fa0c8eb85f3cce17f0000000000002440000000000000000000000000000000000000000000000000000000000000000000',
  0x27: '0000a0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17f',
  0x28: '0300a0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17f4842473138202842656c6769756d2900',
  0x57: '6c6769756d2f4c616d62657274004c616d626572742037322028636f7272656374696567726964290042656c6769756d20323030350001004842473138202842656c6769756d29000000000000000000000000000000f03fa0c8eb85f3cce17fa0c8eb85f3cce17f00000000000024400000000000000000000000000000000000000000000000000000000000000000',
};

/**
 * The older height model of Belgium, as one real job names it in two of those records (0x28 and 0x57). Its coordinates are the same. Its
 * heights are 21.6 mm above ours in that job, by the same amount for all 62 points (docs/mercator_survey_upload_PRD.md F10): they are
 * read with hBG18, and the import says so.
 */
export const OLDER_HEIGHT_MODEL = 'HBG03';
const HEIGHT_MODEL = 'HBG18';
const hexOf = (text: string): string => [...text].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
/** A record of the system as it would be with the older height model. */
export const withOlderHeights = (record: string): string => record.replace(hexOf(HEIGHT_MODEL), hexOf(OLDER_HEIGHT_MODEL));

/** The easting and northing of the projection's false origin in that system, which is what a JobXML names it by. */
export const BELGIAN_LAMBERT_72_ORIGIN = { falseEasting: 150000.013, falseNorthing: 5400088.438 } as const;

/**
 * The job's own plain system, which a total station job in coordinates of its own has (S11, surveying PRD D34): scale 1, no
 * projection and no datum, so the instrument's grid is a plane. 136 of the 265 real jobs hold exactly these bytes, and no other
 * system than this and Lambert 72 occurs with total station work. The ellipsoid, datum, projection and both adjustments are
 * all unset (the records' "not given" number), and there is no 0x57 with names.
 */
export const PLAIN_RECORDS: Readonly<Record<number, string>> = {
  0x24: 'a0c8eb85f3cce17fa0c8eb85f3cce17f',
  0x25: '0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000f03f00',
  0x26: '0100a0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17f000000000000f03f0000a0c8eb85f3cce17fa0c8eb85f3cce17f0000000000000000000000000000000000000000f03fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17f000000000000000000000000000000000000000000000000000000000000000000',
  0x27: '0000a0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17f',
  0x28: '0000a0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17fa0c8eb85f3cce17f00',
  0x55: '00',
};

/**
 * The record of the corrections (0x29) of every real total station job, in both systems: grid distances, no magnetic declination,
 * and the distances, which are the same bytes whether the sea level correction is applied. That setting is the system's: Lambert 72
 * has it and the plain system doesn't, in all 104 jobs with a JobXML (54 and 50).
 */
export const CORRECTIONS_RECORD = '000000000000000000000000000200000000000000000100';

/** The international ellipsoid and the projection of Belgian Lambert 72, as the records above hold them: for the scale of the grid. */
export interface LambertParameters {
  readonly a: number;
  readonly f: number;
  readonly longitude0: number;
  readonly falseNorthing: number;
  readonly falseEasting: number;
  readonly parallel1: number;
  readonly parallel2: number;
}

/** The numbers of Lambert 72, read from the bytes of its records (0x24 and 0x26), so that there is one place that says them. */
export function lambert72Parameters(): LambertParameters {
  const bytes = (hex: string): DataView => new DataView(Uint8Array.from((hex.match(/../gu) ?? []).map((pair) => parseInt(pair, 16))).buffer);
  const ellipsoid = bytes(BELGIAN_LAMBERT_72_RECORDS[0x24]);
  const projection = bytes(BELGIAN_LAMBERT_72_RECORDS[0x26]);
  return {
    a: ellipsoid.getFloat64(0, true),
    f: ellipsoid.getFloat64(8, true),
    longitude0: projection.getFloat64(10, true),
    falseNorthing: projection.getFloat64(26, true),
    falseEasting: projection.getFloat64(34, true),
    parallel1: projection.getFloat64(60, true),
    parallel2: projection.getFloat64(68, true),
  };
}
