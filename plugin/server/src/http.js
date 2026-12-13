/**
 * The world over HTTP: the MCP endpoint for claude.ai, phones and other computers, and the 3D world view.
 *
 *   POST /mcp            MCP (Streamable HTTP, JSON answers). Authorization: Bearer <token>
 *   POST /mcp/<token>    the same, for clients that cannot send a header (a claude.ai custom connector)
 *   GET  /               the world view (opened with a one-time ticket from world_open, or ?key=<token>)
 *   GET  /api/world      the view's data;  POST /api/world/proposals/:id, /api/world/quests[/:id]: the view's buttons
 *   GET  /healthz
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { handleRpc, rpcError, storeBackend } from './mcp.js';
import { runTool } from './tools.js';
import { viewData } from './view.js';
import { safeEqual } from './config.js';
import { worldIds } from './worlds.js';
import { VERSION } from './version.js';
import { ToolError } from './util.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const WEB_DIR = path.resolve(here, '..', '..', 'web');
const MAX_BODY = 1_000_000;
const TICKET_MS = 10 * 60 * 1000;
const COOKIE = 'mw_view';

const STATIC = {
  '/live.js': ['live.js', 'text/javascript; charset=utf-8'],
  '/world.js': ['world.js', 'text/javascript; charset=utf-8'],
  '/themes.js': ['themes.js', 'text/javascript; charset=utf-8'],
  '/vendor/three.min.js': ['vendor/three.min.js', 'text/javascript; charset=utf-8'],
  '/vendor/OrbitControls.js': ['vendor/OrbitControls.js', 'text/javascript; charset=utf-8'],
};

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

function send(res, status, body, headers = {}) {
  const buf = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...BASE_HEADERS,
    'content-type': typeof body === 'string' || Buffer.isBuffer(body) ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(buf);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** JSON that is safe inside an inline <script>. */
const scriptJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => (c === '\u2028' ? '\\u2028' : '\\u2029'));

function lockedPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MyWorld</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#0c1838;color:#f6efe0}main{max-width:30rem;padding:2rem}code{background:#ffffff1a;padding:.1em .35em;border-radius:4px}</style></head>
<body><main><h1>MyWorld</h1><p>This world is private. Open it from Claude (ask it to open your world, or type <code>/myworld:world open</code>), or run <code>myworld open</code> on the computer that holds it.</p></main></body></html>`;
}

/**
 * Start the server. `token` guards everything that is not a static file.
 * mcp: false serves only the view (the local viewer the stdio server starts for world_open).
 */
export function startServer({ store, host = '127.0.0.1', port = 4319, token, mcp = true, publicUrl = '', log = () => {} }) {
  if (!token) throw new Error('startServer needs a token');
  const viewKey = crypto.createHmac('sha256', token).update('myworld-view-v1').digest('base64url');
  const tickets = new Map();
  let base = publicUrl.replace(/\/+$/, '');

  const issueTicket = () => {
    const now = Date.now();
    for (const [t, exp] of tickets) if (exp < now) tickets.delete(t);
    const t = crypto.randomBytes(18).toString('base64url');
    tickets.set(t, now + TICKET_MS);
    return `${base}/?ticket=${t}`;
  };

  const backend = storeBackend(store, {
    source: 'http',
    local: {
      world_open: async () => ({ url: issueTicket(), note: 'A private link to the 3D world, good for one visit within 10 minutes. Give it to the user.' }),
    },
  });

  const viewAuthed = (req) => safeEqual(cookies(req)[COOKIE], viewKey);
  const bearer = (req) => {
    const h = String(req.headers.authorization || '');
    return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
  };

  /**
   * Log the view in: set its cookie, then move on to `location` from a page of this origin. Not a redirect: a
   * SameSite=Strict cookie set on a 303 is not sent with the redirected request of a navigation that began on
   * another site (a link clicked in claude.ai or a mail), so the view stayed locked. A navigation this page starts
   * is same-site, so it carries the cookie.
   */
  function setViewCookie(req, res, location) {
    const secure = base.startsWith('https://') || req.headers['x-forwarded-proto'] === 'https';
    const nonce = crypto.randomBytes(16).toString('base64');
    res.writeHead(200, {
      ...BASE_HEADERS,
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'set-cookie': `${COOKIE}=${viewKey}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}${secure ? '; Secure' : ''}`,
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MyWorld</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#0c1838;color:#f6efe0}a{color:inherit}</style></head>
<body><main><p>Opening your world… <a href="${esc(location)}">Continue</a></p></main><script nonce="${nonce}">location.replace(${scriptJson(location)});</script></body></html>`);
  }

  async function onMcp(req, res, pathSecret) {
    if (!mcp) return send(res, 404, { error: 'not_found' });
    if (req.method === 'OPTIONS') return send(res, 204, '');
    if (req.method !== 'POST') return send(res, 405, rpcError(null, -32000, 'This server answers POST only (no event stream, no sessions).'), { allow: 'POST' });
    const given = pathSecret || bearer(req);
    if (!safeEqual(given, token)) return send(res, 401, { error: 'unauthorized', error_description: 'Send the world’s token: Authorization: Bearer <token>, or use the /mcp/<token> address.' }, { 'www-authenticate': 'Bearer realm="myworld"' });
    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch (e) {
      return send(res, e.status || 400, rpcError(null, -32700, e.status ? e.message : 'Parse error'));
    }
    const out = await handleRpc(payload, backend);
    if (out === null) return send(res, 202, '');
    return send(res, 200, out);
  }

  async function onApi(req, res, url) {
    if (!viewAuthed(req)) return send(res, 401, { error: 'unauthorized' });
    if (req.method === 'GET' && url.pathname === '/api/world') return send(res, 200, store.read(viewData));
    if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
    // The view's buttons. The custom header cannot be sent cross-site without a CORS preflight we never allow.
    if (req.headers['x-myworld'] !== '1') return send(res, 403, { error: 'forbidden' });
    let body = {};
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch {
      return send(res, 400, { error: 'bad_json' });
    }
    try {
      let m;
      if ((m = /^\/api\/world\/proposals\/(\d+)$/.exec(url.pathname))) {
        return send(res, 200, runTool(store, 'proposal_decide', { id: Number(m[1]), decision: body.decision }, { source: 'world view' }));
      }
      if (url.pathname === '/api/world/quests') {
        const player = body.player === 'partner' ? 'partner' : 'me';
        return send(res, 200, runTool(store, 'quest_add', { title: body.title, house: body.house || undefined, priority: body.priority || 'P2', player }, { source: 'world view' }));
      }
      if ((m = /^\/api\/world\/quests\/(\d+)$/.exec(url.pathname))) {
        const status = body.drop ? 'dropped' : body.done ? 'done' : 'open';
        return send(res, 200, runTool(store, 'quest_update', { id: Number(m[1]), status }, { source: 'world view' }));
      }
      return send(res, 404, { error: 'not_found' });
    } catch (e) {
      return send(res, e instanceof ToolError ? 400 : 500, { error: e.message });
    }
  }

  function onView(req, res, url) {
    const ticket = url.searchParams.get('ticket');
    const key = url.searchParams.get('key');
    const keep = new URLSearchParams(url.searchParams);
    keep.delete('ticket');
    keep.delete('key');
    const clean = '/' + (keep.toString() ? `?${keep}` : '');
    if (ticket) {
      const exp = tickets.get(ticket);
      tickets.delete(ticket);
      if (exp && exp > Date.now()) return setViewCookie(req, res, clean);
      if (viewAuthed(req)) return send(res, 303, '', { location: clean });
      return send(res, 401, lockedPage(), { 'content-type': 'text/html; charset=utf-8' });
    }
    if (key) {
      if (safeEqual(key, token)) return setViewCookie(req, res, clean);
      return send(res, 401, lockedPage(), { 'content-type': 'text/html; charset=utf-8' });
    }
    if (!viewAuthed(req)) return send(res, 401, lockedPage(), { 'content-type': 'text/html; charset=utf-8' });

    // Picking a world in the view reloads with ?w=<id>: remember it as the world's own choice.
    const w = url.searchParams.get('w');
    if (w && worldIds().includes(w)) {
      try {
        store.transact((s) => {
          if (s.settings.theme !== w) s.settings.theme = w;
        });
      } catch {
        /* the view still opens in that world */
      }
    }
    let html;
    try {
      html = fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
    } catch {
      return send(res, 500, 'The world view is missing from this install (web/index.html).');
    }
    const nonce = crypto.randomBytes(16).toString('base64');
    const data = store.read(viewData);
    html = html.replace('<!--MW_DATA-->', `<script nonce="${nonce}">window.MW_LIVE_DATA=${scriptJson(data)};</script>`).replace(/<title>[^<]*<\/title>/, `<title>${esc(data.name)}</title>`);
    return send(res, 200, html, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}'`,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        'font-src https://fonts.gstatic.com data:',
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join('; '),
    });
  }

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://x');
    } catch {
      return send(res, 400, 'Bad request');
    }
    try {
      const p = url.pathname;
      if (p === '/mcp' || p.startsWith('/mcp/')) return await onMcp(req, res, p.length > 5 ? decodeURIComponent(p.slice(5)) : '');
      if (p === '/healthz') return send(res, 200, { ok: true, version: VERSION });
      if (p.startsWith('/api/')) return await onApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      if (p === '/' || p === '/index.html') return onView(req, res, url);
      const st = STATIC[p];
      if (st) {
        const file = path.join(WEB_DIR, st[0]);
        if (!fs.existsSync(file)) return send(res, 404, 'Not found');
        res.writeHead(200, { ...BASE_HEADERS, 'content-type': st[1], 'cache-control': 'public, max-age=300' });
        return fs.createReadStream(file).pipe(res);
      }
      if (p === '/favicon.ico') return send(res, 204, '');
      return send(res, 404, 'Not found');
    } catch (e) {
      log(`[myworld] ${req.method} ${url.pathname}: ${e && e.stack ? e.stack : e}`);
      if (!res.headersSent) send(res, 500, { error: 'internal_error' });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const actual = server.address().port;
      if (!base) base = `http://${host === '0.0.0.0' || host === '::' ? 'localhost' : host.includes(':') ? `[${host}]` : host}:${actual}`;
      resolve({ server, port: actual, base, issueTicket, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
