#!/usr/bin/env node
/**
 * myworld: the MyWorld command.
 *
 *   myworld mcp                      the MCP server on stdio (what the Claude Code plugin runs)
 *   myworld serve                    host the world: MCP for claude.ai and other computers, plus the 3D view
 *   myworld open                     open the 3D world in the browser
 *   myworld status                   what is in the world and where it lives
 *   myworld import claude-code       past Claude Code sessions -> houses and chat lines
 *   myworld import claude-ai <zip>   a claude.ai data export -> houses and chat lines
 *   myworld link <house> [--path DIR] [--repo owner/name] [--claude-project NAME]
 *   myworld connect <url> --token T  use a hosted world from this computer;  myworld disconnect
 *   myworld token [--rotate]         the hosted world's secret and its connector addresses
 *   myworld hook session-start|stop  (used by the plugin's hooks)
 *   myworld backup [file]            copy the world file
 */
import fs from 'node:fs';
import path from 'node:path';
import { openWorld } from '../src/world.js';
import { Store } from '../src/store.js';
import { worldHome, readConfig, writeConfig, normalizeMcpUrl, serverToken, remoteTarget, isPlainHttp, plainHttpWarning } from '../src/config.js';
import { VERSION } from '../src/version.js';
import { printable } from '../src/util.js';

const argv = process.argv.slice(2);
const flags = {};
const pos = [];
const SWITCHES = new Set(['insecure', 'dry-run', 'rotate', 'remove']); // flags that never take the next word as their value
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split('=', 2);
    if (v !== undefined) flags[k] = v;
    else if (!SWITCHES.has(k) && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) flags[k] = argv[++i];
    else flags[k] = true;
  } else pos.push(a);
}
const cmd = pos[0] || (process.stdin.isTTY ? 'help' : 'mcp');
process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') process.exit(0); // the reader went away (myworld status | head)
});
// Text from a world (a hosted one, imported chats) can hold terminal escape codes: print it without them.
const say = (s = '') => process.stdout.write(printable(s) + '\n');
const fail = (s) => {
  process.stderr.write(`myworld: ${printable(s)}\n`);
  process.exit(1);
};
const warn = (s) => process.stderr.write(`myworld: warning: ${printable(s)}\n`);
/** The world a command works on; each run says so when it is reached over plain http. */
const world = () => {
  const w = openWorld();
  if (w.remote && w.remote.insecure) warn(plainHttpWarning(w.remote.url));
  return w;
};

const HELP = `MyWorld ${VERSION}: every Claude chat and project in one world.

  myworld status                     what is in the world and where it lives
  myworld open                       open the 3D world in your browser
  myworld import claude-code         bring in past Claude Code sessions (--since YYYY-MM-DD, --dry-run)
  myworld import claude-ai <export>  bring in a claude.ai data export (.zip, folder or conversations.json)
  myworld link <house> --path DIR    send a folder's sessions to a house (also --repo owner/name, --claude-project NAME)
  myworld serve                      host the world for claude.ai and your other computers
                                       --port 4319  --host 127.0.0.1  --public-url https://world.example.com
  myworld token [--rotate]           the hosted world's secret and how to connect to it
  myworld connect <url> --token T    use a hosted world from this computer (myworld disconnect to stop)
                                       --insecure  allow plain http to a server on your own network
  myworld backup [file]              copy the world file
  myworld mcp                        the MCP server on stdio (the plugin runs this)

The world lives in ${worldHome()} (set MYWORLD_HOME to move it).`;

async function main() {
  switch (cmd) {
    case 'help':
    case '--help':
    case '-h':
      return say(HELP);
    case 'version':
    case '--version':
      return say(VERSION);

    case 'mcp': {
      const { runStdio } = await import('../src/stdio.js');
      return runStdio({ store: new Store(worldHome()), remote: remoteTarget() });
    }

    case 'hook': {
      const { runHook, readStdin } = await import('../src/hooks.js');
      try {
        const raw = await readStdin();
        const out = await runHook(pos[1], raw ? JSON.parse(raw) : {});
        if (out) process.stdout.write(out + '\n');
      } catch (e) {
        if (process.env.MYWORLD_DEBUG) process.stderr.write(`[myworld hook] ${e && e.stack ? e.stack : e}\n`);
      }
      return;
    }

    case 'status': {
      const w = world();
      const o = await w.call('world_overview');
      say(`${o.world.name} · painted as ${o.world.painted_as}`);
      say(`Lives in: ${w.where}`);
      say(`Houses: ${o.houses.length} · open jobs: ${o.open_jobs} · Council: ${o.pending_proposals} · quests: ${o.open_quests} · leads: ${o.open_leads}`);
      say(`Last 7 days: ${o.last_7_days.events} events, ${o.last_7_days.chats} Claude chats · ${o.linked_projects} linked projects`);
      for (const h of o.houses) say(`  ${h.id.padEnd(18)} ${h.name}${h.stage ? ' · ' + h.stage : ''}${h.open_jobs ? ` · ${h.open_jobs} open` : ''}`);
      return;
    }

    case 'open': {
      const { openBrowser, worldViewLink } = await import('../src/open.js');
      const w = world();
      if (w.remote) {
        const out = await w.call('world_open', { open: false });
        const { link, error } = worldViewLink(out && out.url, w.remote.url);
        if (error) fail(error);
        const opened = openBrowser(link);
        say(opened ? `Opened ${link}` : `Open this link (it works once, within 10 minutes):\n${link}`);
        return;
      }
      const crypto = await import('node:crypto');
      const { startServer } = await import('../src/http.js');
      const port = flags.port ? Number(flags.port) : 4319;
      let srv;
      try {
        srv = await startServer({ store: w.store, host: '127.0.0.1', port, token: crypto.randomBytes(24).toString('base64url'), mcp: false });
      } catch (e) {
        if (e.code !== 'EADDRINUSE') throw e;
        srv = await startServer({ store: w.store, host: '127.0.0.1', port: 0, token: crypto.randomBytes(24).toString('base64url'), mcp: false });
      }
      const url = srv.issueTicket();
      const opened = openBrowser(url);
      say(`${opened ? 'Opened' : 'Open'} ${url}`);
      say('The world view stays up until you press Ctrl+C.');
      process.on('SIGINT', () => srv.close().then(() => process.exit(0)));
      return new Promise(() => {});
    }

    case 'serve': {
      const { startServer } = await import('../src/http.js');
      const store = new Store(worldHome());
      const token = serverToken();
      const host = flags.host || process.env.MYWORLD_HOST || '127.0.0.1';
      const port = Number(flags.port || process.env.PORT || process.env.MYWORLD_PORT || 4319);
      const publicUrl = String(flags['public-url'] || process.env.MYWORLD_PUBLIC_URL || '');
      const srv = await startServer({ store, host, port, token, publicUrl, log: (m) => process.stderr.write(m + '\n') });
      say(`MyWorld ${VERSION} is serving ${store.file}`);
      say(`  listening on http://${host}:${srv.port}  (public address: ${srv.base})`);
      say(`  run "myworld token" to see how to connect claude.ai, Claude Code and the view`);
      const stop = () => srv.close().then(() => process.exit(0));
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return new Promise(() => {});
    }

    case 'token': {
      const token = serverToken({ rotate: !!flags.rotate });
      const base = String(flags['public-url'] || process.env.MYWORLD_PUBLIC_URL || 'https://YOUR-HOST').replace(/\/+$/, '');
      if (flags.rotate) say('A new token is set. Restart "myworld serve" and reconnect your clients.\n');
      say(`Token: ${token}\n`);
      say(`claude.ai (Settings → Connectors → Add custom connector), URL:\n  ${base}/mcp/${token}\n`);
      say(`Claude Code on another computer, with the plugin installed:\n  claude plugin configure myworld@myworld   (world_url = ${base}, world_token = the token)\n  or: myworld connect ${base} --token ${token}\n`);
      say(`Claude Code without the plugin:\n  claude mcp add --transport http myworld ${base}/mcp --header "Authorization: Bearer ${token}"\n`);
      say(`The 3D view:\n  ${base}/?key=${token}`);
      say('\nKeep the token secret: whoever has it can read and change your world.');
      return;
    }

    case 'connect': {
      const url = pos[1];
      if (!url) fail('usage: myworld connect <url> --token <token> [--insecure]');
      let target;
      try {
        target = { url: normalizeMcpUrl(url, flags.insecure === true ? { allowHttp: true } : {}), token: typeof flags.token === 'string' ? flags.token : '' };
      } catch (e) {
        fail(`"${url}" cannot be used: ${e.message}`);
      }
      // Plain http to another computer only on the user's word; it is kept with the address, and every run warns.
      if (isPlainHttp(target.url)) {
        warn(plainHttpWarning(target.url));
        target.insecure = true;
      }
      const { forward } = await import('../src/remote.js');
      const res = await forward(target, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'myworld-cli', version: VERSION } } });
      if (!res || res.error || !res.result) fail('that server did not answer as a world');
      writeConfig({ ...readConfig(), remote: target });
      say(`Connected to ${res.result.serverInfo && res.result.serverInfo.title ? res.result.serverInfo.title : 'the world'} at ${new URL(target.url).host}. New Claude Code sessions on this computer now use it.`);
      return;
    }

    case 'disconnect': {
      const cfg = readConfig();
      delete cfg.remote;
      writeConfig(cfg);
      say(`This computer uses its own world again (${path.join(worldHome(), 'world.json')}).`);
      return;
    }

    case 'link': {
      const house = pos[1];
      if (!house) fail('usage: myworld link <house> [--path DIR] [--repo owner/name] [--claude-project NAME]');
      const args = { house };
      if (flags.path) args.path = path.resolve(String(flags.path));
      if (flags.repo) args.repo = String(flags.repo);
      if (flags['claude-project']) args.claude_project = String(flags['claude-project']);
      if (!args.path && !args.repo && !args.claude_project) args.path = process.cwd();
      if (flags.remove) args.remove = true;
      const out = await world().call('house_link', args);
      say(out.done && out.done.length ? out.done.join('\n') : 'Nothing changed.');
      return;
    }

    case 'import': {
      const what = pos[1];
      const { collect, sendBatch } = await import('../src/importers.js');
      if (what !== 'claude-code' && what !== 'claude-ai' && what !== 'claude.ai') fail('usage: myworld import claude-code | claude-ai <export>');
      if (what !== 'claude-code' && !pos[2]) fail('usage: myworld import claude-ai <export.zip | folder | conversations.json>');
      const batch = collect(what, { file: pos[2], since: typeof flags.since === 'string' ? flags.since : undefined, dir: typeof flags.dir === 'string' ? flags.dir : undefined });
      const w = world();
      const total = await sendBatch((part) => w.call('_import_batch', part), batch, { dryRun: !!flags['dry-run'] });
      say(`${flags['dry-run'] ? 'Dry run: would add' : 'Added'} ${total.chats_added} chats from ${batch.scanned} ${batch.origin === 'claude.ai' ? 'conversations' : 'transcripts'} (${total.already_there} already there).`);
      if (total.houses_created.length) say(`New houses: ${total.houses_created.join(', ')}`);
      say(`Projects found: ${batch.projects.length}. Run "myworld status" to see the world.`);
      return;
    }

    case 'backup': {
      const store = new Store(worldHome());
      if (!store.exists()) fail('there is no world file yet');
      const to = path.resolve(pos[1] || `myworld-${new Date().toISOString().slice(0, 10)}.json`);
      fs.copyFileSync(store.file, to);
      say(`Copied the world to ${to}`);
      return;
    }

    default:
      fail(`unknown command "${cmd}". Run "myworld help".`);
  }
}

main().catch((e) => fail(e && e.message ? e.message : String(e)));
