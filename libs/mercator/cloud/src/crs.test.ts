import { describe, expect, it } from 'vitest';
import { isCloudNote, readCloudNote, readWkt } from './crs';

const LAMBERT_72 =
  'PROJCS["Belge 1972 / Belgian Lambert 72",GEOGCS["Belge 1972",DATUM["Reseau_National_Belge_1972",SPHEROID["International 1924",6378388,297,AUTHORITY["EPSG","7022"]],AUTHORITY["EPSG","6313"]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4313"]],PROJECTION["Lambert_Conformal_Conic_2SP"],PARAMETER["false_easting",150000.013],PARAMETER["false_northing",5400088.438],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["X",EAST],AXIS["Y",NORTH],AUTHORITY["EPSG","31370"]]';

describe('the text of a coordinate system', () => {
  it('says its code, where its middle is, and its unit', () => {
    expect(readWkt(LAMBERT_72)).toEqual({ epsg: 31370, falseOrigin: [150000.013, 5400088.438], unit: 1 });
  });

  it('is not misled by the heights beside it, nor by a code of a part of it', () => {
    const both = `COMPD_CS["with heights",${LAMBERT_72.replace(',AUTHORITY["EPSG","31370"]]', ']')},VERT_CS["heights",VERT_DATUM["sea",2005],UNIT["US survey foot",0.304800609601219],AUTHORITY["EPSG","5710"]]]`;
    expect(readWkt(both)).toEqual({ epsg: null, falseOrigin: [150000.013, 5400088.438], unit: 1 });
  });

  it('is read in its second version, and in feet', () => {
    const second =
      'PROJCRS["NAD83 / Oregon GIC Lambert (ft)",BASEGEOGCRS["NAD83",DATUM["North American Datum 1983",ELLIPSOID["GRS 1980",6378137,298.257222101,LENGTHUNIT["metre",1]]],PRIMEM["Greenwich",0,ANGLEUNIT["degree",0.0174532925199433]]],CONVERSION["x",METHOD["Lambert Conic Conformal (2SP)"],PARAMETER["Easting at false origin",1312335.958,LENGTHUNIT["foot",0.3048]],PARAMETER["Northing at false origin",0,LENGTHUNIT["foot",0.3048]]],CS[Cartesian,2],AXIS["easting (X)",east],AXIS["northing (Y)",north],LENGTHUNIT["foot",0.3048],ID["EPSG",2992]]';
    expect(readWkt(second)).toEqual({ epsg: 2992, falseOrigin: [1312335.958, 0], unit: 0.3048 });
  });

  it('says nothing when it has no projection, or stops half way', () => {
    expect(readWkt('GEOGCS["WGS 84",UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]')).toEqual({ epsg: null, falseOrigin: null, unit: null });
    expect(readWkt(LAMBERT_72.slice(0, 480)).epsg).toBeNull();
  });
});

describe('the note beside a cloud', () => {
  it('is known by its name', () => {
    expect(['Scan 1.las.txt', 'b.LAZ.TXT', 'c.e57.txt'].every(isCloudNote)).toBe(true);
    expect(['points.txt', 'Scan 1.las', 'las.txt'].some(isCloudNote)).toBe(false);
  });

  it('has the unit in the language of the program, and the system when the job has one', () => {
    expect(readCloudNote(`Export eenheid: Meter\r\n\r\nCoördinatensysteem\r\n  WKT: ${LAMBERT_72}\r\n`)).toEqual({ unit: 1, wkt: LAMBERT_72 });
    expect(readCloudNote('Export eenheid: Meter\r\n\r\nCoördinatensysteem\r\n  Groep coördinatensysteem: Alleen schaal\r\n')).toEqual({ unit: 1, wkt: null });
    expect(['Export unit: US survey foot', 'Export unit: International foot', "Unité d'exportation: Mètre", 'Export unit: Millimeter', 'Something else'].map((line) => readCloudNote(line).unit)).toEqual([1200 / 3937, 0.3048, 1, 0.001, null]);
  });
});
