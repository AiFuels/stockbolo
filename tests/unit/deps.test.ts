// Guards the dependency cleanup: the server's runtime deps are declared and pinned by the lockfile,
// and the dead Vercel / Gemini-API / Cloudflare leftovers stay gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const lock = JSON.parse(readFileSync(new URL('package-lock.json', root), 'utf8'));
const all = { ...pkg.dependencies, ...pkg.devDependencies };

test('ws is a direct runtime dependency with an exact version', () => {
  assert.match(pkg.dependencies?.ws ?? '', /^\d+\.\d+\.\d+$/);
  assert.equal(lock.packages['node_modules/ws']?.version, pkg.dependencies.ws);
});

test('the build tools the scripts call are declared', () => {
  for (const name of ['esbuild', 'tsx', 'typescript', 'vite', '@biomejs/biome']) assert.ok(all[name], `${name} missing`);
});

test('dead deploy-target packages are gone', () => {
  for (const name of ['@vercel/node', '@google/genai']) {
    assert.equal(all[name], undefined, `${name} is back in package.json`);
    assert.equal(lock.packages[`node_modules/${name}`], undefined, `${name} is back in package-lock.json`);
  }
});

test('client-only packages stay out of the runtime image', () => {
  for (const name of ['three', 'leaflet', '@types/leaflet']) assert.equal(pkg.dependencies?.[name], undefined, `${name} is a runtime dependency`);
});

test('dead Vercel and Cloudflare Worker files stay deleted', () => {
  for (const f of ['vercel.json', 'proxy', 'api/token.ts', 'api/usage.ts']) assert.equal(existsSync(new URL(f, root)), false, `${f} exists`);
});
