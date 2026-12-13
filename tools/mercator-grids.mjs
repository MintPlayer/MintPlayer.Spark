// The transformation grids Mercator's coordinate readout applies (PRD §5.25, D20, Q27): downloaded at build time, each
// checked against its pinned SHA-256, and never committed (they are CC BY 4.0 data, and a build writes them).
// Usage: node tools/mercator-grids.mjs [out dir], by default libs/mercator/core/grids. A grid already there with the
// right hash is kept.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GRIDS = [
  {
    // NGI's BD72 → ETRS89 grid, as PROJ publishes it. © 2014-2016 grid created by Nicolas SIMON, NGI; CC BY 4.0.
    file: 'be_ign_bd72lb72_etrs89lb08.tif',
    url: 'https://cdn.proj.org/be_ign_bd72lb72_etrs89lb08.tif',
    sha256: 'eb5cb1823e66971189dfd20c65f3a2c507d600403772e9cc01c04f88d7e68cfa',
  },
  {
    // NGI's Belgian hybrid quasi-geoid hBG18 (D27, D34), as PROJ publishes it: ETRS89 ellipsoidal height to Ostend height.
    // Credit: C. Slobbe, R. Klees, H.H. Farahani, L. Huisman, B. Alberts, P. Voet, F. De Doncker (2018), GFZ Data Services,
    // http://doi.org/10.5880/isg.2018.003; CC BY 4.0 (PROJ-data's be_ign_README.txt).
    file: 'be_ign_hBG18.tif',
    url: 'https://cdn.proj.org/be_ign_hBG18.tif',
    sha256: '882340af95eaf5dbd46f7988092fbb84cde8dcbb712ce9764c667e64ead6aa4c',
  },
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? path.join(root, 'libs/mercator/core/grids'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

await mkdir(out, { recursive: true });
for (const grid of GRIDS) {
  const target = path.join(out, grid.file);
  const present = await readFile(target).catch(() => null);
  if (present !== null && sha256(present) === grid.sha256) {
    console.log(`${grid.file}: present, ${present.length} bytes`);
    continue;
  }
  const response = await fetch(grid.url);
  if (!response.ok) throw new Error(`${grid.url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = sha256(bytes);
  if (actual !== grid.sha256) throw new Error(`${grid.file}: SHA-256 ${actual}, expected ${grid.sha256}`);
  // Written whole or not at all: an interrupted build leaves no half grid behind.
  await writeFile(`${target}.part`, bytes);
  await rename(`${target}.part`, target);
  console.log(`${grid.file}: downloaded, ${bytes.length} bytes, SHA-256 verified`);
}
