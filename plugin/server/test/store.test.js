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

test('a damaged world file is set aside, never overwritten, when the world goes on from its backup', () => {
  const dir = tempDir();
  const store = new Store(dir);
  store.transact((s) => (s.settings.name = 'First'));
  store.transact((s) => (s.settings.name = 'Second')); // the first write is now in world.json.bak
  const damaged = '{"settings":{"name":"Third"}'; // a hand edit that lost its last brace
  fs.writeFileSync(path.join(dir, 'world.json'), damaged);
  store.transact((s) => (s.settings.owner = 'Sam'));

  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('world.json.damaged-'));
  assert.equal(kept.length, 1, 'the damaged file is kept');
  assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), damaged, 'byte for byte');
  const s = store.read((x) => x);
  assert.equal(s.settings.name, 'First', 'the world goes on from the backup');
  assert.equal(s.settings.owner, 'Sam', 'and the write lands');
  assert.ok(s.events.some((e) => e.house === 'townhall' && /damaged/.test(e.title) && e.body.includes(kept[0])), 'the world says what happened');

  store.transact((x) => (x.settings.owner = 'Sam again'));
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('world.json.damaged-')).length, 1, 'set aside once, not on every write');
});

test('valid JSON with odd items is repaired, not replaced by the backup', () => {
  const dir = tempDir();
  const store = new Store(dir);
  store.transact((s) => (s.settings.name = 'Old'));
  store.transact((s) => (s.settings.name = 'Mine'));
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
  raw.quests = [null, 7, { id: 3, title: 'Call the bank', status: 'open' }];
  raw.fuel = 'x';
  raw.houses.junk = null;
  fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify(raw));

  const s = store.read((x) => x);
  assert.equal(s.settings.name, 'Mine', 'not the backup');
  assert.deepEqual(s.quests.map((q) => q.id), [3]);
  assert.deepEqual(s.fuel, {});
  assert.equal(s.houses.junk, undefined);
  store.transact((x) => (x.settings.owner = 'Sam'));
  assert.equal(store.read((x) => x).settings.name, 'Mine');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('damaged')), []);
});

test('a file that is not a world object counts as damaged', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'world.json'), '[]');
  assert.throws(() => new Store(dir).transact(() => {}), /damaged/);
  assert.equal(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'), '[]');
});

test('a damaged world file with no backup is not overwritten', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'world.json'), '{ not json');
  const store = new Store(dir);
  assert.throws(() => store.read((x) => x), /damaged/);
  assert.throws(() => store.transact(() => {}), /damaged/);
  assert.equal(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'), '{ not json');
});

test('a world file the server may not read gets a clear message, and is not taken for a damaged one', (t) => {
  const dir = tempDir();
  const store = new Store(dir);
  store.transact((s) => {
    s.settings.name = 'Kept';
  });
  // As a file copied in by root looks to the server's own user (tests may run as root, who reads anything).
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', function (file, ...rest) {
    if (String(file) === store.file) throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: 'EACCES' });
    return real.call(this, file, ...rest);
  });
  assert.throws(() => store.load(), /cannot read .*world\.json.*owner\/permissions/s);
  assert.throws(() => store.transact(() => {}), /owner\/permissions/);
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('damaged')), [], 'nothing set aside');
  assert.equal(store.load().settings.name, 'Kept');
});
