/**
 * The world as one JSON file, shared by every process on the computer (each Claude Code session starts its
 * own MCP server, the hooks and the CLI run alongside them).
 *
 * Writes take a lock (an atomic mkdir), re-read the file, change it and replace it with an atomic rename, so
 * concurrent sessions never lose each other's writes. Reads take no lock: a rename is all-or-nothing.
 * A copy of the previous file is kept as world.json.bak (refreshed at most every 6 hours).
 */
import fs from 'node:fs';
import path from 'node:path';
import { CIVIC_HOUSES } from './court.js';
import { nowIso, systemTimeZone } from './util.js';

export const SCHEMA_VERSION = 1;
const MAX_EVENTS = 20000;
const MAX_SESSIONS = 2000;
const BACKUP_EVERY_MS = 6 * 3600 * 1000;
const LOCK_STALE_MS = 15000;
const LOCK_WAIT_MS = 10000;

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function newHouse(fields, at = nowIso()) {
  return {
    id: fields.id,
    name: fields.name,
    district: fields.district || 'company',
    kind: fields.kind || '',
    parent: fields.parent || '',
    description: fields.description || '',
    stage: fields.stage || '',
    next: fields.next || [],
    goal: fields.goal || '',
    summary: fields.summary || '',
    stats: fields.stats || [],
    repo: fields.repo || '',
    url: fields.url || '',
    agents: fields.agents || [],
    focus: !!fields.focus,
    archived: false,
    created: at,
    updated: at,
  };
}

export function freshState() {
  const at = nowIso();
  return normalize({
    version: SCHEMA_VERSION,
    created: at,
    settings: {
      name: 'My World',
      owner: '',
      theme: 'isfahan',
      currency: 'USD',
      timezone: systemTimeZone(),
      auto_houses: true,
    },
    houses: Object.fromEntries(CIVIC_HOUSES.map((h) => [h.id, newHouse(h, at)])),
  });
}

/** Fill in whatever an older or hand-edited file lacks. */
export function normalize(s) {
  s.version ??= SCHEMA_VERSION;
  s.settings ??= {};
  s.settings.name ??= 'My World';
  s.settings.owner ??= '';
  s.settings.theme ??= 'isfahan';
  s.settings.currency ??= 'USD';
  s.settings.timezone ??= systemTimeZone();
  s.settings.auto_houses ??= true;
  s.houses ??= {};
  for (const c of CIVIC_HOUSES) if (!s.houses[c.id]) s.houses[c.id] = newHouse(c);
  for (const k of ['links', 'events', 'jobs', 'proposals', 'quests', 'goals', 'leads']) if (!Array.isArray(s[k])) s[k] = [];
  for (const k of ['agents', 'fuel', 'sessions']) if (!s[k] || typeof s[k] !== 'object') s[k] = {};
  s.seq ??= {};
  for (const [k, list] of [['event', s.events], ['job', s.jobs], ['proposal', s.proposals], ['quest', s.quests], ['goal', s.goals], ['lead', s.leads]]) {
    const top = list.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0);
    s.seq[k] = Math.max(Number(s.seq[k]) || 0, top);
  }
  s.rev ??= 0;
  return s;
}

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'world.json');
    this.lock = path.join(dir, 'world.lock');
  }

  exists() {
    return fs.existsSync(this.file);
  }

  /** The current world, read fresh from disk. A missing file is a new, empty world. */
  load() {
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return freshState();
      throw e;
    }
    try {
      return normalize(JSON.parse(raw));
    } catch {
      // A damaged file: fall back to the last backup rather than starting over, and never overwrite it silently.
      try {
        const s = normalize(JSON.parse(fs.readFileSync(this.file + '.bak', 'utf8')));
        process.stderr.write(`[myworld] ${this.file} could not be read; using ${this.file}.bak\n`);
        return s;
      } catch {
        throw new Error(`The world file ${this.file} is damaged and has no readable backup. Move it aside to start a new world.`);
      }
    }
  }

  read(fn) {
    return fn(this.load());
  }

  /** Change the world under the lock. `fn` mutates the state it is given and returns the answer. */
  transact(fn) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.#acquire();
    try {
      const state = this.load();
      const out = fn(state);
      state.rev = (Number(state.rev) || 0) + 1;
      state.updated = nowIso();
      if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
      const sessions = Object.entries(state.sessions);
      if (sessions.length > MAX_SESSIONS) {
        sessions.sort((a, b) => String(a[1].seen || '').localeCompare(String(b[1].seen || '')));
        for (const [id] of sessions.slice(0, sessions.length - MAX_SESSIONS)) delete state.sessions[id];
      }
      this.#save(state);
      return out;
    } finally {
      this.#release();
    }
  }

  #save(state) {
    this.#backup();
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  #backup() {
    try {
      const bak = this.file + '.bak';
      let age = Infinity;
      try {
        age = Date.now() - fs.statSync(bak).mtimeMs;
      } catch {
        /* no backup yet */
      }
      if (age > BACKUP_EVERY_MS && fs.existsSync(this.file)) {
        JSON.parse(fs.readFileSync(this.file, 'utf8')); // only back up a readable file
        fs.copyFileSync(this.file, bak);
      }
    } catch {
      /* a backup is a courtesy; never block a write on it */
    }
  }

  #acquire() {
    const start = Date.now();
    for (;;) {
      try {
        fs.mkdirSync(this.lock);
        return;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      try {
        if (Date.now() - fs.statSync(this.lock).mtimeMs > LOCK_STALE_MS) {
          fs.rmdirSync(this.lock); // left behind by a process that died mid-write
          continue;
        }
      } catch {
        continue; // released between our mkdir and stat
      }
      if (Date.now() - start > LOCK_WAIT_MS) throw new Error('The world is busy: another process holds its lock. Try again in a moment.');
      sleep(10 + Math.floor(Math.random() * 25));
    }
  }

  #release() {
    try {
      fs.rmdirSync(this.lock);
    } catch {
      /* already gone */
    }
  }
}
