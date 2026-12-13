import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeMcpUrl, remoteTarget } from '../src/config.js';
import { tempDir, cli, cliAsync, fakeWorld } from './helpers.js';

/** Runs fn with only these MyWorld settings in the environment, then puts the environment back. */
function withEnv(vars, fn) {
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^(MYWORLD_|CLAUDE_PLUGIN_OPTION_)/.test(k)) delete process.env[k];
  Object.assign(process.env, vars);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

const configIn = (home) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
  } catch {
    return {};
  }
};

/** This computer's address on its network (not loopback), to stand in for a server on the LAN. */
const lanAddress = Object.values(os.networkInterfaces())
  .flat()
  .find((a) => a && a.family === 'IPv4' && !a.internal)?.address;

test('a hosted world address gets https:// when it has none; plain http only reaches this computer', () => {
  assert.equal(normalizeMcpUrl('world.example.com'), 'https://world.example.com/mcp');
  assert.equal(normalizeMcpUrl(' https://world.example.com/ '), 'https://world.example.com/mcp');
  assert.equal(normalizeMcpUrl('https://world.example.com/mcp/abc'), 'https://world.example.com/mcp/abc');
  assert.equal(normalizeMcpUrl('world.example.com:8443/mcp'), 'https://world.example.com:8443/mcp');
  for (const local of ['http://127.0.0.1:4319', 'localhost:4319', '127.0.0.1:4319', 'http://[::1]:4319']) {
    assert.match(normalizeMcpUrl(local, { allowHttp: false }), /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):4319\/mcp$/, local);
  }
  assert.throws(() => normalizeMcpUrl('http://world.example.com', { allowHttp: false }), /plain http/);
  assert.throws(() => normalizeMcpUrl('http://192.168.1.20:4319', { allowHttp: false }), /plain http/);
  assert.equal(normalizeMcpUrl('http://192.168.1.20:4319', { allowHttp: true }), 'http://192.168.1.20:4319/mcp');
  for (const bad of ['ftp://world.example.com', 'file:///etc/passwd', 'https://', 'not a url at all']) assert.throws(() => normalizeMcpUrl(bad), /web address/, bad);
});

test('an address in the plugin settings that cannot be used is reported, not thrown', () => {
  const home = tempDir();
  withEnv({ MYWORLD_HOME: home, CLAUDE_PLUGIN_OPTION_WORLD_URL: 'world.example.com', CLAUDE_PLUGIN_OPTION_WORLD_TOKEN: 'tok' }, () => {
    const t = remoteTarget();
    assert.equal(t.url, 'https://world.example.com/mcp');
    assert.equal(t.token, 'tok');
    assert.ok(!t.error && !t.insecure);
  });
  withEnv({ MYWORLD_HOME: home, CLAUDE_PLUGIN_OPTION_WORLD_URL: 'http://world.example.com', CLAUDE_PLUGIN_OPTION_WORLD_TOKEN: 'tok' }, () => {
    const t = remoteTarget();
    assert.equal(t.url, null);
    assert.match(t.error, /plain http/);
  });
  withEnv({ MYWORLD_HOME: home, MYWORLD_URL: 'http://192.168.1.20:4319', MYWORLD_ALLOW_HTTP: '1' }, () => {
    const t = remoteTarget();
    assert.equal(t.url, 'http://192.168.1.20:4319/mcp');
    assert.equal(t.insecure, true);
  });
  // `myworld connect --insecure` approves that one address, for the plugin settings too
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ remote: { url: 'http://192.168.1.20:4319/mcp', token: 'tok', insecure: true } }));
  withEnv({ MYWORLD_HOME: home, CLAUDE_PLUGIN_OPTION_WORLD_URL: 'http://192.168.1.20:4319', CLAUDE_PLUGIN_OPTION_WORLD_TOKEN: 'tok' }, () => {
    assert.equal(remoteTarget().url, 'http://192.168.1.20:4319/mcp');
  });
  withEnv({ MYWORLD_HOME: home, CLAUDE_PLUGIN_OPTION_WORLD_URL: 'http://192.168.1.21:4319', CLAUDE_PLUGIN_OPTION_WORLD_TOKEN: 'tok' }, () => {
    assert.match(remoteTarget().error, /plain http/);
  });
});

test('the plugin MCP server stays up with an unusable address, and every tool says what is wrong', () => {
  const home = tempDir();
  const input =
    [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'world_overview', arguments: {} } },
    ]
      .map((m) => JSON.stringify(m))
      .join('\n') + '\n';
  const r = cli(['mcp'], { home, input, env: { MYWORLD_URL: 'http://world.example.com', MYWORLD_TOKEN: 'tok' } });
  assert.equal(r.code, 0, r.err);
  const byId = Object.fromEntries(
    r.out
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .map((m) => [m.id, m]),
  );
  assert.equal(byId[1].result.serverInfo.name, 'myworld');
  assert.ok(byId[2].result.tools.length > 0);
  assert.equal(byId[3].result.isError, true);
  assert.match(byId[3].result.content[0].text, /plain http/);
  assert.ok(!fs.existsSync(path.join(home, 'world.json')), 'nothing went to a local world instead');
});

test('myworld connect: plain http to another computer is refused; this computer is fine, scheme or not', async () => {
  const home = tempDir();
  let r = await cliAsync(['connect', 'http://world.example.com', '--token', 'tok'], { home });
  assert.equal(r.code, 1);
  assert.match(r.err, /plain http/);
  assert.equal(configIn(home).remote, undefined);
  const local = await fakeWorld();
  try {
    r = await cliAsync(['connect', local.base.replace('http://', ''), '--token', 'tok'], { home });
    assert.equal(r.code, 0, r.err);
    assert.equal(configIn(home).remote.url, `${local.base}/mcp`);
    assert.equal(local.requests[0].auth, 'Bearer tok');
  } finally {
    await local.close();
  }
});

test('a world on the local network over plain http: nothing is sent without --insecure, and every run warns', { skip: !lanAddress && 'this computer has no network address besides loopback' }, async () => {
  const home = tempDir();
  const overview = { world: { name: 'Test world', painted_as: 'edo' }, houses: [], open_jobs: 0, pending_proposals: 0, open_quests: 0, open_leads: 0, last_7_days: { events: 0, chats: 0 }, linked_projects: 0 };
  const lan = await fakeWorld({ world_overview: () => overview }, { host: lanAddress });
  try {
    let r = await cliAsync(['connect', lan.base, '--token', 'tok'], { home });
    assert.equal(r.code, 1);
    assert.match(r.err, /plain http/);
    assert.equal(lan.requests.length, 0, 'the token was not sent');
    r = await cliAsync(['connect', '--insecure', lan.base, '--token', 'tok'], { home });
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /unencrypted/);
    assert.equal(lan.requests.length, 1);
    assert.equal(configIn(home).remote.insecure, true);
    r = await cliAsync(['status'], { home });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Test world/);
    assert.match(r.err, /unencrypted/, 'every run says so');
  } finally {
    await lan.close();
  }
});
