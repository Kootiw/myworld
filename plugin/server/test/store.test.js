import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { tempDir } from './helpers.js';

test('a new world has the civic houses and the court', () => {
  const store = new Store(tempDir());
  const s = store.read((x) => x);
  assert.deepEqual(['townhall', 'treasury', 'guild'].filter((id) => s.houses[id]), ['townhall', 'treasury', 'guild']);
  assert.equal(s.rev, 0);
  assert.equal(store.exists(), false, 'reading does not write');
});

test('changes are saved, counted and private', () => {
  const dir = tempDir();
  const store = new Store(dir);
  const out = store.transact((s) => {
    s.settings.name = 'Test world';
    return 'ok';
  });
  assert.equal(out, 'ok');
  const s = new Store(dir).read((x) => x);
  assert.equal(s.settings.name, 'Test world');
  assert.equal(s.rev, 1);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'world.json')).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(path.join(dir, 'world.lock')), false, 'the lock is released');
});

test('a damaged world file falls back to its backup', () => {
  const dir = tempDir();
  const store = new Store(dir);
  store.transact((s) => (s.settings.name = 'First'));
  store.transact((s) => (s.settings.name = 'Second')); // the first write is now in world.json.bak
  fs.writeFileSync(path.join(dir, 'world.json'), '{ not json');
  const s = store.read((x) => x);
  assert.equal(s.settings.name, 'First');
});

test('a damaged world file with no backup is not overwritten', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'world.json'), '{ not json');
  const store = new Store(dir);
  assert.throws(() => store.read((x) => x), /damaged/);
  assert.throws(() => store.transact(() => {}), /damaged/);
  assert.equal(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'), '{ not json');
});
