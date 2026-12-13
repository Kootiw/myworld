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

/**
 * The hosted world this computer should talk to, or null to use the local file.
 * An address that cannot be used comes back as { url: null, error }, so the plugin can say why instead of stopping;
 * one reached over plain http on the user's say-so (see normalizeMcpUrl) carries insecure: true.
 */
export function remoteTarget() {
  const env = process.env;
  const fromEnv = clean(env.MYWORLD_URL) || clean(env.CLAUDE_PLUGIN_OPTION_WORLD_URL);
  const saved = readConfig().remote || null;
  const raw = fromEnv || (saved && clean(saved.url));
  if (!raw) return null;
  const token = fromEnv ? clean(env.MYWORLD_TOKEN) || clean(env.CLAUDE_PLUGIN_OPTION_WORLD_TOKEN) : clean(saved.token);
  try {
    const url = normalizeMcpUrl(raw, approvedPlainHttp(raw, saved) ? { allowHttp: true } : {});
    return { url, token, ...(isPlainHttp(url) ? { insecure: true } : {}) };
  } catch (e) {
    return { url: null, token: '', error: `The hosted world address cannot be used: ${e.message}` };
  }
}

/** `myworld connect <url> --insecure` keeps insecure: true with the address; it approves plain http to that address only. */
function approvedPlainHttp(raw, saved) {
  if (!saved || saved.insecure !== true || !clean(saved.url)) return false;
  try {
    return new URL(normalizeMcpUrl(raw, { allowHttp: true })).origin === new URL(saved.url).origin;
  } catch {
    return false;
  }
}

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;
const hasScheme = (t) => /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
/** MYWORLD_ALLOW_HTTP=1 allows plain http to another computer (a server on a network the user trusts). */
const allowHttpEnv = () => /^(1|true|yes)$/i.test(clean(process.env.MYWORLD_ALLOW_HTTP));

/** True when `url` reaches another computer over plain http. */
export function isPlainHttp(url) {
  const u = new URL(url);
  return u.protocol === 'http:' && !LOOPBACK.test(u.hostname);
}

export const plainHttpWarning = (url) => `${new URL(url).host} is reached over plain http: the world token and your chats cross the network unencrypted. Use this only on a network you trust.`;

/**
 * Accepts the server's base URL or its /mcp address and returns the /mcp address. An address without a scheme gets
 * https:// (http:// for this computer, where `myworld serve` has no TLS). Plain http to another computer is refused
 * unless allowHttp, because the token and every chat would cross the network unencrypted.
 */
export function normalizeMcpUrl(u, { allowHttp = allowHttpEnv() } = {}) {
  const text = String(u ?? '').trim();
  let url;
  try {
    url = new URL(hasScheme(text) ? text : `https://${text}`);
  } catch {
    throw new Error('it is not a web address (it should look like https://world.example.com)');
  }
  if (!hasScheme(text) && LOOPBACK.test(url.hostname)) url.protocol = 'http:';
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`it is not a web address (${url.protocol}); it should start with https://`);
  if (url.protocol === 'http:' && !LOOPBACK.test(url.hostname) && !allowHttp) {
    throw new Error(
      `${url.host} is reached over plain http, which would send the world token and your chats unencrypted. ` +
        'Use its https:// address, or, only on a network you trust, connect with: myworld connect <url> --token <token> --insecure (or set MYWORLD_ALLOW_HTTP=1).',
    );
  }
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
