// node fetch-scores.cjs <out dir>: 30 CC0 Lieder (.mxl) spread over the corpus and the MIT MusicXML test suite.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const out = process.argv[2];
const tree = (repo) => JSON.parse(execFileSync('gh', ['api', `repos/${repo}/git/trees/HEAD?recursive=1`], { maxBuffer: 1 << 28 })).tree.map((t) => t.path);
async function get(repo, file, to) {
  const res = await fetch(`https://raw.githubusercontent.com/${repo}/HEAD/${file.split('/').map(encodeURIComponent).join('/')}`);
  if (!res.ok) throw new Error(`${res.status} ${file}`);
  fs.writeFileSync(to, Buffer.from(await res.arrayBuffer()));
}
(async () => {
  for (const d of ['lieder', 'suite']) fs.mkdirSync(path.join(out, d), { recursive: true });
  const lieder = tree('OpenScore/Lieder').filter((p) => p.endsWith('.mxl'));
  const stride = Math.floor(lieder.length / 30);
  for (let i = 0; i < 30; i++) await get('OpenScore/Lieder', lieder[i * stride], path.join(out, 'lieder', `${i}.mxl`));
  const suite = tree('cuthbertLab/musicxmlTestSuite').filter((p) => /\.(musicxml|mxl)$/.test(p));
  for (const file of suite) await get('cuthbertLab/musicxmlTestSuite', file, path.join(out, 'suite', path.basename(file)));
  console.log('lieder', 30, 'of', lieder.length, '| suite', suite.length);
})();
