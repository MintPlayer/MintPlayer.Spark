// S6: proj4js with NGI's grid (a GeoTIFF read by geotiff.js) against PROJ with the same grid.
// Usage: node grid-check.mjs <be_ign_bd72lb72_etrs89lb08.tif> <libs/mercator/core/src/fixtures/bd72-etrs89-grid.json>
// Needs geotiff 3.0.5 and proj4 2.23.0, installed outside the repository (see ../README.md).
import { readFileSync } from 'node:fs';
import { fromArrayBuffer } from 'geotiff';
import proj4 from 'proj4';

const [gridPath, fixturePath] = process.argv.slice(2);
const bytes = readFileSync(gridPath);
let started = performance.now();
const tiff = await fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
await proj4.nadgrid('be_bd72', tiff).ready;
const loadMs = performance.now() - started;

proj4.defs(
  'L72GRID',
  '+proj=lcc +lat_0=90 +lon_0=4.36748666666667 +lat_1=51.1666672333333 +lat_2=49.8333339 +x_0=150000.013 +y_0=5400088.438 +ellps=intl +nadgrids=@be_bd72 +units=m +no_defs',
);
proj4.defs(
  'L08',
  '+proj=lcc +lat_0=50.797815 +lon_0=4.35921583333333 +lat_1=49.8333333333333 +lat_2=51.1666666666667 +x_0=649328 +y_0=665262 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const converter = proj4('L72GRID', 'L08');
started = performance.now();
const gaps = fixture.points.map((p) => {
  const [x, y] = converter.forward([p[0], p[1]]);
  return Math.hypot(x - p[2], y - p[3]);
});
const transformMs = performance.now() - started;
const back = fixture.points.map((p) => {
  const [e, n] = converter.inverse([p[2], p[3]]);
  return Math.hypot(e - p[0], n - p[1]);
});
const sorted = [...gaps].sort((a, b) => a - b);
const pct = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
console.log(
  JSON.stringify({
    n: gaps.length,
    gridBytes: bytes.byteLength,
    loadMs: Math.round(loadMs),
    transformMsPerPoint: transformMs / gaps.length,
    forwardMm: { p50: pct(0.5) * 1000, p95: pct(0.95) * 1000, max: sorted[sorted.length - 1] * 1000 },
    inverseMaxMm: Math.max(...back) * 1000,
    nan: gaps.filter((g) => !Number.isFinite(g)).length,
  }),
);
