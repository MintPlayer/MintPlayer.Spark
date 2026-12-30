// Node resolves no import without its extension; the generated files leave it out, as bundlers want.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
for (const name of readdirSync('out').filter((n) => n.endsWith('.ts'))) {
  const text = readFileSync(`out/${name}`, 'utf8');
  writeFileSync(`out/${name}`, text.replace(/(from\s+["'])(\.\/[\w-]+)(["'])/g, '$1$2.ts$3'));
}
