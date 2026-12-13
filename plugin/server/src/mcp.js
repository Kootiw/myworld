/**
 * MCP over JSON-RPC, stateless: one message (or a batch) in, the answers out. The same handler answers on
 * stdio (inside Claude Code) and over Streamable HTTP (claude.ai, other computers). Every tool answers at once,
 * so there are no sessions and no server-sent events.
 */
import { listTools, runTool } from './tools.js';
import { ToolError } from './util.js';
import { VERSION } from './version.js';

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'myworld', title: 'MyWorld', version: VERSION };

/** What every connected Claude reads about this server (kept under 4,096 characters). */
export const INSTRUCTIONS = [
  "MyWorld is the user's hub, drawn as a town: every venture or project is a house (stage, next steps, goal), a court of AI courtiers (hakim, vazir, chapar, rayzan, rahyab, mirza, memar, ...) works a shared job board, proposes work for the user to decide and keeps playbooks of know-how. Every Claude chat and project reports into it, so it is the one place where they all meet.",
  "Stay quiet: do not mention the world, its jobs or courtiers unless the user asks (they type /myworld:world, or name the world, a house, a job or a courtier). Never check the board at the start of a chat.",
  'Two things happen silently. (1) When a chat settles something that changes a house (the user decided or approved an offer, a price, a launch, a lead or deal, or dropped something), log it once with events_log (kind project) and change only the house fields that really changed with house_update; read house_get first, because next replaces the whole list. Drafts and open ideas are not settled. (2) When the user asks for work on a venture (sales, outreach, SEO, content, pricing), read house_get for it first and build on what is there; use or improve a finished job rather than redoing it.',
  "To ask the world for work use job_create; to suggest work the user did not ask for use proposal_create (it waits for the user's decision). Record decisions with proposal_decide only when the user has decided. Before doing a courtier's kind of work, read agent_playbook for that courtier and follow its standing orders first; when the user corrects that work or a result shows what works, save one lesson with agent_teach.",
  "Never ask the user for something a tool can fetch. Nothing is sent, posted, published or paid without the user's word in the chat, and no passwords, keys or account numbers go into the world. world_overview is the starting point; world_open gives the link to the 3D view.",
].join('\n\n');

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
export const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

export const asResult = (data) => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }] });
export const asError = (message) => ({ content: [{ type: 'text', text: message }], isError: true });

/**
 * A backend for a store on this machine (or on the server, for HTTP).
 * `local` answers the tools that must run in the calling process (world_open).
 */
export function storeBackend(store, { source = '', local = {} } = {}) {
  return {
    listTools: () => listTools({ answered: Object.keys(local) }),
    async callTool(name, args) {
      try {
        if (local[name]) return asResult(await local[name](args || {}));
        const out = runTool(store, name, args, { source });
        return out === undefined ? undefined : asResult(out);
      } catch (e) {
        if (e instanceof ToolError) return asError(e.message);
        process.stderr.write(`[myworld] ${name} failed: ${e && e.stack ? e.stack : e}\n`);
        return asError(`The world could not do that: ${e && e.message ? e.message : e}`);
      }
    },
  };
}

async function handleOne(msg, backend) {
  if (!isObject(msg) || msg.jsonrpc !== '2.0') return rpcError(null, -32600, 'Invalid Request');
  const hasId = typeof msg.id === 'string' || typeof msg.id === 'number';
  if (typeof msg.method !== 'string') return hasId && ('result' in msg || 'error' in msg) ? null : rpcError(hasId ? msg.id : null, -32600, 'Invalid Request');
  if (!hasId) return null; // a notification: notifications/initialized, notifications/cancelled, ...
  const id = msg.id;
  const params = isObject(msg.params) ? msg.params : {};
  switch (msg.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return ok(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, { tools: await backend.listTools() });
    case 'tools/call': {
      if (typeof params.name !== 'string') return rpcError(id, -32602, 'tools/call needs a tool name');
      if (params.arguments !== undefined && !isObject(params.arguments)) return rpcError(id, -32602, 'arguments must be an object');
      const res = await backend.callTool(params.name, params.arguments || {});
      return res ? ok(id, res) : rpcError(id, -32602, `Unknown tool: ${params.name}`);
    }
    case 'resources/list':
      return ok(id, { resources: [] });
    case 'resources/templates/list':
      return ok(id, { resourceTemplates: [] });
    case 'prompts/list':
      return ok(id, { prompts: [] });
    default:
      return rpcError(id, -32601, `Method not found: ${msg.method}`);
  }
}

/** The whole payload. Returns null when there is nothing to answer (only notifications). */
export async function handleRpc(payload, backend) {
  if (Array.isArray(payload)) {
    if (!payload.length) return rpcError(null, -32600, 'Invalid Request');
    if (payload.length > 50) return rpcError(null, -32600, 'Too many messages in one batch');
    const out = [];
    for (const m of payload) {
      const r = await handleOne(m, backend);
      if (r) out.push(r);
    }
    return out.length ? out : null;
  }
  return handleOne(payload, backend);
}
