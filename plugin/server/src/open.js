/**
 * Opening the world view in this computer's browser.
 *
 * Only web links (http, https) are opened, and never through a shell: the link is one argument to the system's
 * opener, so characters a shell would act on (| & < > ^ % on Windows) stay part of the address. A link that a
 * hosted world sends is opened only when it is on that world's own address.
 */
import { spawn } from 'node:child_process';

/** An http(s) address as the URL parser writes it (no spaces, quotes or control characters, no user:password), or null. */
export function webLink(raw) {
  if (typeof raw !== 'string') return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.username = '';
  u.password = '';
  return u.href;
}

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

/**
 * Checks the view link a hosted world sent against that world's address (`worldUrl`, the MCP address this computer uses).
 * Returns { link } when it is a web address on the same scheme, host and port (any loopback name counts as this computer),
 * otherwise { error } saying why it was not opened, with the cleaned link when there is one.
 */
export function worldViewLink(raw, worldUrl) {
  const world = new URL(worldUrl);
  const link = webLink(raw);
  if (!link) {
    let scheme = '';
    try {
      scheme = new URL(String(raw)).protocol;
    } catch {}
    return { error: scheme ? `The hosted world sent a link that is not a web address (${scheme}), so it was not opened.` : 'The hosted world did not send a link to its view.' };
  }
  const u = new URL(link);
  const sameHost = u.hostname === world.hostname || (LOOPBACK.test(u.hostname) && LOOPBACK.test(world.hostname));
  if (u.protocol === world.protocol && u.port === world.port && sameHost) return { link };
  return {
    error:
      `The hosted world's view link is on ${u.protocol}//${u.host}, not on the world's own address (${world.origin}), so it was not opened. ` +
      `If the server is reached at another address, set MYWORLD_PUBLIC_URL there to ${world.origin}. The link it sent: ${link}`,
  };
}

/** How to open `url` here: [command, args], or null where there is no browser (servers, containers) or the link is not a web address. */
export function openerCommand(url, platform = process.platform, env = process.env) {
  if (env.MYWORLD_NO_BROWSER) return null;
  const link = webLink(url);
  if (!link) return null;
  if (platform === 'darwin') return ['open', [link]];
  // Not "cmd /c start": cmd.exe would run whatever follows a | or & in the link.
  if (platform === 'win32') return ['rundll32.exe', ['url.dll,FileProtocolHandler', link]];
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
  return ['xdg-open', [link]];
}

/** Open a web link in the default browser of this computer. Returns false where that cannot be done. */
export function openBrowser(url) {
  const command = openerCommand(url);
  if (!command) return false;
  try {
    const child = spawn(command[0], command[1], { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}
