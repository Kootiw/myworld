import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/http.js';
import { newWorld } from './helpers.js';

const TOKEN = 'test-token-0123456789abcdef';
let srv;
let w;

before(async () => {
  w = newWorld();
  w.run('house_create', { name: 'Bakery Pilot', district: 'company' });
  w.run('proposal_create', { house: 'bakery-pilot', from_agent: 'chapar', to_agent: 'mirza', title: 'Write the menu page', reason: 'No menu online yet' });
  srv = await startServer({ store: w.store, port: 0, token: TOKEN });
});
after(() => srv && srv.close());

/** Where a login page sends the browser next (it moves on by itself, see onView in http.js). */
const nextStop = (html) => JSON.parse(/location\.replace\(("[^"]*")\)/.exec(html)[1]);

const rpc = (body, headers = {}, path = '/mcp') =>
  fetch(srv.base + path, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });

test('health needs no token; the MCP endpoint does', async () => {
  assert.equal((await fetch(srv.base + '/healthz')).status, 200);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: 'Bearer wrong' })).status, 401);
  const ok = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'world_overview', arguments: {} } }, { authorization: `Bearer ${TOKEN}` });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.ok(JSON.parse(body.result.content[0].text).houses.some((h) => h.id === 'bakery-pilot'));
});

test('claude.ai style: the token in the address, and notifications answered with 202', async () => {
  const r = await rpc({ jsonrpc: '2.0', id: 7, method: 'ping' }, {}, `/mcp/${TOKEN}`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).id, 7);
  const n = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, {}, `/mcp/${TOKEN}`);
  assert.equal(n.status, 202);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, '/mcp/wrong')).status, 401);
});

test('the view opens with a one-time ticket, then a cookie; its buttons need the custom header', async () => {
  assert.equal((await fetch(srv.base + '/')).status, 401);
  assert.equal((await fetch(srv.base + '/api/world')).status, 401);
  const url = srv.issueTicket();
  const first = await fetch(url, { redirect: 'manual' });
  assert.equal(first.status, 200);
  const cookie = first.headers.get('set-cookie').split(';')[0];
  assert.match(first.headers.get('set-cookie'), /HttpOnly/);
  assert.match(first.headers.get('set-cookie'), /SameSite=Strict/);
  assert.equal(nextStop(await first.text()), '/');
  assert.equal((await fetch(url, { redirect: 'manual' })).status, 401, 'a ticket works once');

  const page = await fetch(srv.base + '/', { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /window\.MW_LIVE_DATA=/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self' 'nonce-/);

  const data = await (await fetch(srv.base + '/api/world', { headers: { cookie } })).json();
  assert.ok(data.houses.some((h) => h.id === 'bakery-pilot'));
  const card = data.proposals[0];

  const post = (path, body, extra = {}) => fetch(srv.base + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  assert.equal((await post(`/api/world/proposals/${card.id}`, { decision: 'accept' })).status, 403, 'no custom header, no change');
  const ok = await post(`/api/world/proposals/${card.id}`, { decision: 'accept' }, { 'x-myworld': '1' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).status, 'accepted');

  const q = await (await post('/api/world/quests', { title: 'Call the supplier', house: 'bakery-pilot', player: 'partner' }, { 'x-myworld': '1' })).json();
  assert.equal(w.state().quests.find((x) => x.id === q.id).player, 'partner');
  await post(`/api/world/quests/${q.id}`, { done: true }, { 'x-myworld': '1' });
  assert.equal(w.state().quests.find((x) => x.id === q.id).status, 'done');
  await post(`/api/world/quests/${q.id}`, { drop: true }, { 'x-myworld': '1' });
  assert.equal(w.state().quests.find((x) => x.id === q.id).status, 'dropped');
});

test('a login link also works when clicked on another site (claude.ai, a mail): no redirect, the page moves on itself', async () => {
  // A SameSite=Strict cookie set on a 303 is not sent with the redirected request of a navigation that began on
  // another site, so the view stayed locked. The login answers with a page of its own that sets the cookie and then
  // moves on from this origin, so the next request is same-site and carries the cookie.
  const r = await fetch(srv.issueTicket(), { redirect: 'manual', headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('location'), null, 'not a redirect');
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(r.headers.get('content-security-policy'), /script-src 'nonce-[^']+'/);
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer', 'the ticket does not leak to other sites');
  const html = await r.text();
  assert.equal(nextStop(html), '/');
  assert.match(html, /<a href="\/">/, 'a plain link too, for a browser without scripts');
});

test('?key= opens the view and a world picked there is kept', async () => {
  const r = await fetch(`${srv.base}/?key=${TOKEN}&w=edo`, { redirect: 'manual' });
  assert.equal(r.status, 200);
  assert.equal(nextStop(await r.text()), '/?w=edo');
  const cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${srv.base}/?w=edo`, { headers: { cookie } })).status, 200);
  assert.equal(w.state().settings.theme, 'edo');
  assert.equal((await fetch(`${srv.base}/?key=wrong`)).status, 401);
});

test('the view files are served', async () => {
  for (const f of ['/live.js', '/world.js', '/themes.js', '/vendor/three.min.js', '/vendor/OrbitControls.js']) {
    const r = await fetch(srv.base + f);
    assert.equal(r.status, 200, f);
    assert.match(r.headers.get('content-type'), /javascript/, f);
    await r.arrayBuffer();
  }
  assert.equal((await fetch(srv.base + '/../package.json')).status, 404);
});
