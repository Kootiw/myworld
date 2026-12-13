import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stdioBackend } from '../src/stdio.js';
import { storeBackend, handleRpc } from '../src/mcp.js';
import { newWorld, tempDir, cliAsync, fakeWorld, transcript, SERVER_DIR } from './helpers.js';

/** Talks to the plugin's MCP server (`myworld mcp`) the way Claude Code does; returns the answers by id. */
async function mcpSession(calls, opts) {
  const messages = [
    { jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 'list', method: 'tools/list', params: {} },
    ...calls.map(([name, args], i) => ({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name, arguments: args } })),
  ];
  const r = await cliAsync(['mcp'], { ...opts, input: messages.map((m) => JSON.stringify(m)).join('\n') + '\n' });
  assert.equal(r.code, 0, r.err);
  return Object.fromEntries(
    r.out
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .map((m) => [m.id, m]),
  );
}

/** A Claude Code folder with two past sessions in one project. */
function pastSessions() {
  const config = tempDir();
  const project = tempDir();
  transcript(path.join(config, 'projects', '-atlas', 's1.jsonl'), { sessionId: 's1', cwd: project, prompts: ['Add a login page'] });
  transcript(path.join(config, 'projects', '-atlas', 's2.jsonl'), { sessionId: 's2', cwd: project, prompts: ['Fix the build'] });
  return config;
}

test('/myworld:world import goes to the hosted world set in the plugin options, not to a file on this computer', async () => {
  const home = tempDir();
  const received = [];
  const world = await fakeWorld({
    _import_batch: (a) => {
      received.push(a);
      return { dry_run: false, houses_created: [], chats_added: a.sessions.length, already_there: 0, houses: {} };
    },
  });
  try {
    // the plugin options reach only the MCP server (Claude's Bash tool does not get them)
    const env = { CLAUDE_PLUGIN_OPTION_WORLD_URL: world.base, CLAUDE_PLUGIN_OPTION_WORLD_TOKEN: 'tok', CLAUDE_CONFIG_DIR: pastSessions() };
    const answers = await mcpSession([['world_import', { from: 'claude-code' }]], { home, env });
    assert.ok(answers.list.result.tools.some((t) => t.name === 'world_import'), 'the tool is offered even when the hosted world does not list it');
    const out = JSON.parse(answers[0].result.content[0].text);
    assert.equal(answers[0].result.isError, undefined, answers[0].result.content[0].text);
    assert.equal(out.chats_added, 2);
    assert.match(out.world, new RegExp(new URL(world.base).host.replace(/\./g, '\\.')));
    assert.deepEqual(received.flatMap((a) => a.sessions.map((s) => s.title)).sort(), ['Add a login page', 'Fix the build']);
    assert.ok(world.requests.every((q) => q.auth === 'Bearer tok'));
    assert.ok(!fs.existsSync(path.join(home, 'world.json')), 'nothing was imported into a world on this computer');
  } finally {
    await world.close();
  }
});

test('with no hosted world, world_import fills the world on this computer, and it is safe to run again', async () => {
  const home = tempDir();
  const env = { CLAUDE_CONFIG_DIR: pastSessions() };
  let answers = await mcpSession([['world_import', { from: 'claude-code' }]], { home, env });
  let out = JSON.parse(answers[0].result.content[0].text);
  assert.equal(out.chats_added, 2);
  assert.match(out.world, /this computer/);
  answers = await mcpSession([['world_import', { from: 'claude-code' }]], { home, env });
  out = JSON.parse(answers[0].result.content[0].text);
  assert.deepEqual([out.chats_added, out.already_there], [0, 2]);
  // a computer with no Claude Code sessions yet gets a plain answer, not a failure
  answers = await mcpSession([['world_import', { from: 'claude-code' }]], { home, env: { CLAUDE_CONFIG_DIR: tempDir() } });
  assert.equal(answers[0].result.isError, true);
  assert.match(answers[0].result.content[0].text, /^There are no Claude Code sessions on this computer yet/);
});

test('world_import reads a claude.ai export by its path, and says plainly when a path is not one', async () => {
  const w = newWorld();
  const { backend, close } = stdioBackend({ store: w.store, remote: null });
  const call = async (args) => (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'world_import', arguments: args } }, backend)).result;
  try {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'conversations.json'), JSON.stringify([{ uuid: 'c1', name: 'Pricing', created_at: '2026-03-01T09:00:00Z', chat_messages: [{ sender: 'human', text: 'How should I price it?' }] }]));
    const ok = await call({ from: 'claude-ai', path: dir });
    assert.equal(JSON.parse(ok.content[0].text).chats_added, 1, ok.content[0].text);
    assert.equal(w.state().events.filter((e) => e.kind === 'chat').length, 1);

    const notes = path.join(tempDir(), 'notes.txt');
    fs.writeFileSync(notes, 'PRIVATE-NOTE-TEXT');
    const bad = await call({ from: 'claude-ai', path: notes });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /not a claude\.ai export/);
    assert.doesNotMatch(bad.content[0].text, /PRIVATE-NOTE-TEXT/);
    const missing = await call({ from: 'claude-ai', path: path.join(dir, 'nope.zip') });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /no file or folder/);
    assert.equal((await call({ from: 'claude-ai' })).isError, true);
  } finally {
    await close();
  }
});

test('a hosted world (claude.ai) does not offer world_import: the files are on the user’s computer', async () => {
  const tools = await storeBackend(newWorld().store).listTools();
  assert.ok(!tools.some((t) => t.name === 'world_import'));
  assert.ok(tools.some((t) => t.name === 'world_open'));
});

test('the skill imports through the plugin’s tool, not the command line', () => {
  const skill = fs.readFileSync(path.join(SERVER_DIR, '..', 'skills', 'world', 'SKILL.md'), 'utf8');
  const row = skill.split('\n').find((l) => l.startsWith('| `/myworld:world import`'));
  assert.match(row, /world_import/);
  assert.doesNotMatch(row, /myworld\.js/);
});
