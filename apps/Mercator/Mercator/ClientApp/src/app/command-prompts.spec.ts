import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import translations from '../../../App_Data/translations.json';

// Every prompt a command asks has its text in the three languages. The command line shows `app.prompt<Key>` (`keyOf`), and a
// missing one shows as the key itself: twelve of Stage 4's prompts did (the dimension line's place, the leader's points, the
// PDF's layers), found by a browser test that read "app.promptDimLinePosition". The prompts are read from the code: a literal
// after `prompt:`, or each branch of a choice between two (`a ? 'x' : 'y'`), never the condition's own literals.

const repo = join(__dirname, '..', '..', '..', '..', '..', '..');
const roots = [join(repo, 'libs', 'mercator'), join(repo, 'apps', 'Mercator', 'Mercator', 'ClientApp', 'src', 'app')];
const skipped = /node_modules|[\\/]dist[\\/]|[\\/]generated[\\/]|[\\/]testing[\\/]|\.test\.ts$|\.spec\.ts$|-test-kit\.ts$|\.testing\.ts$|test-support/;

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (skipped.test(path)) return [];
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

/** The expression after each `prompt:`, up to the comma, brace or line end that closes it. */
function promptExpressions(source: string): string[] {
  return [...source.matchAll(/\bprompt:\s*/g)].map((match) => {
    let depth = 0;
    let end = match.index + match[0].length;
    for (; end < source.length; end++) {
      const c = source[end];
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if ((c === ',' || c === '\n') && depth === 0) break;
    }
    return source.slice(match.index + match[0].length, end).trim();
  });
}

/** The prompt keys an expression can give: the whole literal, or the branches of a choice. */
const keysOf = (expression: string): string[] => [...expression.matchAll(/(?:^|[?:]\s*)'([A-Za-z][A-Za-z0-9_]*)'/g)].map((match) => match[1]);

const texts = (translations as unknown as { app: Record<string, Record<string, string>> }).app;

describe('command prompts', () => {
  it('have their text in English, French and Dutch', () => {
    const used = new Map<string, string>();
    for (const file of roots.flatMap(sourcesUnder)) {
      for (const expression of promptExpressions(readFileSync(file, 'utf8'))) {
        for (const key of keysOf(expression)) used.set(`prompt${key.charAt(0).toUpperCase()}${key.slice(1)}`, relative(repo, file).replace(/\\/g, '/'));
      }
    }
    expect(used.size).toBeGreaterThan(200);
    const missing = [...used].filter(([key]) => !['en', 'fr', 'nl'].every((language) => (texts[key]?.[language] ?? '') !== '')).map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });
});
