// Every file a .NET project takes from outside its own folder is an input of that project in Nx (#774, D12/D13 in
// docs/spark_six_issues_PRD.md).
//
// A csproj can compile (<Compile Include="..\Shared\*.cs">), embed, copy or import files from another folder. Nx hashes a
// project's own folder, sharedGlobals and what its dependencies contribute through `^production`. A change to a file that
// none of those hold selects no project: `nx affected` skips it, and the Nx cache replays a stale build or test run (#773).
//
// What counts as covered is read from Nx's own project graph (`nx graph --file`), never from the ProjectReferences: Nx adds
// implicit dependencies, and a dependency's production input already carries some outside files (Mercator's drawing
// template, CodeCoverage's contracts), which a hand-made list would flag wrongly (F5).
//
// Run: npm run test:tools (node --test over tools/*.test.mjs); CI runs it in pull-request.yml, after setup and `nx affected`.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { minimatch } from 'minimatch';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ITEM_KINDS = ['Compile', 'EmbeddedResource', 'Content', 'None', 'AdditionalFiles', 'Import'];
const ITEM = new RegExp(`<(${ITEM_KINDS.join('|')})\\b([^>]*?)/?>`, 'g');
const ATTRIBUTE = /\b(Include|Update|Project|Pack)="([^"]*)"/g;

const MATCH = { dot: true, nocase: false };
const matches = (pattern, file) => minimatch(file, pattern, MATCH);

/**
 * Packed READMEs: `<None Include="..\README.md" Pack="true" />` puts a sibling's README into the package. Packing does not
 * go through Nx, and the text is not compiled, so no build or test result depends on it.
 */
const isPackedReadme = (item) => item.pack && path.posix.basename(item.pattern).toLowerCase() === 'readme.md';

/**
 * The items of a csproj, props or targets file that name files, with the path resolved against `dir` (repo relative,
 * forward slashes, may be a glob). Paths with another MSBuild property in them (`$(IntermediateOutputPath)...`) are
 * generated at build time and are left out.
 */
export function readItems(xml, dir) {
  const items = [];
  for (const [, kind, attributes] of xml.matchAll(ITEM)) {
    const attr = {};
    for (const [, name, value] of attributes.matchAll(ATTRIBUTE)) attr[name] = value;
    const value = kind === 'Import' ? attr.Project : (attr.Include ?? attr.Update);
    if (!value) continue;
    for (const part of value.split(';')) {
      // The directory of the file itself: the path is relative to it anyway.
      const withDir = part.replaceAll('$(MSBuildThisFileDirectory)', '');
      if (/\$\(|@\(|%\(/.test(withDir)) continue;
      const pattern = path.posix.normalize(path.posix.join(dir, withDir.replaceAll('\\', '/')));
      items.push({ kind, pattern, pack: attr.Pack === 'true' });
    }
  }
  return items;
}

/** The items that live outside `dir` (a project's folder), minus the exempted ones. */
export const outsideItems = (items, dir) =>
  items.filter((item) => !item.pattern.startsWith(`${dir}/`) && !isPackedReadme(item));

/**
 * Expands input names into repo-relative globs: `{ positive, negative }`. `^name` entries are not followed here (see
 * `contributions`). A project's own namedInputs win over the workspace's, as in Nx.
 */
export function expand(entries, project, workspaceInputs) {
  const positive = [];
  const negative = [];
  const seen = new Set();
  const visit = (list) => {
    for (const entry of list) {
      if (typeof entry !== 'string' || entry.startsWith('^')) continue;
      const negated = entry.startsWith('!');
      const text = negated ? entry.slice(1) : entry;
      if (!text.includes('{') && !text.includes('/')) {
        if (seen.has(text)) continue;
        seen.add(text);
        visit(project.namedInputs?.[text] ?? workspaceInputs[text] ?? []);
        continue;
      }
      const glob = text.replaceAll('{projectRoot}', project.root).replaceAll('{workspaceRoot}', '').replace(/^\/+/, '');
      (negated ? negative : positive).push(glob);
    }
  };
  visit(entries);
  return { positive, negative };
}

/** The projects a project depends on, directly and through others (Nx hashes the dependent tasks' inputs too). */
export function transitiveDependencies(name, dependencies, nodes) {
  const found = new Set();
  const queue = [name];
  while (queue.length) {
    for (const { target } of dependencies[queue.pop()] ?? []) {
      if (!nodes[target] || found.has(target)) continue;
      found.add(target);
      queue.push(target);
    }
  }
  return [...found];
}

/**
 * The glob sets a target's inputs put into its hash: the project's own, and for each `^name` the dependencies' own `name`
 * expansion. A file is hashed when a set has a positive glob for it and none of that set's negative globs.
 */
export function hashedSets(name, inputs, graph, workspaceInputs) {
  const project = graph.nodes[name].data;
  const sets = [expand(inputs, project, workspaceInputs)];
  for (const entry of inputs.filter((input) => typeof input === 'string' && input.startsWith('^'))) {
    for (const dependency of transitiveDependencies(name, graph.dependencies, graph.nodes))
      sets.push(expand([entry.slice(1)], graph.nodes[dependency].data, workspaceInputs));
  }
  return sets;
}

export const isHashed = (file, sets) =>
  sets.some(({ positive, negative }) => positive.some((g) => matches(g, file)) && !negative.some((g) => matches(g, file)));

/** The tracked files an item (a path or a glob) names. */
export const filesOf = (item, tracked) => tracked.filter((file) => matches(item.pattern, file));

/**
 * The items of one project that none of its targets' hashes hold. Returns `{ item, files, targets }` per item, `targets`
 * being the targets that miss it.
 */
export function findUncovered({ name, items, targets, graph, workspaceInputs, tracked }) {
  const problems = [];
  const sets = Object.fromEntries(
    Object.entries(targets).map(([target, inputs]) => [target, hashedSets(name, inputs, graph, workspaceInputs)]),
  );
  for (const item of items) {
    const files = filesOf(item, tracked);
    const missing = Object.keys(sets).filter((target) => files.some((file) => !isHashed(file, sets[target])));
    if (missing.length)
      problems.push({
        item,
        files: files.filter((file) => missing.some((target) => !isHashed(file, sets[target]))),
        targets: missing,
      });
  }
  return problems;
}

const describe = ({ project, source, item, files, targets, file }) =>
  `${source} (${item.kind}) takes ${files.length > 1 ? `${files.length} files` : files[0]} from outside ${project}'s folder, ` +
  `and the ${targets.join(' and ')} hash of ${project} does not hold it.\n` +
  `  Add to ${file}, under "namedInputs": { "default": [...] }:  "{workspaceRoot}/${item.pattern}"`;

// --- the real workspace ---------------------------------------------------------------------------------------------

const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 });
const tracked = git('ls-files', '-z').split('\0').filter(Boolean);

function loadGraph() {
  const dir = mkdtempSync(path.join(tmpdir(), 'linked-inputs-'));
  try {
    const out = path.join(dir, 'graph.json');
    // NX_DAEMON=false: no background process on CI. The graph is built in-process, which `nx affected` already does.
    execFileSync(process.execPath, [path.join(REPO, 'node_modules', 'nx', 'dist', 'bin', 'nx.js'), 'graph', `--file=${out}`], {
      cwd: REPO,
      env: { ...process.env, NX_DAEMON: 'false', NX_TUI: 'false', NX_NO_CLOUD: 'true' },
      stdio: 'ignore',
    });
    return JSON.parse(readFileSync(out, 'utf8')).graph;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('every file a project takes from outside its folder is an input of that project', { timeout: 120_000 }, () => {
  const graph = loadGraph();
  const workspaceInputs = JSON.parse(readFileSync(path.join(REPO, 'nx.json'), 'utf8')).namedInputs;
  const byRoot = new Map(Object.values(graph.nodes).map((node) => [node.data.root, node]));
  const failures = [];

  for (const csproj of tracked.filter((file) => file.endsWith('.csproj'))) {
    const dir = path.posix.dirname(csproj);
    const node = byRoot.get(dir);
    if (!node) continue; // test fixtures and template content: not projects of this workspace
    const targets = {};
    for (const target of ['build', 'test']) {
      const inputs = node.data.targets?.[target]?.inputs;
      if (inputs) targets[target] = inputs;
    }
    const items = outsideItems(readItems(readFileSync(path.join(REPO, csproj), 'utf8'), dir), dir);
    for (const { item, files, targets: missing } of findUncovered({
      name: node.name, items, targets, graph, workspaceInputs, tracked,
    }))
      failures.push(describe({ project: node.name, source: csproj, item, files, targets: missing, file: `${dir}/project.json` }));
  }

  // The root's build files apply to every project: only sharedGlobals reaches them all.
  const shared = expand(['sharedGlobals'], { root: '' }, workspaceInputs);
  for (const rootFile of ['Directory.Build.props', 'Directory.Build.targets']) {
    for (const item of readItems(readFileSync(path.join(REPO, rootFile), 'utf8'), '')) {
      if (isPackedReadme(item)) continue;
      const files = filesOf(item, tracked).filter((file) => !isHashed(file, [shared]));
      if (files.length)
        failures.push(describe({ project: 'every project', source: rootFile, item, files, targets: ['build'], file: 'nx.json' })
          .replace('under "namedInputs": { "default": [...] }', 'under "namedInputs": { "sharedGlobals": [...] }'));
    }
  }

  assert.ok(failures.length === 0, `${failures.length} undeclared outside file(s):\n${failures.join('\n')}\n`);
});

// --- the pure functions, on small samples ---------------------------------------------------------------------------

const sampleGraph = {
  nodes: {
    lib: { name: 'lib', data: { root: 'libs/lib' } },
    app: { name: 'app', data: { root: 'apps/app' } },
    top: { name: 'top', data: { root: 'apps/top' } },
  },
  dependencies: { app: [{ source: 'app', target: 'lib' }], top: [{ source: 'top', target: 'app' }, { source: 'top', target: 'npm:x' }] },
};
const sampleInputs = {
  default: ['{projectRoot}/**/*', 'sharedGlobals'],
  production: ['default', '!{projectRoot}/**/*.Tests/**/*'],
  sharedGlobals: ['{workspaceRoot}/global.json'],
};
const build = ['production', '^production'];
const run = (items, graph = sampleGraph, name = 'app', targets = { build }) =>
  findUncovered({ name, items, targets, graph, workspaceInputs: sampleInputs, tracked: ['libs/lib/a.cs', 'libs/other/b.cs', 'x/t.json'] });

test('readItems resolves paths against the project folder', () => {
  const xml = `<Project>
    <Compile Include="..\\Shared\\*.cs" Link="x\\%(Filename)" />
    <None Include="$(MSBuildThisFileDirectory)..\\..\\x\\t.json;a.txt" />
    <Import Project="..\\..\\libs\\t.targets" />
    <Compile Include="$(IntermediateOutputPath)gen.cs" />
    <ProjectReference Include="..\\Lib\\Lib.csproj" />
  </Project>`;
  assert.deepEqual(readItems(xml, 'apps/app').map((item) => [item.kind, item.pattern]), [
    ['Compile', 'apps/Shared/*.cs'],
    ['None', 'x/t.json'],
    ['None', 'apps/app/a.txt'],
    ['Import', 'libs/t.targets'],
  ]);
});

test('outsideItems drops files inside the folder and packed READMEs, and nothing else', () => {
  const items = readItems(
    `<None Include="..\\README.md" Pack="true" /><None Include="..\\README.md" /><Compile Include="a.cs" />`, 'libs/lib/sub');
  assert.deepEqual(outsideItems(items, 'libs/lib/sub').map((item) => item.pack), [false]);
});

test('a file in a dependency folder is hashed through ^production', () => {
  assert.deepEqual(run(readItems('<Compile Include="..\\..\\libs\\lib\\a.cs" />', 'apps/app')), []);
});

test('a file in a folder no project owns is not hashed, and the fix names it', () => {
  const [problem] = run(readItems('<Compile Include="..\\..\\libs\\other\\b.cs" />', 'apps/app'));
  assert.deepEqual(problem.files, ['libs/other/b.cs']);
  assert.deepEqual(problem.targets, ['build']);
  assert.match(describe({ project: 'app', source: 'apps/app/app.csproj', ...problem, file: 'apps/app/project.json' }),
    /Add to apps\/app\/project\.json.*"\{workspaceRoot\}\/libs\/other\/b\.cs"/s);
});

test('the dependency\'s production exclusions apply to its files', () => {
  const graph = structuredClone(sampleGraph);
  graph.nodes.lib.data.namedInputs = { production: ['{projectRoot}/**/*', '!{projectRoot}/**/*.cs'] };
  assert.equal(run(readItems('<Compile Include="..\\..\\libs\\lib\\a.cs" />', 'apps/app'), graph).length, 1);
});

test('a dependency is followed through the projects in between', () => {
  const items = readItems('<Compile Include="..\\..\\libs\\lib\\a.cs" />', 'apps/top');
  assert.deepEqual(run(items, sampleGraph, 'top'), []);
});

test('a glob declared in the project\'s own namedInputs covers the file', () => {
  const graph = structuredClone(sampleGraph);
  graph.nodes.app.data.namedInputs = { default: ['{projectRoot}/**/*', '{workspaceRoot}/libs/other/*.cs'] };
  assert.deepEqual(run(readItems('<Compile Include="..\\..\\libs\\other\\b.cs" />', 'apps/app'), graph), []);
});

test('a project is checked per target: a file only the build hash holds fails the test hash', () => {
  const graph = structuredClone(sampleGraph);
  graph.nodes.app.data.namedInputs = { production: ['{projectRoot}/**/*', '{workspaceRoot}/libs/other/*.cs'] };
  const items = readItems('<Compile Include="..\\..\\libs\\other\\b.cs" />', 'apps/app');
  const [problem] = run(items, graph, 'app', { build, test: ['default', '^production'] });
  assert.deepEqual(problem.targets, ['test']);
});
