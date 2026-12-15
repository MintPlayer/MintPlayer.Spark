import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import mercator from '../../../App_Data/translations.json';
import spark from '../../../../../../libs/spark/MintPlayer.Spark/App_Data/translations.json';

// Every text key the app names as it is (`'app.x' | t` in a template, `t('app.x')` in code) has its text in English, French and
// Dutch, in Mercator's file or in Spark's shared one. A missing key shows as itself: six of Stage 4's dialogs said
// "common.ok", which Spark's file doesn't have (found by hand in the browser, 2026-12-15).

type Texts = Record<string, Record<string, Record<string, string> | undefined> | undefined>;
const files = [mercator, spark] as unknown as Texts[];
const app = __dirname;

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (/node_modules|\.spec\.ts$/.test(path)) return [];
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return /\.(html|ts)$/.test(name) ? [path] : [];
  });
}

const known = (key: string): boolean => {
  const [area, ...rest] = key.split('.');
  const entry = (texts: Texts) => texts[area]?.[rest.join('.')];
  return files.some((texts) => ['en', 'fr', 'nl'].every((language) => (entry(texts)?.[language] ?? '') !== ''));
};

describe('text keys', () => {
  it('named in the templates and the code have their text in the three languages', () => {
    const named = new Map<string, string>();
    for (const file of sourcesUnder(app)) {
      const pattern = file.endsWith('.html') ? /'((?:app|common|spark)\.[A-Za-z0-9_]+)'\s*\|\s*t\b/g : /\bt\(\s*'((?:app|common|spark)\.[A-Za-z0-9_]+)'/g;
      for (const match of readFileSync(file, 'utf8').matchAll(pattern)) named.set(match[1], file.slice(app.length + 1).replace(/\\/g, '/'));
    }
    expect(named.size).toBeGreaterThan(500);
    expect([...named].filter(([key]) => !known(key)).map(([key, file]) => `${key} (${file})`)).toEqual([]);
  });
});
