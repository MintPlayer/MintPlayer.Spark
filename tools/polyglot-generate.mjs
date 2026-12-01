#!/usr/bin/env node
// Writes a Polyglot project's TypeScript twin: `polyglot build --only typescript` in the project's folder, where its
// pgconfig.json routes the output (owner, 2026-12-01: generated files are never committed). The C# twin needs nothing:
// MSBuild transpiles it into obj/ on every build.
//
// The CLI is the one the project's csproj pins (MintPlayer.Polyglot.MSBuild ships it per runtime), so the TypeScript
// and the C# always come from the same compiler. A missing package is restored first.
//
// Usage: node tools/polyglot-generate.mjs <folder of the csproj>   (the Nx `generate` targets run it)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const folder = path.resolve(process.argv[2] ?? '');
const csproj = fs.readdirSync(folder).find(name => name.endsWith('.csproj'));
if (!csproj) {
  throw new Error(`No .csproj in ${folder}.`);
}
const pinned = /Include="MintPlayer\.Polyglot\.MSBuild"\s+Version="([^"]+)"/.exec(fs.readFileSync(path.join(folder, csproj), 'utf8'));
if (!pinned) {
  throw new Error(`${csproj} does not reference MintPlayer.Polyglot.MSBuild with a version.`);
}

const os_ = { win32: 'win', linux: 'linux', darwin: 'osx' }[process.platform];
if (!os_ || !['x64', 'arm64'].includes(process.arch)) {
  throw new Error(`MintPlayer.Polyglot.MSBuild ships no CLI for ${process.platform}-${process.arch}.`);
}
const packages = process.env.NUGET_PACKAGES || path.join(os.homedir(), '.nuget', 'packages');
const cli = path.join(
  packages,
  'mintplayer.polyglot.msbuild',
  pinned[1].toLowerCase(),
  'tools',
  `${os_}-${process.arch}`,
  process.platform === 'win32' ? 'polyglot.exe' : 'polyglot',
);

if (!fs.existsSync(cli)) {
  execFileSync('dotnet', ['restore', csproj], { cwd: folder, stdio: 'inherit' });
}
// NuGet does not keep the executable bit.
if (process.platform !== 'win32') {
  fs.chmodSync(cli, 0o755);
}
execFileSync(cli, ['build', '--only', 'typescript'], { cwd: folder, stdio: 'inherit' });
