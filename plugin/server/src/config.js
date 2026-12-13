/**
 * Where the world lives and how to reach a hosted one.
 *
 * Local world:  ~/.myworld/world.json (MYWORLD_HOME moves it). Every Claude Code session on this computer,
 *               and the `myworld` command, read and write that one file.
 * Hosted world: a `myworld serve` running somewhere else. Set it with `myworld connect <url> --token <token>`,
 *               with the plugin options (world_url, world_token), or with MYWORLD_URL and MYWORLD_TOKEN.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const worldHome = () => path.resolve(process.env.MYWORLD_HOME || path.join(os.homedir(), '.myworld'));
const configFile = () => path.join(worldHome(), 'config.json');

export function readConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}

export function writeConfig(cfg) {
  fs.mkdirSync(worldHome(), { recursive: true, mode: 0o700 });
  const file = configFile();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** A plugin option that was never set can arrive as an empty text or as its own unsubstituted placeholder. */
const clean = (v) => {
  const t = typeof v === 'string' ? v.trim() : '';
  return !t || /^\$\{[^}]*\}$/.test(t) ? '' : t;
};

/** The hosted world this computer should talk to, or null to use the local file. */
export function remoteTarget() {
  const env = process.env;
  const url = clean(env.MYWORLD_URL) || clean(env.CLAUDE_PLUGIN_OPTION_WORLD_URL);
  if (url) return { url: normalizeMcpUrl(url), token: clean(env.MYWORLD_TOKEN) || clean(env.CLAUDE_PLUGIN_OPTION_WORLD_TOKEN) };
  const r = readConfig().remote;
  if (r && clean(r.url)) return { url: normalizeMcpUrl(r.url), token: clean(r.token) };
  return null;
}

/** Accepts the server's base URL or its /mcp address and returns the /mcp address. */
export function normalizeMcpUrl(u) {
  const url = new URL(u);
  if (!/\/mcp(\/[^/]+)?\/?$/.test(url.pathname)) url.pathname = url.pathname.replace(/\/+$/, '') + '/mcp';
  return url.toString().replace(/\/$/, '');
}

/** The secret a hosted world asks for. Made once and kept in config.json (mode 600). */
export function serverToken({ rotate = false } = {}) {
  const env = clean(process.env.MYWORLD_SERVER_TOKEN);
  if (env) return env;
  const cfg = readConfig();
  if (!rotate && cfg.server && typeof cfg.server.token === 'string' && cfg.server.token.length >= 24) return cfg.server.token;
  const token = crypto.randomBytes(24).toString('base64url');
  writeConfig({ ...cfg, server: { ...(cfg.server || {}), token } });
  return token;
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
