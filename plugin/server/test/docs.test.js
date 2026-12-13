import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SERVER_DIR } from './helpers.js';

const ROOT = path.resolve(SERVER_DIR, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the documented Docker setup keeps plain http on the server itself, and the migration leaves a readable world', () => {
  const readme = read('README.md');
  const dockerfile = read('Dockerfile');
  for (const [name, text] of [['README.md', readme], ['Dockerfile', dockerfile]]) {
    const runs = text.split('\n').filter((l) => /docker run\b/.test(l));
    assert.ok(runs.length, `${name} shows docker run`);
    for (const l of runs) assert.match(l, /-p 127\.0\.0\.1:4319:4319/, `${name}: ${l.trim()}`);
  }
  assert.match(readme, /docker cp [^\n]*world\.json myworld:\/data\/world\.json/);
  assert.match(readme, /docker exec -u root myworld chown node:node \/data\/world\.json/);
});

test('the Docker healthcheck asks the port the server listens on', () => {
  const check = read('Dockerfile')
    .split('\n')
    .find((l) => l.startsWith('HEALTHCHECK'));
  assert.ok(check && !/CMD \[/.test(check), 'shell form, so the variables are read when it runs');
  assert.match(check, /\$\{PORT:-\$\{MYWORLD_PORT:-4319\}\}/);
});
