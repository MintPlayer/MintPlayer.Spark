// Mintbeats's deployment (docs/mintbeats_PRD.md §4.7, M10): the switch that keeps it off, the image's csproj closure and the
// workflows' path filters. The networks and certificates are verify-backend-networks.test.mjs's.
//
// Run: npm run test:tools (node --test over tools/*.test.mjs).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8').replaceAll('\r\n', '\n');

const APP_CSPROJ = 'apps/Mintbeats/Mintbeats/Mintbeats.csproj';
const DOCKERFILE = 'apps/Mintbeats/Mintbeats/Dockerfile';
const COMPOSE = 'apps/Mintbeats/docker-compose.yml';
const DEPLOY = '.github/workflows/mintbeats-deploy.yml';
const CHECK = '.github/workflows/mintbeats-image-check.yml';

function projectClosure(root) {
  const seen = new Set();
  const walk = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    for (const [, include] of read(rel).matchAll(/<ProjectReference\s+Include="([^"]+)"/g))
      walk(path.posix.normalize(path.posix.join(path.posix.dirname(rel), include.replaceAll('\\', '/'))));
  };
  walk(root);
  return [...seen].sort();
}

const pathsOf = (workflow, event) => YAML.parse(read(workflow)).on[event].paths;
const libFilters = (paths) => paths.filter((p) => /^libs\/[^/]+\/MintPlayer\.[^/]+\/\*\*$/.test(p) && !p.startsWith('libs/gs1/')).map((p) => p.slice(0, -3)).sort();

test('nothing is built or deployed until the owner sets MINTBEATS_DEPLOY_ENABLED', () => {
  const jobs = YAML.parse(read(DEPLOY)).jobs;
  for (const [name, job] of Object.entries(jobs)) {
    assert.match(String(job.if ?? ''), /vars\.MINTBEATS_DEPLOY_ENABLED == 'true'/, `the job ${name} is behind the switch`);
  }
});

test('the image check never pushes', () => {
  const text = read(CHECK);
  assert.doesNotMatch(text, /login-action|push: true|ssh-action/);
});

test('the Dockerfile and both workflows name exactly the csproj graph', () => {
  const closure = projectClosure(APP_CSPROJ);
  const copied = [...read(DOCKERFILE).matchAll(/^COPY \["([^"]+\.csproj)"/gm)].map((m) => m[1]).sort();
  assert.deepEqual(copied, closure, 'the Dockerfile COPYs every csproj of the closure before restore, and nothing else');

  const libs = closure.filter((p) => p.startsWith('libs/')).map((p) => path.posix.dirname(p)).sort();
  assert.deepEqual(libFilters(pathsOf(DEPLOY, 'push')), libs, 'mintbeats-deploy.yml deploys on a change to any library of the closure');
  const deployPaths = pathsOf(DEPLOY, 'push').filter((p) => !p.startsWith('.github/'));
  const checkPaths = pathsOf(CHECK, 'pull_request').filter((p) => !p.startsWith('.github/'));
  assert.deepEqual(checkPaths, deployPaths, 'mintbeats-image-check.yml mirrors the deploy\'s filter');
});

test('the router serves one host, the one the app names itself by', () => {
  const app = YAML.parse(read(COMPOSE)).services['mintbeats-app'];
  assert.ok(app.labels.includes('traefik.http.routers.mintbeats.rule=Host(`mintbeats.mintplayer.com`)'));
  // .NET reads comments in a settings file; JSON.parse doesn't.
  const settings = read('apps/Mintbeats/Mintbeats/appsettings.Production.json').replace(/^\s*\/\/.*$/gm, '');
  assert.equal(new URL(JSON.parse(settings).Spark.Auth.PublicBaseUrl).host, 'mintbeats.mintplayer.com');
});

test('every variable of the compose file is documented in .env.example', () => {
  const used = new Set([...read(COMPOSE).matchAll(/\$\{([A-Z0-9_]+)/g)].map((m) => m[1]));
  const example = read('apps/Mintbeats/.env.example');
  for (const name of used) assert.match(example, new RegExp(`^#?${name}=`, 'm'), `${name} is in apps/Mintbeats/.env.example`);
});
