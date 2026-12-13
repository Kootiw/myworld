import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.js';
import { runTool } from '../src/tools.js';

export const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = path.join(SERVER_DIR, 'bin', 'myworld.js');

export function tempDir(prefix = 'myworld-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A new, empty world in a temp folder, with a shortcut to run tools on it. */
export function newWorld() {
  const dir = tempDir();
  const store = new Store(dir);
  const run = (name, args = {}, ctx = { source: 'test' }) => runTool(store, name, args, ctx);
  return { dir, store, run, state: () => store.read((s) => s) };
}

/** The environment the CLI runs with in tests: none of the user's own MyWorld settings, the world in `home`, no browser. */
function cliEnv(home, env) {
  const clean = { ...process.env };
  for (const k of Object.keys(clean)) if (/^(MYWORLD_|CLAUDE_PLUGIN_OPTION_)/.test(k)) delete clean[k];
  return { ...clean, MYWORLD_HOME: home, MYWORLD_NO_BROWSER: '1', ...env };
}

/** Runs the CLI with a clean environment pointed at `home`. */
export function cli(args, { home, input = '', cwd = SERVER_DIR, env = {} } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: 'utf8', timeout: 30000, env: cliEnv(home, env) });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** Like cli(), but the test keeps running meanwhile, so a server in the test itself can answer the CLI. */
export function cliAsync(args, { home, input = '', cwd = SERVER_DIR, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env: cliEnv(home, env) });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    const timer = setTimeout(() => child.kill(), 30000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
    child.stdin.end(input);
  });
}

/**
 * A stand-in for a hosted world (on 127.0.0.1 unless `host` says otherwise). It answers initialize and tools/list, and tools/call with
 * `tools[name](args)`; every request it gets is kept in `requests` (path, authorization header, message).
 */
export async function fakeWorld(tools = {}, { host = '127.0.0.1' } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      let msg = {};
      try {
        msg = JSON.parse(body);
      } catch {}
      requests.push({ path: req.url, auth: req.headers.authorization || '', msg });
      if (msg.id === undefined) {
        res.writeHead(202);
        return res.end();
      }
      const answer = (part) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...part }));
      };
      const name = msg.params && msg.params.name;
      if (msg.method === 'initialize') return answer({ result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'myworld', title: 'Test world', version: '0' } } });
      if (msg.method === 'tools/list') return answer({ result: { tools: Object.keys(tools).map((n) => ({ name: n, inputSchema: { type: 'object' } })) } });
      if (msg.method === 'tools/call' && tools[name]) return answer({ result: { content: [{ type: 'text', text: JSON.stringify(await tools[name](msg.params.arguments || {})) }] } });
      answer({ error: { code: -32602, message: `Unknown tool: ${name}` } });
    });
  });
  await new Promise((resolve) => server.listen(0, host, resolve));
  const base = `http://${host}:${server.address().port}`;
  return { base, url: `${base}/mcp`, requests, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

const line = (o) => JSON.stringify(o) + '\n';

/** A Claude Code transcript (one .jsonl file) for a session in `cwd` with these prompts. */
export function transcript(file, { sessionId, cwd, prompts }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let t = Date.parse('2026-05-01T09:00:00Z');
  let out = line({ type: 'summary', summary: 'x' });
  out += line({ type: 'user', isMeta: true, sessionId, cwd, timestamp: new Date(t).toISOString(), message: { role: 'user', content: '<local-command-caveat>Caveat: meta</local-command-caveat>' } });
  for (const p of prompts) {
    t += 60000;
    out += line({ type: 'user', sessionId, cwd, gitBranch: 'main', timestamp: new Date(t).toISOString(), message: { role: 'user', content: p } });
    out += line({ type: 'assistant', sessionId, cwd, timestamp: new Date(t + 1000).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } });
    out += line({ type: 'user', sessionId, cwd, timestamp: new Date(t + 2000).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', content: 'output' }] } });
  }
  fs.writeFileSync(file, out);
}

export function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A small zip writer (deflate), enough to make a claude.ai export for the importer. */
export function writeZip(file, entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(0, 12);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...parts, cd, end]));
}
