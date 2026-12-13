/**
 * The MCP server Claude Code starts for the plugin: JSON-RPC over stdin/stdout, one message per line.
 * It works on the local world file, or forwards everything to a hosted world when one is configured.
 * world_open is answered here, because the browser to open is on this computer.
 */
import readline from 'node:readline';
import crypto from 'node:crypto';
import { handleRpc, storeBackend, asError } from './mcp.js';
import { remoteBackend, callRemoteTool } from './remote.js';
import { startServer } from './http.js';
import { openBrowser, worldViewLink } from './open.js';
import { listTools, runTool } from './tools.js';
import { plainHttpWarning } from './config.js';
import { collect, sendBatch } from './importers.js';

/** What the stdio server answers with: the local world or the hosted one, plus world_open. `open` opens a link (tests pass their own). */
export function stdioBackend({ store, remote, open = openBrowser }) {
  if (remote && remote.error) {
    // The hosted world address cannot be used: stay up and say why on every call (stopping would only show "failed" in Claude Code).
    process.stderr.write(`[myworld] ${remote.error}\n`);
    return { backend: { listTools: () => listTools(), callTool: async () => asError(`MyWorld: ${remote.error}`) }, close: async () => {} };
  }
  if (remote && remote.insecure) process.stderr.write(`[myworld] warning: ${plainHttpWarning(remote.url)}\n`);
  let viewer = null;
  const openLocal = async (args) => {
    viewer ??= await startServer({ store, host: '127.0.0.1', port: 0, token: crypto.randomBytes(24).toString('base64url'), mcp: false });
    const url = viewer.issueTicket();
    const opened = args.open === false ? false : open(url);
    return { url, opened, note: 'The world view runs on this computer while this Claude session is open. The link works once, within 10 minutes; ask again for a new one.' };
  };
  // The hosted world only chooses the ticket: its link is opened when it is a web address on that world's own address.
  const openRemote = async (args) => {
    const out = await callRemoteTool(remote, 'world_open', { open: false });
    const { link, error } = worldViewLink(out && out.url, remote.url);
    if (error) throw new Error(error);
    const opened = args.open === false ? false : open(link);
    return { ...out, url: link, opened };
  };
  // Past chats are read here and sent to the world this server uses: the plugin's settings (a hosted world) reach only this process.
  const importChats = async (args) => {
    const batch = collect(args.from, { file: args.path, since: args.since });
    const send = remote ? (part) => callRemoteTool(remote, '_import_batch', part) : async (part) => runTool(store, '_import_batch', part, { source: 'claude-code' });
    const dryRun = args.dry_run === true;
    const total = await sendBatch(send, batch, { dryRun });
    return {
      ...(dryRun ? { dry_run: true } : {}),
      ...total,
      scanned: batch.scanned,
      projects_found: batch.projects.length,
      world: remote ? `the hosted world at ${new URL(remote.url).host}` : 'the world on this computer',
    };
  };
  const backend = remote
    ? remoteBackend(remote, { local: { world_open: openRemote, world_import: importChats } })
    : storeBackend(store, { source: 'claude-code', local: { world_open: openLocal, world_import: importChats } });
  return { backend, close: async () => viewer && viewer.close() };
}

export async function runStdio({ store, remote }) {
  const { backend, close } = stdioBackend({ store, remote });
  const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
  const pending = new Set();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const text = line.trim();
    if (!text) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    const p = handleRpc(msg, backend)
      .then((res) => res && out(res))
      .catch((e) => process.stderr.write(`[myworld] ${e && e.stack ? e.stack : e}\n`))
      .finally(() => pending.delete(p));
    pending.add(p);
  });
  await new Promise((resolve) => rl.on('close', resolve));
  await Promise.allSettled([...pending]);
  await close();
}
