/**
 * The plugin's hooks: how every Claude Code session joins the world without anyone asking.
 *
 * session-start  finds (or founds) the house for this project and gives Claude three quiet lines about it.
 * stop           after every turn, in the background: keeps one "chat" line per session in the house, with the
 *                first prompt, the number of turns and the commits made since the session started.
 *
 * A hook never breaks a session: every failure is swallowed and the hook exits 0.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openWorld } from './world.js';
import { worldHome } from './config.js';
import { gitRoot, originRepo, headSha, branchName, commitsSince } from './git.js';
import { summarize } from './transcript.js';

/**
 * Each session's small state (its house, first prompt and starting commit) lives in the user's own world folder
 * (~/.myworld/sessions, mode 700), never in the shared temp folder, where another user of the computer could
 * plant links or read prompts. A planted link is never followed: reads refuse links, writes go through a new
 * temp file and a rename.
 */
const stateDir = () => path.join(worldHome(), 'sessions');
const stateFile = (sid) => path.join(stateDir(), String(sid).replace(/[^\w.-]/g, '_').slice(0, 200) + '.json');
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;

/** The state folder, made if needed; null when it is not a real folder of this user (nothing is kept then). */
function privateStateDir() {
  const dir = stateDir();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(dir);
    if (!st.isDirectory()) return null; // a link or a file
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return null;
    if (process.platform !== 'win32' && st.mode & 0o077) fs.chmodSync(dir, 0o700);
    return dir;
  } catch {
    return null;
  }
}

/** Only the fields the hooks keep, with the types they expect. */
function cleanState(st) {
  const out = {};
  if (!st || typeof st !== 'object') return out;
  for (const k of ['house', 'head', 'root', 'prompt']) if (typeof st[k] === 'string') out[k] = st[k];
  if (Number.isFinite(st.started)) out.started = st.started;
  return out;
}

function readState(sid) {
  if (!privateStateDir()) return {};
  let fd;
  try {
    fd = fs.openSync(stateFile(sid), fs.constants.O_RDONLY | NOFOLLOW);
    return cleanState(JSON.parse(fs.readFileSync(fd, 'utf8')));
  } catch {
    return {};
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writeState(sid, st) {
  if (!privateStateDir()) return;
  const file = stateFile(sid);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(cleanState(st)), { mode: 0o600, flag: 'wx' }); // a new file, never through a link
    fs.renameSync(tmp, file); // replaces whatever has that name without following it
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* only a cache */
    }
  }
}

function sweepStates() {
  const dir = privateStateDir();
  if (!dir) return;
  try {
    const old = Date.now() - 14 * 86400000;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.lstatSync(p).mtimeMs < old) fs.unlinkSync(p);
    }
  } catch {
    /* nothing to sweep */
  }
}

export function readStdin(timeoutMs = 3000) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    let data = '';
    const done = () => resolve(data);
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => {
      clearTimeout(timer);
      done();
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      done();
    });
  });
}

function projectFacts(cwd) {
  const root = gitRoot(cwd);
  return { cwd, git_root: root, repo: originRepo(root), branch: branchName(root), home: os.homedir() };
}

/** Returns what the hook should print on stdout ('' for nothing). */
export async function runHook(event, input) {
  const sid = input.session_id;
  if (!sid) return '';
  const cwd = input.cwd || process.cwd();
  const world = openWorld();

  if (event === 'session-start') {
    const facts = projectFacts(cwd);
    const res = await world.call('_session_start', { session_id: sid, source: input.source || '', ...facts }, 'claude-code');
    const prev = readState(sid);
    writeState(sid, { ...prev, house: res.house || '', head: prev.head || headSha(facts.git_root), root: facts.git_root, started: prev.started || Date.now() });
    if (Math.random() < 0.05) sweepStates();
    if (!res.context) return '';
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: res.context } });
  }

  if (event === 'stop') {
    if (input.stop_hook_active) return '';
    const st = readState(sid);
    const root = st.root ?? gitRoot(cwd);
    if (!st.prompt && input.transcript_path) {
      const t = summarize(input.transcript_path, { firstOnly: true });
      if (t.first) st.prompt = t.first.slice(0, 2000);
    }
    const commits = commitsSince(root, st.head);
    await world.call(
      '_session_turn',
      {
        session_id: sid,
        cwd,
        git_root: root || '',
        repo: originRepo(root),
        prompt: st.prompt || '',
        commits,
        ...(typeof input.last_assistant_message === 'string' ? { last: input.last_assistant_message.slice(0, 2000) } : {}),
      },
      'claude-code',
    );
    writeState(sid, { ...st, root });
    return '';
  }
  return '';
}
