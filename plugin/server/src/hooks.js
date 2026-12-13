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
import { gitRoot, originRepo, headSha, branchName, commitsSince } from './git.js';
import { summarize } from './transcript.js';

const STATE_DIR = path.join(os.tmpdir(), 'myworld-sessions');
const stateFile = (sid) => path.join(STATE_DIR, String(sid).replace(/[^\w.-]/g, '_') + '.json');

function readState(sid) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(sid), 'utf8'));
  } catch {
    return {};
  }
}

function writeState(sid, st) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(stateFile(sid), JSON.stringify(st), { mode: 0o600 });
  } catch {
    /* only a cache */
  }
}

function sweepStates() {
  try {
    const old = Date.now() - 14 * 86400000;
    for (const f of fs.readdirSync(STATE_DIR)) {
      const p = path.join(STATE_DIR, f);
      if (fs.statSync(p).mtimeMs < old) fs.unlinkSync(p);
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
