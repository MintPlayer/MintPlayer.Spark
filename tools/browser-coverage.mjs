#!/usr/bin/env node
/**
 * Turns the V8 coverage that a browser test read from a page and its web workers into a Cobertura report
 * of the TypeScript sources (docs/mercator_leftovers_PRD.md, D26, F8).
 *
 *   node tools/browser-coverage.mjs --dist <bundle dir> --captures <dir> --out <coverage.cobertura.xml> [--root <repo>]
 *
 * What goes in
 *   - The bundle dir: the built scripts and their `.js.map` files (the `coverage` build configuration writes them; the
 *     production build has none, and the deployed image never gets any).
 *   - The captures dir: one `*.json` per `Profiler.takePreciseCoverage` call, `{ "result": [ScriptCoverage, ...] }`.
 *     A page and each of its workers write their own. Many captures of one script merge.
 *
 * Why it is more than a conversion
 *   V8 leaves out what never ran. A script that was never loaded is not in the answer, and a function that was
 *   never compiled is not in its script's answer either: it sits inside the count of the code around it, which ran.
 *   Read naively, that code counts as covered. So:
 *     1. Every script of the bundle dir seeds the report: its mapped source lines exist, with 0 hits.
 *     2. Every function of a script (found by parsing it) that V8 did not report gets a count of 0.
 *   A line counts as hit when a mapped piece of it ran. A line that no piece of the bundle maps is not executable
 *   (a type, a comment, an import that was folded away) and is not in the report.
 *
 * Paths are relative to the repository root, with forward slashes, and only tracked files are reported, so the
 * coverage server resolves each one exactly (tools/verify-coverage-paths.mjs checks that in CI).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------------------------------------------------
// What does not count: the lab pages (development builds only), the benchmark and the synthetic drawings, and tests.
// ---------------------------------------------------------------------------------------------------------------------

const NOT_COUNTED = [
  /(^|\/)node_modules\//,
  /(^|\/)lab\//,
  /(^|\/)bench\.ts$/,
  /(^|\/)synthetic\.ts$/,
  /(^|\/)[^/]*\.(spec|test)\.[cm]?[jt]s$/,
  /\.testing\.[cm]?[jt]s$/,
];

export const isCounted = (relativePath) => !NOT_COUNTED.some((pattern) => pattern.test(relativePath));

// ---------------------------------------------------------------------------------------------------------------------
// Source maps
// ---------------------------------------------------------------------------------------------------------------------

const BASE64 = new Map([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]));

/** Decodes a source map's `mappings` into segments `{ line, column, source, sourceLine }` (all 0 based). */
export function decodeMappings(mappings) {
  const segments = [];
  let source = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  let line = 0;
  for (const generatedLine of mappings.split(';')) {
    let column = 0;
    if (generatedLine !== '') {
      for (const part of generatedLine.split(',')) {
        const values = [];
        let value = 0;
        let shift = 0;
        for (const char of part) {
          const digit = BASE64.get(char);
          if (digit === undefined) throw new Error(`Not a source map's mappings: '${char}'`);
          value += (digit & 31) << shift;
          if (digit & 32) {
            shift += 5;
          } else {
            values.push(value & 1 ? -(value >> 1) : value >> 1);
            value = 0;
            shift = 0;
          }
        }
        if (values.length === 0) continue;
        column += values[0];
        if (values.length >= 4) {
          source += values[1];
          sourceLine += values[2];
          sourceColumn += values[3];
          segments.push({ line, column, source, sourceLine });
        }
      }
    }
    line++;
  }
  return segments;
}

const lineStarts = (code) => {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
};

/** The repository-relative, forward-slash path of a map's source, or null when it is outside the repository. */
export function sourcePath(mapFile, sourceRoot, source, repoRoot) {
  return sourceCandidates(mapFile, sourceRoot, source, repoRoot)[0] ?? null;
}

/**
 * The repository-relative paths a map's source can mean. Angular's builder writes them relative to a folder one level
 * below the workspace root (`../libs/x/src/a.ts`, measured on Mercator's bundle), not to the map file, so the leading
 * `../` are stripped as the second guess. The caller keeps the first one that is a tracked file.
 */
export function sourceCandidates(mapFile, sourceRoot, source, repoRoot) {
  if (/^(webpack|angular|data|https?):/i.test(source)) return [];
  const candidates = [];
  const absolute = path.resolve(path.dirname(mapFile), sourceRoot ?? '', source);
  const relative = path.relative(repoRoot, absolute).replace(/\\/g, '/');
  if (!relative.startsWith('..') && !path.isAbsolute(relative)) candidates.push(relative);
  const stripped = source.replace(/\\/g, '/').replace(/^(\.\.\/)+/, '');
  if (stripped !== '' && !path.isAbsolute(stripped) && !/^[a-z]:/i.test(stripped)) candidates.push(stripped);
  return candidates;
}

/**
 * One built script and its map: the code, and its mapped pieces ordered by their offset in the code.
 * `isTracked` and `isCounted` decide which sources are reported.
 */
export function buildScriptModel({ code, map, mapFile, repoRoot, isTracked }) {
  const files = map.sources.map((source) => {
    return sourceCandidates(mapFile, map.sourceRoot, source, repoRoot).find((c) => isTracked(c) && isCounted(c)) ?? null;
  });
  const starts = lineStarts(code);
  const pieces = [];
  for (const segment of decodeMappings(map.mappings)) {
    const file = files[segment.source];
    if (file === null || file === undefined || segment.line >= starts.length) continue;
    pieces.push({ offset: starts[segment.line] + segment.column, file, line: segment.sourceLine + 1 });
  }
  pieces.sort((a, b) => a.offset - b.offset);
  return { code, pieces };
}

// ---------------------------------------------------------------------------------------------------------------------
// The functions of a script (V8 does not report one that never ran)
// ---------------------------------------------------------------------------------------------------------------------

/** `[start, end)` of every function in the code, methods and constructors included (V8 gives them the same end). */
export function functionRanges(code, parse) {
  const ast = parse(code);
  const ranges = [];
  const visit = (node) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (typeof node.type !== 'string') return;
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      ranges.push([node.start, node.end]);
    }
    for (const key of Object.keys(node)) {
      if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key]);
    }
  };
  visit(ast);
  return ranges;
}

let acornParse;
function defaultParse(code) {
  acornParse ??= require('acorn').parse;
  return acornParse(code, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
}

// ---------------------------------------------------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The ranges that tell what ran, for one script and one capture: V8's own, plus a count of 0 for each function
 * that V8 did not report.
 */
export function countRanges(model, scriptCoverage, parse = defaultParse) {
  const ranges = [];
  const reportedEnds = new Set();
  for (const fn of scriptCoverage?.functions ?? []) {
    if (fn.ranges.length > 0) reportedEnds.add(fn.ranges[0].endOffset);
    for (const r of fn.ranges) ranges.push({ start: r.startOffset, end: r.endOffset, count: r.count });
  }
  // Parsed once for all captures of the script: the workers are read every second, and parsing a bundle takes far longer than a reading.
  model.functions ??= functionRanges(model.code, parse);
  for (const [start, end] of model.functions) {
    if (!reportedEnds.has(end)) ranges.push({ start, end, count: 0 });
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  return ranges;
}

/** The count of the innermost range at each piece, for pieces sorted by offset and ranges that nest. */
export function countsAtPieces(pieces, ranges) {
  const counts = new Array(pieces.length);
  const stack = [];
  let next = 0;
  for (let i = 0; i < pieces.length; i++) {
    const offset = pieces[i].offset;
    while (next < ranges.length && ranges[next].start <= offset) {
      const range = ranges[next++];
      while (stack.length > 0 && stack[stack.length - 1].end <= range.start) stack.pop();
      stack.push(range);
    }
    while (stack.length > 0 && stack[stack.length - 1].end <= offset) stack.pop();
    counts[i] = stack.length > 0 ? stack[stack.length - 1].count : 0;
  }
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------------------------------

/** Lines of the repository's files: `Map<file, Map<line, hits>>`. */
export class LineReport {
  files = new Map();

  /** The line exists (it is executable); a line that was never hit stays at 0. */
  seed(file, line) {
    let lines = this.files.get(file);
    if (!lines) this.files.set(file, (lines = new Map()));
    if (!lines.has(line)) lines.set(line, 0);
  }

  hit(file, line, count) {
    this.seed(file, line);
    if (count > 0) this.files.get(file).set(line, this.files.get(file).get(line) + count);
  }
}

/** Seeds the report with every mapped line of a script, all at 0 hits. */
export function seedScript(report, model) {
  for (const piece of model.pieces) report.seed(piece.file, piece.line);
}

/**
 * Adds one capture of one script. A line is hit when any piece of it ran in this capture; its hits are the highest
 * count of its pieces, summed over captures.
 */
export function addCapture(report, model, scriptCoverage, parse = defaultParse) {
  const counts = countsAtPieces(model.pieces, countRanges(model, scriptCoverage, parse));
  const { lines, lineOfPiece } = (model.lines ??= linesOfPieces(model.pieces));
  const best = new Array(lines.length).fill(0);
  counts.forEach((count, i) => {
    if (count > best[lineOfPiece[i]]) best[lineOfPiece[i]] = count;
  });
  lines.forEach(({ file, line }, i) => report.hit(file, line, best[i]));
}

/** The source lines of a script's pieces, each once, and which of them each piece belongs to. */
function linesOfPieces(pieces) {
  const lines = [];
  const known = new Map();
  const lineOfPiece = pieces.map(({ file, line }) => {
    const key = `${file}\0${line}`;
    if (!known.has(key)) known.set(key, lines.push({ file, line }) - 1);
    return known.get(key);
  });
  return { lines, lineOfPiece };
}

const escapeXml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function toCobertura(report, now = Date.now()) {
  const files = [...report.files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  let valid = 0;
  let covered = 0;
  const classes = files.map(([file, lines]) => {
    const rows = [...lines.entries()].sort(([a], [b]) => a - b);
    const hit = rows.filter(([, hits]) => hits > 0).length;
    valid += rows.length;
    covered += hit;
    const rate = rows.length === 0 ? 0 : hit / rows.length;
    const name = escapeXml(file);
    return (
      `      <class name="${name}" filename="${name}" line-rate="${rate.toFixed(4)}" branch-rate="0" complexity="0">\n` +
      `        <methods />\n        <lines>\n` +
      rows.map(([number, hits]) => `          <line number="${number}" hits="${hits}" branch="false" />\n`).join('') +
      `        </lines>\n      </class>\n`
    );
  });
  const rate = valid === 0 ? 0 : covered / valid;
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<coverage line-rate="${rate.toFixed(4)}" branch-rate="0" lines-covered="${covered}" lines-valid="${valid}" ` +
    `branches-covered="0" branches-valid="0" complexity="0" version="1.0" timestamp="${Math.floor(now / 1000)}">\n` +
    `  <packages>\n    <package name="browser" line-rate="${rate.toFixed(4)}" branch-rate="0" complexity="0">\n    <classes>\n` +
    classes.join('') +
    `    </classes>\n    </package>\n  </packages>\n</coverage>\n`
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------------------------------------------------

/** Reads the bundle dir and the captures, and returns the report. */
export function buildReport({ dist, captures, repoRoot, isTracked, parse = defaultParse }) {
  const report = new LineReport();
  const models = new Map();
  for (const name of readdirSync(dist)) {
    if (!name.endsWith('.js') || !existsSync(path.join(dist, `${name}.map`))) continue;
    const mapFile = path.join(dist, `${name}.map`);
    const model = buildScriptModel({
      code: readFileSync(path.join(dist, name), 'utf8'),
      map: JSON.parse(readFileSync(mapFile, 'utf8')),
      mapFile,
      repoRoot,
      isTracked,
    });
    models.set(name, model);
    seedScript(report, model);
  }
  let used = 0;
  for (const capture of readdirSync(captures).filter((n) => n.endsWith('.json')).sort()) {
    const { result } = JSON.parse(readFileSync(path.join(captures, capture), 'utf8'));
    for (const script of result ?? []) {
      let name;
      try {
        name = path.posix.basename(new URL(script.url).pathname);
      } catch {
        continue;
      }
      const model = models.get(name);
      if (!model) continue;
      addCapture(report, model, script, parse);
      used++;
    }
  }
  return { report, scripts: models.size, used };
}

function trackedFiles(repoRoot) {
  const output = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return new Set(output.split('\n').filter(Boolean));
}

function main(argv) {
  const arg = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  const dist = arg('dist');
  const captures = arg('captures');
  const out = arg('out');
  if (!dist || !captures || !out) {
    console.error('Usage: node tools/browser-coverage.mjs --dist <bundle dir> --captures <dir> --out <report> [--root <repo>]');
    return 2;
  }
  const repoRoot = path.resolve(arg('root') ?? process.cwd());
  const tracked = trackedFiles(repoRoot);
  const { report, scripts, used } = buildReport({
    dist: path.resolve(dist),
    captures: path.resolve(captures),
    repoRoot,
    isTracked: (file) => tracked.has(file),
  });
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, toCobertura(report));
  let lines = 0;
  let hit = 0;
  for (const rows of report.files.values()) for (const hits of rows.values()) (lines++, hits > 0 && hit++);
  console.log(`browser coverage: ${scripts} mapped scripts, ${used} script captures, ${report.files.size} files, ${hit}/${lines} lines -> ${out}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
