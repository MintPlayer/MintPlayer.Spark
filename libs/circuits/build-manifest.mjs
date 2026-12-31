// Makes dist/, which tsc has filled, the package that the publish step pushes: package.json with its entry points relative to dist/, the README, and
// the Polyglot sources (../polyglot, written by the Nx target `pack-sources`), which another Polyglot project's compiler reads. Run in the package's folder.
// The versioning action stamps the released version into this package.json afterwards (the Nx build target's outputPath tells it where it is).
import { cpSync, copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
delete manifest.files;
manifest.exports = { './*': { types: './*.d.ts', default: './*.js' }, './package.json': './package.json' };
writeFileSync('dist/package.json', JSON.stringify(manifest, null, 2) + '\n');
copyFileSync('README.md', 'dist/README.md');
rmSync('dist/polyglot', { recursive: true, force: true });
cpSync('polyglot', 'dist/polyglot', { recursive: true });
