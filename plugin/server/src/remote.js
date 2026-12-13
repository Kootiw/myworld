/** Talking to a hosted world (`myworld serve` on another machine) over its MCP endpoint. */
import { asError } from './mcp.js';
import { listTools as localTools } from './tools.js';
import { VERSION } from './version.js';

let seq = 0;

function headers(target) {
  return {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
    'user-agent': `myworld/${VERSION}`,
    ...(target.token ? { authorization: `Bearer ${target.token}` } : {}),
  };
}

/** Send a raw JSON-RPC payload; returns the parsed answer, or null for 202 Accepted. */
export async function forward(target, payload, { timeoutMs = 30000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(target.url, { method: 'POST', headers: headers(target), body: JSON.stringify(payload), signal: ctl.signal });
    if (res.status === 202) return null;
    const text = await res.text();
    if (res.status === 401 || res.status === 403) throw new Error(`the hosted world at ${new URL(target.url).host} refused the token (HTTP ${res.status}). Check world_token, or run: myworld connect <url> --token <token>`);
    if (!res.ok) throw new Error(`the hosted world answered HTTP ${res.status}: ${text.slice(0, 200)}`);
    if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
      const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean).pop();
      return data ? JSON.parse(data) : null;
    }
    return text ? JSON.parse(text) : null;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`the hosted world at ${new URL(target.url).host} did not answer within ${Math.round(timeoutMs / 1000)} s`);
    if (e.cause && e.cause.code) throw new Error(`the hosted world at ${new URL(target.url).host} could not be reached (${e.cause.code})`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Call one tool on the hosted world and return its parsed answer (throws with the tool's message on errors). */
export async function callRemoteTool(target, name, args = {}, opts) {
  const res = await forward(target, { jsonrpc: '2.0', id: `mw-${process.pid}-${++seq}`, method: 'tools/call', params: { name, arguments: args } }, opts);
  if (!res) throw new Error('the hosted world sent no answer');
  if (res.error) throw new Error(res.error.message || 'the hosted world returned an error');
  const r = res.result || {};
  const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (r.isError) throw new Error(text || 'the tool failed');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** A backend for the stdio server that forwards every tool to the hosted world. */
export function remoteBackend(target, { local = {} } = {}) {
  let tools = null;
  return {
    /** The hosted world's tools; this version's own list when it cannot be reached (calls then explain why). */
    async listTools() {
      if (tools) return tools;
      const mine = localTools({ answered: Object.keys(local) });
      try {
        const res = await forward(target, { jsonrpc: '2.0', id: 'tools', method: 'tools/list', params: {} }, { timeoutMs: 8000 });
        if (res && res.result && Array.isArray(res.result.tools)) {
          // The tools answered here (world_import) are offered even when the hosted world does not list them.
          tools = [...res.result.tools, ...mine.filter((t) => local[t.name] && !res.result.tools.some((x) => x && x.name === t.name))];
        }
      } catch (e) {
        process.stderr.write(`[myworld] ${e.message}\n`);
      }
      return tools || mine;
    },
    async callTool(name, args) {
      try {
        if (local[name]) return { content: [{ type: 'text', text: JSON.stringify(await local[name](args || {})) }] };
        const res = await forward(target, { jsonrpc: '2.0', id: `c-${++seq}`, method: 'tools/call', params: { name, arguments: args } });
        if (!res) return asError('The hosted world sent no answer.');
        if (res.error) return res.error.code === -32602 && /Unknown tool/.test(res.error.message) ? undefined : asError(res.error.message);
        return res.result;
      } catch (e) {
        return asError(`MyWorld: ${e.message}`);
      }
    },
  };
}
