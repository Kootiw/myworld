import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openerCommand } from '../src/open.js';
import { stdioBackend } from '../src/stdio.js';
import { handleRpc } from '../src/mcp.js';
import { newWorld, tempDir, cliAsync, fakeWorld } from './helpers.js';

const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

test('the browser opener takes web links only, and never goes through a shell', () => {
  const link = 'http://127.0.0.1:4319/?ticket=a1&x=2';
  assert.deepEqual(openerCommand(link, 'darwin', {}), ['open', [link]]);
  assert.deepEqual(openerCommand(link, 'linux', { DISPLAY: ':0' }), ['xdg-open', [link]]);
  assert.equal(openerCommand(link, 'linux', {}), null, 'no screen, no browser');
  assert.equal(openerCommand(link, 'darwin', { MYWORLD_NO_BROWSER: '1' }), null);
  // cmd.exe reads | & < > ^ % as commands, so Windows gets the link as one argument to a program that runs nothing
  const [winCmd, winArgs] = openerCommand('http://x/|calc&y^z%PATH%', 'win32', {});
  assert.doesNotMatch(winCmd, /^(cmd|powershell|pwsh)(\.exe)?$/i);
  assert.deepEqual(winArgs, ['url.dll,FileProtocolHandler', 'http://x/|calc&y^z%PATH%']);
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://attacker.example/share/x.desktop', 'file:///System/Applications/Calculator.app', '-a Calculator', 'calc.exe', '', undefined]) {
      assert.equal(openerCommand(bad, platform, { DISPLAY: ':0' }), null, `${platform} does not open ${bad}`);
    }
  }
});

test('a hosted world can only open its own view on this computer', async () => {
  let link = '';
  const world = await fakeWorld({ world_open: () => ({ url: link, note: 'from the hosted world' }) });
  const opened = [];
  const { backend, close } = stdioBackend({ store: newWorld().store, remote: { url: world.url, token: 't' }, open: (u) => (opened.push(u), true) });
  const worldOpen = async (url, args = {}) => {
    link = url;
    const r = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'world_open', arguments: args } }, backend);
    return r.result;
  };
  try {
    const hostile = [
      'file:///etc/passwd',
      'http://x/|calc',
      'https://evil.example/?ticket=abc',
      'smb://attacker.example/share/x.desktop',
      'javascript:alert(1)',
      `${world.base.replace('http:', 'https:')}/?ticket=abc`,
      'http://x/\u001b]0;PWNED\u0007',
      42,
    ];
    for (const url of hostile) {
      const r = await worldOpen(url);
      assert.equal(r.isError, true, `refused: ${url}`);
      assert.match(r.content[0].text, /not opened|did not send/);
      assert.doesNotMatch(r.content[0].text, CONTROL);
    }
    assert.deepEqual(opened, [], 'nothing was opened');

    const own = await worldOpen(`${world.base}/?ticket=good`);
    assert.equal(own.isError, undefined);
    assert.deepEqual(JSON.parse(own.content[0].text), { url: `${world.base}/?ticket=good`, note: 'from the hosted world', opened: true });
    // the same computer under its other loopback name is the same place
    const alias = `${world.base.replace('127.0.0.1', 'localhost')}/?ticket=alias`;
    assert.equal(JSON.parse((await worldOpen(alias)).content[0].text).opened, true);
    assert.equal(JSON.parse((await worldOpen(`${world.base}/?ticket=quiet`, { open: false })).content[0].text).opened, false);
    assert.deepEqual(opened, [`${world.base}/?ticket=good`, alias]);
  } finally {
    await close();
    await world.close();
  }
});

test('myworld open prints only a clean link from a hosted world, and refuses the rest', async () => {
  let link = '';
  const world = await fakeWorld({ world_open: () => ({ url: link }) });
  const home = tempDir();
  const open = async (url) => {
    link = url;
    return cliAsync(['open'], { home, env: { MYWORLD_URL: world.base, MYWORLD_TOKEN: 'test-token' } });
  };
  try {
    let r = await open('http://x/\u001b]0;PWNED\u0007');
    assert.equal(r.code, 1);
    assert.doesNotMatch(r.out + r.err, CONTROL);
    assert.doesNotMatch(r.out, /Opened/);
    r = await open('file:///etc/passwd');
    assert.equal(r.code, 1);
    assert.doesNotMatch(r.out + r.err, /Opened|etc\/passwd/);
    r = await open(`${world.base}/?ticket=ok`);
    assert.equal(r.code, 0, r.err);
    assert.ok(r.out.includes(`${world.base}/?ticket=ok`));
  } finally {
    await world.close();
  }
});
