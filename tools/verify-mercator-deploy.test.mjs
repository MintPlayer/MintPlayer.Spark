// Mercator's deployment files (docs/mercator_PRD.md D8, D26, §5.31): apps/Mercator/docker-compose.yml, its Dockerfile,
// .github/workflows/mercator-deploy.yml and mercator-image-check.yml. Nothing here runs Docker; it checks the files
// against each other and against the code (as verify-mintplayer-deploy.test.mjs):
//
// - the app, pull-only, pinned, joining Traefik's `web` (with traefik.docker.network=web) and the two backend networks
//   it shares with CodeCoverage and the mail relay (mercator-raven, mercator-mail; their members, TLS and the deploys'
//   part: verify-backend-networks.test.mjs);
// - one host, hard-coded, and the same one everywhere the app names itself (mailed links, the passkey RP id);
// - production sends mail through the relay and never through the pickup folder;
// - the image builds the SPA with its generators (`^generate`), never from a committed output;
// - the workflows' path filters, the Dockerfile's COPY lines and the csproj graph name the same projects;
// - the deploy uses only CodeCoverage's secret names, and its readiness bound covers the healthcheck's start period;
// - every ${VAR} of the compose file is documented in apps/Mercator/.env.example.
//
// Run: npm run test:tools (node --test over tools/*.test.mjs); CI runs it in pull-request.yml.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');
const posix = (p) => p.split(path.sep).join('/');

/** The transitive ProjectReference closure of a csproj, as repo-relative posix paths. Not imported from another
 *  verify-*.test.mjs: importing a test file registers its tests in this run too. */
function projectClosure(csproj) {
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const dir = path.dirname(path.join(REPO, rel));
    for (const match of read(rel).matchAll(/<ProjectReference\s+Include="([^"]+)"/g)) {
      visit(posix(path.relative(REPO, path.resolve(dir, match[1].replaceAll('\\', '/')))));
    }
  };
  visit(csproj);
  return [...seen].sort();
}
const yaml = (rel) => YAML.parse(read(rel));
const json = (rel) => JSON.parse(read(rel).replace(/^\s*\/\/.*$/gm, ''));

const COMPOSE = 'apps/Mercator/docker-compose.yml';
const DEPLOY = '.github/workflows/mercator-deploy.yml';
const CHECK = '.github/workflows/mercator-image-check.yml';
const APP_CSPROJ = 'apps/Mercator/Mercator/Mercator.csproj';
const APP_DOCKERFILE = 'apps/Mercator/Mercator/Dockerfile';
const CLIENT_PROJECT = 'apps/Mercator/Mercator/ClientApp/project.json';
const APP = 'mercator-app';
const HOST = 'mercator.mintplayer.com';

const compose = yaml(COMPOSE);
const services = compose.services ?? {};
const networksOf = (service) => (Array.isArray(service.networks) ? service.networks : Object.keys(service.networks ?? {}));
const pathsOf = (workflow, event) => yaml(workflow).on[event].paths;
// The .NET libraries of the closure; ng-spark and Mercator's TypeScript libraries are baked in through Nx instead.
const libFilters = (paths) => paths
  .filter((p) => p.startsWith('libs/') && p.endsWith('/**') && !p.startsWith('libs/node_packages/') && p !== 'libs/mercator/**')
  .map((p) => p.slice(0, -3))
  .sort();

test('one service, the app, pull-only, pinned, with a limit and a healthcheck', () => {
  assert.deepEqual(Object.keys(services), [APP]);
  const app = services[APP];
  assert.equal(app.image, 'ghcr.io/mintplayer/mercator:master');
  assert.equal(app.build, undefined, 'pull-only (no build block)');
  assert.equal(app.ports, undefined, 'publishes no port');
  assert.ok(app.mem_limit, 'has a mem_limit');
  assert.ok(app.healthcheck?.test, 'has a healthcheck');
});

test('the app joins Traefik and the backend networks it shares with CodeCoverage and the relay, nothing else', () => {
  assert.deepEqual(networksOf(services[APP]).sort(), ['mercator-mail', 'mercator-raven', 'web']);
  assert.equal(compose.networks.web?.external, true);
  for (const network of ['mercator-raven', 'mercator-mail']) {
    assert.deepEqual(compose.networks[network], { external: true, name: network }, `${network} is external, by name`);
  }
});

test('the router serves one host, hard-coded, and it is the host the app names itself by', () => {
  const labels = services[APP].labels;
  assert.ok(labels.includes('traefik.docker.network=web'), 'traefik.docker.network=web (several networks)');
  assert.ok(labels.includes(`traefik.http.routers.mercator.rule=Host(\`${HOST}\`)`));
  assert.ok(labels.includes('traefik.http.routers.mercator.tls.certresolver=letsencrypt'));
  assert.ok(labels.includes('traefik.http.services.mercator.loadbalancer.server.port=8080'));
  assert.ok(!labels.some((l) => l.startsWith('traefik.') && l.includes('${')), 'no Traefik label is interpolated');

  const settings = json('apps/Mercator/Mercator/appsettings.json');
  const production = json('apps/Mercator/Mercator/appsettings.Production.json');
  assert.equal(new URL(production.Spark.Auth.PublicBaseUrl).host, HOST, 'mailed links (Spark:Auth:PublicBaseUrl)');
  assert.equal(new URL(settings.Mercator.PublicBaseUrl).host, HOST, 'Mercator:PublicBaseUrl');
  assert.equal(settings.Mercator.PasskeyServerDomain, HOST, 'the passkey RP id');
});

test('the healthcheck probes the health endpoint the app maps', () => {
  assert.match(JSON.stringify(services[APP].healthcheck.test), /GET \/health /);
  assert.match(read('apps/Mercator/Mercator/Program.cs'), /MapHealthChecks\("\/health"\)\.AllowAnonymous\(\)/);
});

test('production mails through the relay, never through the pickup folder', () => {
  const env = services[APP].environment;
  assert.ok(env.some((e) => e.startsWith('Spark__Mail__Smtp__Host=')), 'Spark:Mail:Smtp:Host is set');
  assert.ok(!env.some((e) => e.startsWith('Spark__Mail__PickupFolder')), 'no PickupFolder in the deployment');
  for (const file of ['appsettings.json', 'appsettings.Production.json']) {
    assert.equal(json(`apps/Mercator/Mercator/${file}`).Spark?.Mail?.PickupFolder, undefined, `${file} sets no PickupFolder (both set refuses to start)`);
  }
  // The relay accepts only the sender domains it signs; Mercator sends as one it already has.
  const from = /Spark__Mail__From__Address=\$\{MAIL_FROM_ADDRESS:-([^}]+)\}/.exec(env.join('\n'))?.[1];
  const relay = /ALLOWED_SENDER_DOMAINS=\$\{MAIL_SENDER_DOMAIN:-([^}]+)\}/.exec(read('apps/MailRelay/docker-compose.yml'))?.[1];
  assert.ok(from && relay, 'both defaults are found');
  assert.ok(relay.split(' ').includes(from.split('@')[1]), `the relay accepts ${from}`);
});

test('the image builds the SPA through Nx, which runs the generators first; nothing generated is copied in', () => {
  const dockerfile = read(APP_DOCKERFILE);
  assert.match(dockerfile, /^RUN npx nx run @spark-apps\/mercator:build --configuration=production --skip-nx-cache$/m);
  // Nx's daemon can stop itself halfway an image build, and the build fails with it (#825).
  assert.match(dockerfile, /^ENV NX_DAEMON=false$/m);
  const build = json(CLIENT_PROJECT).targets.build;
  assert.ok(build.dependsOn.includes('^generate'), 'the client build runs its dependencies\' generate (the grids, the Polyglot twin)');
  // No server rendering, so no Node.js in the runtime stage (the build stage installs it for Nx).
  assert.doesNotMatch(read('apps/Mercator/Mercator/Program.cs'), /Prerender/);
  const runtime = dockerfile.slice(0, dockerfile.indexOf('AS build'));
  assert.doesNotMatch(runtime, /nodejs/, 'the runtime stage installs no Node.js');
});

test('the Dockerfile and both workflows name exactly the csproj graph', () => {
  const closure = projectClosure(APP_CSPROJ);
  const copied = [...read(APP_DOCKERFILE).matchAll(/^COPY \["([^"]+\.csproj)"/gm)].map((m) => m[1]).sort();
  assert.deepEqual(copied, closure, 'the Dockerfile COPYs every csproj of the closure before restore, and nothing else');

  const libs = closure.filter((p) => p.startsWith('libs/')).map((p) => path.posix.dirname(p)).sort();
  assert.deepEqual(libFilters(pathsOf(DEPLOY, 'push')), libs, 'mercator-deploy.yml deploys on a change to any library of the closure');
  const apps = closure.filter((p) => p.startsWith('apps/')).map((p) => `${path.posix.dirname(p)}/**`);
  for (const filter of apps) assert.ok(pathsOf(DEPLOY, 'push').includes(filter), `the deploy filter has ${filter}`);
  for (const filter of ['libs/mercator/**', 'libs/node_packages/ng-spark/**', 'libs/node_packages/preset-diff/**', 'libs/node_packages/keymap/**', 'tools/mercator-grids.mjs', 'tools/polyglot-generate.mjs']) {
    assert.ok(pathsOf(DEPLOY, 'push').includes(filter), `the deploy filter has ${filter} (built into the image by Nx)`);
  }
  const deployPaths = pathsOf(DEPLOY, 'push').filter((p) => !p.startsWith('.github/'));
  const checkPaths = pathsOf(CHECK, 'pull_request').filter((p) => !p.startsWith('.github/'));
  assert.deepEqual(checkPaths, deployPaths, 'mercator-image-check.yml mirrors the deploy\'s filter');
});

test('the deploy uses CodeCoverage\'s secret names and waits as long as the healthcheck allows', () => {
  const secrets = (text) => new Set([...text.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]));
  const known = secrets(read('.github/workflows/code-coverage-deploy.yml'));
  for (const name of secrets(read(DEPLOY))) assert.ok(known.has(name), `secrets.${name} is one CodeCoverage's deploy already uses`);

  // The wait for the app: the loop after its stack is started. The one before it waits for CodeCoverage's database.
  const script = read(DEPLOY).split('docker compose --env-file .env up -d')[1] ?? '';
  const probes = Number(/seq 1 (\d+)/.exec(script)?.[1]);
  const interval = Number(/^\s*sleep (\d+)$/m.exec(script)?.[1]);
  const startPeriod = Number(/^(\d+)s$/.exec(services[APP].healthcheck.start_period)?.[1]);
  assert.ok(probes * interval >= startPeriod, `readiness bound ${probes * interval}s covers start_period ${startPeriod}s`);
});

test('every variable of the compose file is documented in .env.example', () => {
  const used = new Set([...read(COMPOSE).matchAll(/\$\{([A-Z0-9_]+)/g)].map((m) => m[1]));
  const example = read('apps/Mercator/.env.example');
  for (const name of used) assert.match(example, new RegExp(`^#?${name}=`, 'm'), `${name} is in apps/Mercator/.env.example`);
});
