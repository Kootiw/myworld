import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { collectClaudeAi, collectClaudeCode } from '../src/importers.js';
import { cli, git, tempDir, writeZip, transcript } from './helpers.js';

test('past Claude Code sessions are read from the transcripts, grouped by project', () => {
  const base = tempDir();
  const repo = path.join(base, 'atlas');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, 'init', '-q');
  const projects = path.join(base, 'claude', 'projects');
  transcript(path.join(projects, '-atlas', 's1.jsonl'), { sessionId: 's1', cwd: repo, prompts: ['<system-reminder>x</system-reminder>Add a login page', 'Now the tests'] });
  transcript(path.join(projects, '-atlas', 's2.jsonl'), { sessionId: 's2', cwd: path.join(repo, 'src'), prompts: ['Fix the build'] });
  const got = collectClaudeCode({ dir: projects });
  assert.equal(got.sessions.length, 2);
  const s1 = got.sessions.find((s) => s.id === 's1');
  assert.equal(s1.title, 'Add a login page');
  assert.equal(s1.prompts, 2);
  assert.equal(got.projects.length, 1, 'both sessions belong to one repository');
  assert.equal(got.projects[0].create, false, 'a repository in a temp folder is scratch work: it gets no house of its own');
});

test('a claude.ai export (zip) brings its projects and chats, not the starter project', () => {
  const dir = tempDir();
  const zip = path.join(dir, 'export.zip');
  writeZip(zip, {
    'data-2026/projects.json': JSON.stringify([
      { uuid: 'p1', name: 'Bakery', description: 'The bakery' },
      { uuid: 'p0', name: 'How to use Claude', is_starter_project: true },
    ]),
    'data-2026/conversations.json': JSON.stringify([
      { uuid: 'c1', name: 'Menu ideas', project_uuid: 'p1', created_at: '2026-03-01T09:00:00Z', updated_at: '2026-03-01T10:00:00Z', chat_messages: [{ sender: 'human', text: 'Ideas for a winter menu?' }, { sender: 'assistant', text: '...' }] },
      { uuid: 'c2', name: '', created_at: '2026-03-02T09:00:00Z', chat_messages: [{ sender: 'human', text: 'Plan my week' }] },
      { uuid: 'c3', name: '', created_at: '2026-03-03T09:00:00Z', chat_messages: [] },
    ]),
  });
  const got = collectClaudeAi(zip);
  assert.deepEqual(got.projects.map((p) => p.name), ['Bakery']);
  assert.deepEqual(got.sessions.map((s) => [s.title, s.project]), [['Menu ideas', 'claude.ai:p1'], ['Plan my week', '']]);
});

test('myworld import claude-ai adds chats once', () => {
  const home = tempDir();
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'conversations.json'), JSON.stringify([{ uuid: 'c1', name: 'Pricing', created_at: '2026-03-01T09:00:00Z', chat_messages: [{ sender: 'human', text: 'How should I price it?' }] }]));
  fs.writeFileSync(path.join(dir, 'projects.json'), '[]');
  const first = cli(['import', 'claude-ai', dir], { home });
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /1 chat/);
  const again = cli(['import', 'claude-ai', dir], { home });
  assert.match(again.out, /0 chats|already/);
  const s = new Store(home).read((x) => x);
  assert.equal(s.events.filter((e) => e.kind === 'chat').length, 1);
});

test('the hooks: a session in a new repository builds its house, and its chat is logged', () => {
  const home = tempDir();
  const repo = path.join(tempDir(), 'bakery-site');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'start');
  const sid = 'hook-test-' + process.pid + '-' + Date.now();
  const start = cli(['hook', 'session-start'], { home, cwd: repo, input: JSON.stringify({ session_id: sid, cwd: repo, hook_event_name: 'SessionStart', source: 'startup' }) });
  assert.equal(start.code, 0, start.err);
  const ctx = JSON.parse(start.out).hookSpecificOutput;
  assert.equal(ctx.hookEventName, 'SessionStart');
  assert.match(ctx.additionalContext, /Bakery Site/);

  git(repo, 'commit', '-q', '--allow-empty', '-m', 'Add the menu page');
  const tr = path.join(tempDir(), 't.jsonl');
  transcript(tr, { sessionId: sid, cwd: repo, prompts: ['Build the menu page'] });
  const stop = cli(['hook', 'stop'], { home, cwd: repo, input: JSON.stringify({ session_id: sid, cwd: repo, transcript_path: tr, last_assistant_message: 'The menu page is live.' }) });
  assert.equal(stop.code, 0, stop.err);
  const s = new Store(home).read((x) => x);
  const chat = s.events.find((e) => e.kind === 'chat' && e.session === sid);
  assert.equal(chat.house, 'bakery-site');
  assert.equal(chat.title, 'Build the menu page');
  assert.match(chat.body, /1 commit: Add the menu page/);
  assert.equal(chat.reply, 'The menu page is live.');

  const quiet = cli(['hook', 'session-start'], { home, cwd: tempDir(), input: JSON.stringify({ session_id: sid + 'x', cwd: tempDir() }) });
  assert.equal(quiet.code, 0);
  assert.equal(quiet.out.trim(), '', 'a folder outside any repository gets no house and no note');
});

function hookRepo(name) {
  const repo = path.join(tempDir(), name);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'start');
  return repo;
}

test('hook session state is kept in the user’s world folder, never in the shared temp folder', () => {
  const home = tempDir();
  const tmp = tempDir();
  const repo = hookRepo('state-repo');
  const sid = 'state-' + process.pid + '-' + Date.now();
  const env = { TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  const start = cli(['hook', 'session-start'], { home, cwd: repo, env, input: JSON.stringify({ session_id: sid, cwd: repo }) });
  assert.equal(start.code, 0, start.err);
  const file = path.join(home, 'sessions', sid + '.json');
  assert.ok(fs.existsSync(file), 'the state is in the world folder');
  assert.equal(fs.existsSync(path.join(tmp, 'myworld-sessions')), false, 'nothing in the shared temp folder');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(home, 'sessions')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});

test('the hooks never write through a link planted where their state goes', { skip: process.platform === 'win32' }, () => {
  const repo = hookRepo('link-repo');
  const sentinel = path.join(tempDir(), 'precious.txt');
  fs.writeFileSync(sentinel, 'keep me');
  const sid = 'link-' + process.pid + '-' + Date.now();
  const tr = path.join(tempDir(), 't.jsonl');
  transcript(tr, { sessionId: sid, cwd: repo, prompts: ['A private plan'] });
  const run = (home, env = {}, id = sid) => {
    cli(['hook', 'session-start'], { home, cwd: repo, env, input: JSON.stringify({ session_id: id, cwd: repo }) });
    cli(['hook', 'stop'], { home, cwd: repo, env, input: JSON.stringify({ session_id: id, cwd: repo, transcript_path: tr }) });
  };

  // the reported attack: another user plants <tmp>/myworld-sessions/<session>.json as a link to the victim's file
  const tmp = tempDir();
  fs.mkdirSync(path.join(tmp, 'myworld-sessions'));
  fs.symlinkSync(sentinel, path.join(tmp, 'myworld-sessions', sid + '.json'));
  run(tempDir(), { TMPDIR: tmp, TEMP: tmp, TMP: tmp });
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep me', 'the shared temp folder is not used');

  // a link inside the user's own state folder is replaced, not followed
  const home = tempDir();
  fs.mkdirSync(path.join(home, 'sessions'), { mode: 0o700 });
  fs.symlinkSync(sentinel, path.join(home, 'sessions', sid + '.json'));
  run(home);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep me', 'a planted link is not followed');

  // a state folder that is itself a link to somewhere else is not used at all
  const home2 = tempDir();
  const elsewhere = tempDir();
  fs.symlinkSync(elsewhere, path.join(home2, 'sessions'));
  run(home2, {}, sid + '-b');
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});
