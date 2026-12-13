import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc, storeBackend, INSTRUCTIONS, PROTOCOL_VERSIONS } from '../src/mcp.js';
import { newWorld } from './helpers.js';

const call = (backend, method, params, id = 1) => handleRpc({ jsonrpc: '2.0', id, method, params }, backend);

test('initialize answers with the server, its instructions and a protocol version', async () => {
  const backend = storeBackend(newWorld().store);
  const r = await call(backend, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  assert.equal(r.result.serverInfo.name, 'myworld');
  assert.equal(r.result.protocolVersion, '2025-06-18');
  assert.ok(r.result.capabilities.tools);
  assert.ok(INSTRUCTIONS.length <= 4096, 'instructions fit the 4096-character limit');
  const odd = await call(backend, 'initialize', { protocolVersion: '1999-01-01' });
  assert.ok(PROTOCOL_VERSIONS.includes(odd.result.protocolVersion));
});

test('tools/list and tools/call, with tool errors as results', async () => {
  const backend = storeBackend(newWorld().store, { source: 'test' });
  const list = await call(backend, 'tools/list', {});
  assert.ok(list.result.tools.some((t) => t.name === 'world_overview'));
  const ok = await call(backend, 'tools/call', { name: 'house_create', arguments: { name: 'Atlas' } });
  assert.equal(ok.result.isError, undefined);
  assert.equal(JSON.parse(ok.result.content[0].text).created.id, 'atlas');
  const bad = await call(backend, 'tools/call', { name: 'house_get', arguments: { house: 'nope' } });
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0].text, /Unknown house/);
  const missing = await call(backend, 'tools/call', { name: 'no_such_tool', arguments: {} });
  assert.ok(missing.error || missing.result.isError);
});

test('notifications get no answer; batches and unknown methods behave', async () => {
  const backend = storeBackend(newWorld().store);
  assert.equal(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, backend), null);
  const batch = await handleRpc(
    [
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'nope/nope' },
    ],
    backend,
  );
  assert.equal(batch.length, 2);
  assert.deepEqual(batch[0].result, {});
  assert.equal(batch[1].error.code, -32601);
});
