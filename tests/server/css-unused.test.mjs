// Keeps the stylesheets free of dead rules: every class and id a selector names must be emitted
// somewhere in src/, shared/ or the HTML pages (see scripts/css-unused.mjs for the allow-list).
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const script = new URL('../../scripts/css-unused.mjs', import.meta.url).pathname;

test('no CSS selector names a class or id the app never emits', () => {
  const run = spawnSync(process.execPath, [script, '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, `unused selectors:\n${run.stdout}${run.stderr}`);
});
