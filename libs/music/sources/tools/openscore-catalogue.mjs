// Writes assets/openscore.json, the catalogue of OpenScore's songs and string quartets (docs/mintbeats_PRD.md D69): node tools/openscore-catalogue.mjs
//
// It reads the file lists of the two repositories at their newest commit, through the `gh` CLI. A quartet that is larger than our reader takes
// (`LIMITS` of music-formats) is left out, so it downloads those once to measure them; the songs are far smaller. Run it by hand, when OpenScore has grown.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const MOST_BYTES = 8 * 1024 * 1024;
const MOST_TAGS = 300_000;

const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

/** The largest file in a zip: the score itself. */
function unpacked(zip) {
  let end = zip.length - 22;
  while (zip.readUInt32LE(end) !== 0x06054b50) end--;
  let at = zip.readUInt32LE(end + 16);
  let best = Buffer.alloc(0);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const [method, size, offset] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 42)];
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    const data = zip.subarray(start, start + size);
    const content = method === 0 ? data : inflateRawSync(data);
    if (content.length > best.length) best = content;
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return best;
}

async function fits(repository, commit, path) {
  const response = await fetch(`https://raw.githubusercontent.com/OpenScore/${repository}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  const xml = unpacked(Buffer.from(await response.arrayBuffer()));
  let tags = 0;
  for (const byte of xml) if (byte === 60) tags++;
  // Counted as the reader does: every "<".
  return xml.length <= MOST_BYTES && tags <= MOST_TAGS;
}

const collections = [];
for (const repository of ['Lieder', 'StringQuartets']) {
  const commit = gh(`repos/OpenScore/${repository}/commits/main`).sha;
  const { tree, truncated } = gh(`repos/OpenScore/${repository}/git/trees/${commit}?recursive=1`);
  if (truncated) throw new Error(`The list of ${repository} is not whole.`);
  const all = tree.map((file) => file.path).filter((path) => /^scores\/.+\.mxl$/.test(path));
  const paths = [];
  for (let i = 0; i < all.length; i += 12) {
    const some = all.slice(i, i + 12);
    const good = repository === 'Lieder' ? some.map(() => true) : await Promise.all(some.map((path) => fits(repository, commit, path)));
    paths.push(...some.filter((_, k) => good[k]));
  }
  console.log(repository, commit, all.length, 'scores,', all.length - paths.length, 'too large');
  collections.push({ repository, commit, scores: paths.map((path) => path.slice('scores/'.length, -'.mxl'.length)) });
}
const lines = collections.map(({ repository, commit, scores }) =>
  `    {\n      "repository": ${JSON.stringify(repository)},\n      "commit": ${JSON.stringify(commit)},\n      "scores": [\n${scores.map((path) => `        ${JSON.stringify(path)}`).join(',\n')}\n      ]\n    }`);
const out = new URL('../assets/openscore.json', import.meta.url);
fs.mkdirSync(new URL('.', out), { recursive: true });
fs.writeFileSync(out, `{\n  "collections": [\n${lines.join(',\n')}\n  ]\n}\n`);
console.log(fs.statSync(out).size, 'bytes');
