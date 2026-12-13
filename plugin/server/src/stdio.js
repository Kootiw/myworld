/**
 * The MCP server Claude Code starts for the plugin: JSON-RPC over stdin/stdout, one message per line.
 * It works on the local world file, or forwards everything to a hosted world when one is configured.
 * world_open is answered here, because the browser to open is on this computer.
 */
import readline from 'node:readline';
import crypto from 'node:crypto';
import { handleRpc, storeBackend } from './mcp.js';
import { remoteBackend, callRemoteTool } from './remote.js';
import { startServer } from './http.js';
import { openBrowser } from './open.js';

export async function runStdio({ store, remote }) {
  let viewer = null;
  const openLocal = async (args) => {
    viewer ??= await startServer({ store, host: '127.0.0.1', port: 0, token: crypto.randomBytes(24).toString('base64url'), mcp: false });
    const url = viewer.issueTicket();
    const opened = args.open === false ? false : openBrowser(url);
    return { url, opened, note: 'The world view runs on this computer while this Claude session is open. The link works once, within 10 minutes; ask again for a new one.' };
  };
  const openRemote = async (args) => {
    const out = await callRemoteTool(remote, 'world_open', { open: false });
    const opened = args.open === false ? false : openBrowser(out.url);
    return { ...out, opened };
  };

  const backend = remote ? remoteBackend(remote, { local: { world_open: openRemote } }) : storeBackend(store, { source: 'claude-code', local: { world_open: openLocal } });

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
  if (viewer) await viewer.close();
}
