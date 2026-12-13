import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { viewData } from '../src/view.js';
import { SERVER_DIR, newWorld } from './helpers.js';

const WEB = path.join(SERVER_DIR, '..', 'web');

/** live.js in a pretend browser, with the given world data. */
function loadLive(data) {
  const win = { MW_LIVE_DATA: data };
  const ctx = {
    window: win,
    location: { search: '', pathname: '/', hash: '' },
    history: { replaceState() {} },
    document: { hidden: true, addEventListener() {} },
    setInterval: () => 0,
    fetch: () => Promise.reject(new Error('offline')),
    URLSearchParams,
  };
  vm.runInNewContext(fs.readFileSync(path.join(WEB, 'live.js'), 'utf8'), ctx);
  return win.MW_LIVE;
}

// The demo's town plan, in short: civic heart, main buildings, rooms (sub) and ideas in the clouds (fog).
const PLAN = [
  { id: 'townhall', d: 'civic', imp: 1.2, agents: ['vazir'] },
  { id: 'treasury', d: 'civic', imp: 0.6, agents: [] },
  { id: 'guild', d: 'civic', imp: 0.65, agents: [] },
  { id: 'studio', d: 'company', imp: 1, agents: [] },
  { id: 'atlas', d: 'company', sub: true, parent: 'studio', imp: 0.45, agents: [] },
  { id: 'platform', d: 'company', imp: 1, agents: [] },
  { id: 'academy', d: 'company', imp: 0.8, agents: [] },
  { id: 'channel', d: 'media', imp: 0.7, agents: [] },
  { id: 'shop', d: 'market', imp: 0.55, agents: [] },
  { id: 'home', d: 'home', imp: 0.6, agents: [] },
  { id: 'solar', d: 'idea', fog: true, agents: [] },
].map((s) => ({ name: 'Sample ' + s.id, x: 0, z: 0, w: 5, dd: 5, kind: 'k', ...s }));

const house = (id, district, extra = {}) => ({ id, name: id, district, parent: '', agents: ['mirza'], focus: false, weight: 0, created: 0, ...extra });

test('houses go to their district, the busiest to the biggest building, rooms next to their house', () => {
  const live = loadLive({
    world: 'isfahan', name: 'T', houses: [
      house('townhall', 'civic'), house('quiet', 'company', { weight: 1 }), house('busy', 'company', { weight: 9 }),
      house('room', 'company', { parent: 'busy' }), house('video', 'media'), house('idea1', 'idea'), house('idea2', 'idea'),
      house('extra1', 'company'), house('extra2', 'company'), house('extra3', 'company'), house('extra4', 'company'),
    ],
    details: { busy: { desc: 'Busy one', stats: [] } }, jobs: [{ id: 1, agent: 'memar', house: 'busy', text: 'Ship it' }, { id: 2, agent: 'memar', house: 'extra4', text: 'Hidden' }],
    letters: [], proposals: [], quests: [{ id: 'q1', qid: 1, house: 'room', text: 'Call', player: 'me' }], metrics: [], pinned: [], note: 'n',
  });
  const plan = live.plan(PLAN);
  const at = Object.fromEntries(plan.filter((e) => e.house).map((e) => [e.house, e.id]));
  assert.equal(at.busy, 'studio', 'the busiest company takes the biggest company building');
  assert.equal(at.room, 'atlas', 'a room of a house sits next to it');
  assert.equal(at.video, 'channel');
  assert.equal(at.idea1, 'solar');
  assert.equal(at.idea2, undefined, 'only one cloud in this plan');
  assert.equal(plan.find((e) => e.id === 'townhall').name, 'Sample townhall', 'civic houses keep the world’s names');
  assert.ok(plan.every((e) => !e.sub || plan.some((p) => p.id === e.parent)), 'every room has its house in the plan');
  assert.ok(live.hidden().includes('idea2'));
  const jobs = live.jobs();
  assert.equal(jobs.find((j) => j.id === 1).house, 'studio');
  const hidden = jobs.find((j) => j.id === 2);
  if (!at.extra4) assert.deepEqual([hidden.house, hidden.text], ['townhall', 'extra4: Hidden']);
  assert.equal(live.quests()[0].house, 'atlas');
  const bs = { stale: {} };
  live.details(bs);
  assert.deepEqual(Object.keys(bs), ['studio']);
  const posts = live.posts({ vazir: ['townhall', -2.8], memar: ['platform', 2.6], pardeh: ['channel', 2.6], chapar: ['nowhere', 1] });
  assert.deepEqual([...posts.vazir], ['townhall', -2.8]);
  assert.ok(plan.some((e) => e.id === posts.chapar[0]), 'a courtier whose building is missing stands somewhere that exists');
});

test('without live data the script leaves the demo alone', () => {
  assert.equal(loadLive(undefined), undefined);
});

test('viewData gives the view what it needs, without dropped or long-done quests', () => {
  const w = newWorld();
  w.run('house_create', { name: 'Atlas', district: 'company' });
  const a = w.run('quest_add', { title: 'Open', house: 'atlas' });
  const b = w.run('quest_add', { title: 'Dropped' });
  w.run('quest_update', { id: b.id, status: 'dropped' });
  w.run('fuel_set', { key: 'api', label: 'API credit', value: 12, of: 50, unit: 'usd' });
  const d = w.store.read(viewData);
  assert.ok(d.houses.some((h) => h.id === 'atlas'));
  assert.deepEqual(d.quests.map((q) => q.qid), [a.id]);
  assert.ok(d.metrics.some((m) => m.id === 'fuel_api' && m.fmt === 'usd' && m.of === 50));
  assert.equal(d.world, 'isfahan');
});

test('the built view is up to date with the demo', () => {
  const r = spawnSync(process.execPath, [path.join(SERVER_DIR, '..', '..', 'scripts', 'build-view.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
