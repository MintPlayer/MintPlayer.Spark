#!/usr/bin/env node
// Writes a Polyglot project's TypeScript twin: `polyglot build --only typescript` in the project's folder, where its
// pgconfig.json routes the output (owner, 2026-12-01: generated files are never committed). The C# twin needs nothing:
// MSBuild transpiles it into obj/ on every build.
//
// The CLI is the one the project's csproj pins (MintPlayer.Polyglot.MSBuild ships it per runtime), so the TypeScript
// and the C# always come from the same compiler. A missing package is restored first.
//
// Usage: node tools/polyglot-generate.mjs <folder of the csproj>   (the Nx `generate` targets run it)
//        node tools/polyglot-generate.mjs <folder of the csproj> --pack   (the Nx `pack` targets: writes ../polyglot, the sources that
//        another Polyglot project's compiler reads, and that the npm package ships)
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
  // nuget.config maps every MintPlayer.* package to GitHub Packages, which answers 401 without GH_PKG_TOKEN. A build
  // without it (every app image's Docker build, a fork's CI) restores from nuget.org alone, where the Polyglot package
  // is published too. Measured 2026-12-03: every image check had failed with NU1301 401 since the twins stopped being
  // committed (docs/mercator_PRD.md §5.31).
  const restore = ['restore', csproj];
  const temporary = process.env.GH_PKG_TOKEN ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'polyglot-nuget-'));
  if (temporary) {
    const config = path.join(temporary, 'nuget.config');
    fs.writeFileSync(config, [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<configuration>',
      '  <packageSources>',
      '    <clear />',
      '    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />',
      '  </packageSources>',
      '</configuration>',
      '',
    ].join('\n'));
    restore.push('--configfile', config);
  }
  try {
    execFileSync('dotnet', restore, { cwd: folder, stdio: 'inherit' });
  } finally {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  }
}
// NuGet does not keep the executable bit.
if (process.platform !== 'win32') {
  fs.chmodSync(cli, 0o755);
}
if (process.argv.includes('--pack')) {
  const out = path.join(folder, '..', 'polyglot');
  const { version } = JSON.parse(fs.readFileSync(path.join(folder, '..', 'package.json'), 'utf8'));
  // A module that was renamed must not stay behind.
  fs.rmSync(out, { recursive: true, force: true });
  execFileSync(cli, ['pack', '--version', version, '--out', out], { cwd: folder, stdio: 'inherit' });
} else {
  execFileSync(cli, ['build', '--only', 'typescript'], { cwd: folder, stdio: 'inherit' });
}
