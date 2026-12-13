import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listTools } from '../src/tools.js';
import { newWorld } from './helpers.js';

test('the tool list has schemas and keeps the hook tools hidden', () => {
  const tools = listTools();
  assert.ok(tools.length >= 30);
  for (const t of tools) {
    assert.match(t.name, /^[a-z_]+$/);
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.ok(t.description, t.name);
  }
  assert.equal(tools.filter((t) => t.name.startsWith('_')).length, 0);
});

test('houses: create, update, and a clear error for an unknown one', () => {
  const w = newWorld();
  const { created } = w.run('house_create', { name: 'Bakery Pilot', district: 'company' });
  assert.equal(created.id, 'bakery-pilot');
  w.run('house_update', { house: 'bakery-pilot', stage: 'Live', stats: [['Orders', '23']], next: ['Ship it'] });
  const h = w.state().houses['bakery-pilot'];
  assert.equal(h.stage, 'Live');
  assert.deepEqual(h.stats, [['Orders', '23']]);
  assert.ok(h.agents.length, 'a new house gets courtiers for its district');
  assert.throws(() => w.run('house_get', { house: 'nope' }), /Unknown house "nope".*bakery-pilot/);
});

test('jobs and proposals do not repeat work already on the board', () => {
  const w = newWorld();
  w.run('house_create', { name: 'Shop', district: 'market' });
  const a = w.run('job_create', { house: 'shop', agent: 'mirza', title: 'Write the product pages' });
  const b = w.run('job_create', { house: 'shop', agent: 'mirza', title: 'write the product pages' });
  assert.equal(b.created, false);
  assert.equal(b.id, a.id);
  const covered = w.run('proposal_create', { house: 'shop', from_agent: 'chapar', to_agent: 'mirza', title: 'Write the product pages' });
  assert.equal(covered.created, false);
  const p = w.run('proposal_create', { house: 'shop', from_agent: 'chapar', to_agent: 'naqqash', title: 'Photos for the planner', reason: 'No photos yet' });
  assert.equal(p.created, true);
  const again = w.run('proposal_create', { house: 'shop', from_agent: 'hakim', to_agent: 'naqqash', title: 'Photos for the planner!' });
  assert.equal(again.created, false);
  const d = w.run('proposal_decide', { id: p.id, decision: 'accept' });
  assert.equal(d.status, 'accepted');
  const job = w.state().jobs.find((j) => j.id === d.job);
  assert.equal(job.title, 'Photos for the planner');
  assert.equal(job.agent, 'naqqash');
});

test('quests: add, finish, reopen, drop', () => {
  const w = newWorld();
  const { id } = w.run('quest_add', { title: 'Call the supplier', priority: 'P1' });
  w.run('quest_done', { id });
  assert.equal(w.run('quests_list', {}).quests.length, 0);
  assert.equal(w.run('quests_list', { status: 'done' }).quests.length, 1);
  w.run('quest_update', { id, status: 'open', priority: 'p2', title: 'Call the flour supplier' });
  const open = w.run('quests_list', {}).quests;
  assert.deepEqual([open[0].title, open[0].priority, open[0].done_at], ['Call the flour supplier', 'P2', undefined]);
  w.run('quest_update', { id, status: 'dropped' });
  assert.equal(w.run('quests_list', {}).quests.length, 0);
  assert.equal(w.run('quests_list', { status: 'dropped' }).quests.length, 1);
  assert.equal(w.run('world_overview', {}).open_quests, 0);
  assert.throws(() => w.run('quest_update', { id, priority: 'P9' }), /P1, P2, P3 or P4/);
});

test('recent events come newest first, even when imported out of order', () => {
  const w = newWorld();
  w.run('events_log', { kind: 'note', title: 'Today' });
  w.run('_import_batch', { origin: 'test', sessions: [{ id: 's-old', title: 'An old chat', at: '2025-01-01T10:00:00Z', last: '2025-01-01T11:00:00Z' }] });
  const titles = w.run('events_recent', {}).events.map((e) => e.title);
  assert.ok(titles.indexOf('Today') < titles.indexOf('An old chat'), titles.join(' / '));
  assert.ok(w.state().houses.townhall.last > '2025-06-01', 'an import does not move a house back in time');
});

test('a Claude Code session finds its house, or builds one for a new repository', () => {
  const w = newWorld();
  const home = '/home/sam';
  const none = w.run('_session_start', { session_id: 's0', cwd: home, git_root: '', home });
  assert.equal(none.house, null);
  const first = w.run('_session_start', { session_id: 's1', cwd: '/home/sam/code/atlas/src', git_root: '/home/sam/code/atlas', repo: 'Sam/Atlas', home });
  assert.equal(first.created, true);
  assert.equal(first.house, 'atlas');
  assert.match(first.context, /Atlas/);
  const again = w.run('_session_start', { session_id: 's2', cwd: '/elsewhere/atlas-copy', git_root: '/elsewhere/atlas-copy', repo: 'sam/atlas', home });
  assert.equal(again.house, 'atlas', 'found by its repository');
  assert.equal(again.created, false);
});

test('each session keeps one chat line, and secrets stay out', () => {
  const w = newWorld();
  w.run('_session_start', { session_id: 'c1', cwd: '/p/atlas', git_root: '/p/atlas', repo: 'sam/atlas' });
  w.run('_session_turn', { session_id: 'c1', prompt: 'Fix the login bug', last: 'Fixed.' });
  w.run('_session_turn', { session_id: 'c1', prompt: 'Fix the login bug', commits: [{ sha: 'abc1234', subject: 'Fix login' }] });
  const chats = w.state().events.filter((e) => e.kind === 'chat');
  assert.equal(chats.length, 1);
  assert.equal(chats[0].title, 'Fix the login bug');
  assert.equal(chats[0].turns, 2);
  assert.match(chats[0].body, /2 turns · 1 commit: Fix login/);
  w.run('_session_turn', { session_id: 'c2', prompt: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 for the test' });
  assert.ok(!JSON.stringify(w.state().events).includes('sk-ant-api03'));
  w.run('world_settings', { log_chats: false });
  assert.equal(w.run('_session_turn', { session_id: 'c3', prompt: 'Hello' }).logged, false);
});

test('imports are safe to run again, and a dry run changes nothing', () => {
  const w = newWorld();
  const batch = {
    origin: 'claude.ai',
    projects: [{ key: 'p1', name: 'Bakery', claude_project: 'Bakery', create: true }],
    sessions: [
      { id: 'a', project: 'p1', title: 'Menu ideas', at: '2026-03-01T09:00:00Z' },
      { id: 'b', project: 'p1', title: 'Pricing', at: '2026-03-02T09:00:00Z' },
    ],
  };
  const dry = w.run('_import_batch', { ...batch, dry_run: true });
  assert.deepEqual([dry.dry_run, dry.chats_added, dry.houses_created], [true, 2, ['bakery']]);
  assert.equal(w.state().houses.bakery, undefined);
  const real = w.run('_import_batch', batch);
  assert.equal(real.chats_added, 2);
  const rerun = w.run('_import_batch', batch);
  assert.deepEqual([rerun.chats_added, rerun.already_there, rerun.houses.p1], [0, 2, 'bakery']);
});
