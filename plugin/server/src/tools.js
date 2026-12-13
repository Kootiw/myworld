/**
 * Every tool the world answers. One list serves every door: the stdio server inside Claude Code, the HTTP
 * server for claude.ai and other computers, and the hooks (which call the hidden `_session_*` tools).
 */
import { COURT, COURT_IDS, CIVIC_IDS, DISTRICT_IDS, DISTRICT_AGENTS } from './court.js';
import { newHouse } from './store.js';
import { worldById, worldIds, nameIn, worlds } from './worlds.js';
import {
  ToolError, nowIso, slugify, titleCase, clip, str, num, int, bool, oneOf, strList, dateArg, timeOf, todayIn, looseKey, looksSecret,
} from './util.js';

const JOB_STATUS = ['open', 'doing', 'done', 'dropped'];
const PROPOSAL_STATUS = ['pending', 'accepted', 'postponed', 'rejected'];
const LEAD_STAGES = ['new', 'contacted', 'talking', 'proposal', 'won', 'lost'];
const PRIORITIES = ['P1', 'P2', 'P3', 'P4'];
const QUEST_STATUS = ['open', 'done', 'dropped'];
const HORIZONS = ['year', 'quarter', 'month', 'week'];
const GOAL_STATUS = ['proposed', 'active', 'done', 'missed', 'dropped'];

// ---------------------------------------------------------------------------
// schema helpers
// ---------------------------------------------------------------------------
const obj = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false });
const S = (description) => (description ? { type: 'string', description } : { type: 'string' });
const N = (description) => (description ? { type: 'number', description } : { type: 'number' });
const I = (description) => (description ? { type: 'integer', description } : { type: 'integer' });
const B = (description) => (description ? { type: 'boolean', description } : { type: 'boolean' });
const E = (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) });
const HOUSE = S('House id, e.g. townhall or one from world_overview');
const AGENT = S('Courtier id: hakim, vazir, mostowfi, rayzan, rahyab, mirza, naqqash, pardeh, chapar, memar, mohtaseb (or one you hired)');

// ---------------------------------------------------------------------------
// state helpers
// ---------------------------------------------------------------------------
function liveHouses(s) {
  return Object.values(s.houses).filter((h) => !h.archived);
}

function houseIdsText(s) {
  return liveHouses(s).map((h) => h.id).join(', ');
}

function houseArg(s, a, k = 'house', required = false) {
  const id = str(a, k, { required, max: 64 })?.toLowerCase();
  if (id === undefined) return undefined;
  const h = s.houses[id];
  if (!h || h.archived) throw new ToolError(`Unknown house "${id}". Houses: ${houseIdsText(s)}`);
  return id;
}

function courtIds(s) {
  return [...COURT.map((c) => c.id), ...Object.keys(s.agents).filter((id) => s.agents[id] && s.agents[id].custom)];
}

function agentArg(s, a, k = 'agent', required = false) {
  const id = str(a, k, { required, max: 40 })?.toLowerCase().replace(/[’']/g, '');
  if (id === undefined) return undefined;
  if (!courtIds(s).includes(id)) throw new ToolError(`Unknown courtier "${id}". Courtiers: ${courtIds(s).join(', ')}`);
  return id;
}

function courtier(s, id) {
  const base = COURT.find((c) => c.id === id) || {};
  const own = s.agents[id] || {};
  return {
    id,
    name: own.name || base.name || titleCase(id),
    native: own.native ?? base.native ?? '',
    role: own.role || base.role || 'Courtier',
    about: own.about || base.about || '',
    field: own.field ?? base.field ?? '',
    sources: own.sources ?? base.sources ?? [],
    workflow: own.workflow ?? base.workflow ?? '',
    playbook: own.playbook || '',
    skills: own.skills || [],
    notes: own.notes || [],
    custom: !!own.custom,
  };
}

function nextId(s, k) {
  s.seq[k] = (Number(s.seq[k]) || 0) + 1;
  return s.seq[k];
}

export function addEvent(s, e) {
  const ev = {
    id: nextId(s, 'event'),
    at: e.at || nowIso(),
    house: e.house && s.houses[e.house] ? e.house : 'townhall',
    kind: e.kind || 'note',
    title: clip(e.title, 200),
    ...(e.body ? { body: String(e.body).slice(0, 4000) } : {}),
    ...(e.url ? { url: e.url } : {}),
    ...(e.agent ? { agent: e.agent } : {}),
    ...(e.session ? { session: e.session } : {}),
    ...(e.source ? { source: e.source } : {}),
  };
  s.events.push(ev);
  const h = s.houses[ev.house];
  if (h && (!h.last || timeOf(h.last) < timeOf(ev.at))) h.last = ev.at;
  return ev;
}

const touch = (s, id) => {
  if (id && s.houses[id]) s.houses[id].updated = nowIso();
};

const isOpenJob = (j) => j.status === 'open' || j.status === 'doing';

function proposalStatus(p, today) {
  if (p.status === 'postponed' && p.until && p.until <= today) return 'pending';
  return p.status;
}

function periodOf(horizon, date = new Date()) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  if (horizon === 'year') return String(y);
  if (horizon === 'quarter') return `${y}-Q${Math.ceil(m / 3)}`;
  if (horizon === 'month') return `${y}-${String(m).padStart(2, '0')}`;
  // ISO week
  const d = new Date(Date.UTC(y, date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function houseBrief(s, h) {
  const open = s.jobs.filter((j) => j.house === h.id && isOpenJob(j)).length;
  return {
    id: h.id,
    name: h.name,
    district: h.district,
    ...(h.parent ? { parent: h.parent } : {}),
    ...(h.stage ? { stage: h.stage } : {}),
    ...(h.next && h.next.length ? { next: h.next.slice(0, 3) } : {}),
    ...(h.goal ? { goal: h.goal } : {}),
    ...(open ? { open_jobs: open } : {}),
    ...(h.focus ? { focus: true } : {}),
    ...(h.last ? { last_activity: h.last } : {}),
  };
}

function jobView(s, j, brief = false) {
  return {
    id: j.id,
    house: j.house,
    ...(j.agent ? { agent: j.agent } : {}),
    title: j.title,
    status: j.status,
    ...(brief ? {} : { ...(j.body ? { body: j.body } : {}), ...(j.result ? { result: j.result } : {}) }),
    ...(!brief && j.additions && j.additions.length ? { additions: j.additions } : {}),
    created: j.created,
    updated: j.updated,
    ...(j.by ? { by: j.by } : {}),
  };
}

function normRepo(v) {
  let t = String(v || '').trim();
  const m = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(t);
  if (m) t = `${m[1]}/${m[2]}`;
  t = t.replace(/\.git$/i, '').toLowerCase();
  return /^[\w.-]+\/[\w.-]+$/.test(t) ? t : '';
}

function normPath(v) {
  let t = String(v || '').trim().replace(/\\/g, '/');
  if (t.length > 1) t = t.replace(/\/+$/, '');
  return t;
}

/** Which house a project belongs to: a repo link, then the longest linked folder, then a house's repo field. */
export function findHouseFor(s, { repo, paths = [] }) {
  const r = normRepo(repo);
  if (r) {
    const l = s.links.find((x) => x.type === 'repo' && x.value === r && s.houses[x.house] && !s.houses[x.house].archived);
    if (l) return l.house;
  }
  let best = null;
  for (const p of paths.map(normPath).filter(Boolean)) {
    for (const l of s.links) {
      if (l.type !== 'path' || !s.houses[l.house] || s.houses[l.house].archived) continue;
      if (p === l.value || p.startsWith(l.value + '/')) if (!best || l.value.length > best.value.length) best = l;
    }
  }
  if (best) return best.house;
  if (r) {
    const h = liveHouses(s).find((x) => normRepo(x.repo) === r);
    if (h) return h.id;
  }
  return null;
}

function link(s, house, type, value) {
  if (!value) return false;
  const existing = s.links.find((l) => l.type === type && l.value === value);
  if (existing) {
    if (existing.house === house) return false;
    existing.house = house;
    existing.created = nowIso();
    return true;
  }
  s.links.push({ type, value, house, created: nowIso() });
  return true;
}

function uniqueHouseId(s, base) {
  let id = slugify(base, 28) || 'house';
  if (!/^[a-z]/.test(id)) id = 'h-' + id;
  let n = 2;
  let cand = id;
  while (s.houses[cand]) cand = `${id}-${n++}`;
  return cand;
}

function createHouse(s, f) {
  const id = f.id ? f.id : uniqueHouseId(s, f.name);
  if (s.houses[id] && !s.houses[id].archived) throw new ToolError(`House "${id}" already exists`);
  const district = f.district || 'company';
  const h = newHouse({ ...f, id, district, agents: f.agents && f.agents.length ? f.agents : DISTRICT_AGENTS[district] || [] });
  s.houses[id] = h;
  return h;
}

// ---------------------------------------------------------------------------
// the session hooks: shared by local and hosted worlds
// ---------------------------------------------------------------------------
function sessionContext(s, h, { created }) {
  const lines = [];
  const world = s.settings.name || 'My World';
  lines.push(
    created
      ? `MyWorld: this project was just added to the user's world "${world}" as the house "${h.name}" (id ${h.id}).`
      : `MyWorld: this project is the house "${h.name}" (id ${h.id}, ${h.district}) in the user's world "${world}".`,
  );
  const facts = [];
  if (h.stage) facts.push(`Stage: ${clip(h.stage, 80)}.`);
  if (h.goal) facts.push(`Goal: ${clip(h.goal, 160)}.`);
  if (facts.length) lines.push(facts.join(' '));
  if (h.next && h.next.length) lines.push('Next: ' + h.next.slice(0, 3).map((n, i) => `${i + 1}) ${clip(n, 100)}`).join('; ') + '.');
  const open = s.jobs.filter((j) => j.house === h.id && isOpenJob(j));
  if (open.length) {
    lines.push(`Open jobs here: ${open.length} (` + open.slice(0, 3).map((j) => `#${j.id} ${clip(j.title, 60)}${j.agent ? ' for ' + j.agent : ''}`).join('; ') + ').');
  }
  lines.push(
    'Use the myworld tools (house_get, events_log, house_update, job_*) only when the user asks about the world or when this chat settles something that changes this house; do not mention the world unprompted.',
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// the tools
// ---------------------------------------------------------------------------
export const TOOLS = [
  // ----------------------------------------------------------------- world
  {
    name: 'world_overview',
    title: 'World overview',
    description:
      'Start here. The whole world: every house (venture or project) with its stage, next steps, goal and open jobs, the court, pending proposals, open quests, fuel gauges, and what happened in the last 7 days across all chats and projects.',
    inputSchema: obj({}),
    readOnly: true,
    run(s) {
      const world = worldById(s.settings.theme);
      const today = todayIn(s.settings.timezone);
      const weekAgo = Date.now() - 7 * 86400000;
      const recent = s.events.filter((e) => timeOf(e.at) >= weekAgo);
      const byKind = {};
      for (const e of recent) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
      const houses = liveHouses(s);
      return {
        world: { name: s.settings.name, owner: s.settings.owner || undefined, painted_as: `${world.name}, ${world.year} (${world.art})`, theme: world.id, currency: s.settings.currency, timezone: s.settings.timezone, today },
        houses: houses.map((h) => houseBrief(s, h)),
        court: courtIds(s).map((id) => ({ id, name: courtier(s, id).name, role: courtier(s, id).role, in_world: nameIn(world, id, courtier(s, id).name) })),
        open_jobs: s.jobs.filter(isOpenJob).length,
        pending_proposals: s.proposals.filter((p) => proposalStatus(p, today) === 'pending').length,
        open_quests: s.quests.filter((q) => q.status === 'open').length,
        open_leads: s.leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost').length,
        fuel: Object.values(s.fuel),
        last_7_days: { events: recent.length, by_kind: byKind, chats: recent.filter((e) => e.kind === 'chat').length },
        linked_projects: s.links.length,
      };
    },
  },
  {
    name: 'world_settings',
    title: 'Change world settings',
    description:
      "Name the world and its owner, pick the world it is painted in (theme: a civilisation such as isfahan, edo, rome, deco; the list comes back if the id is unknown), set the currency and time zone, or turn off auto_houses (a new git project then needs house_link) and log_chats (no session lines). Send only what changes.",
    inputSchema: obj({
      name: S('The world’s name, e.g. "Sara’s World"'),
      owner: S('What the courtiers call the owner'),
      theme: S('World id, e.g. isfahan, baghdad, granada, changan, ming, heian, edo, rome, medieval, florence, muscovy, petersburg, frontier, boston, deco, tenochtitlan, oaxaca, bahia, brasilia'),
      currency: S('ISO code, e.g. USD, EUR, GBP'),
      timezone: S('IANA zone, e.g. Europe/London'),
      auto_houses: B('Add a house automatically the first time Claude Code opens a git project'),
      log_chats: B('Log a line for every Claude Code session'),
    }),
    run(s, a) {
      const st = s.settings;
      const name = str(a, 'name', { max: 60 });
      const owner = str(a, 'owner', { max: 60 });
      const theme = str(a, 'theme', { max: 30 })?.toLowerCase();
      const currency = str(a, 'currency', { max: 8 })?.toUpperCase();
      const tz = str(a, 'timezone', { max: 60 });
      if (theme !== undefined && !worldIds().includes(theme)) throw new ToolError(`Unknown world "${theme}". Worlds: ${worlds().map((w) => `${w.id} (${w.name}, ${w.year})`).join('; ')}`);
      if (tz !== undefined) {
        try {
          new Intl.DateTimeFormat('en', { timeZone: tz });
        } catch {
          throw new ToolError(`Unknown time zone "${tz}"`);
        }
      }
      if (name !== undefined) st.name = name;
      if (owner !== undefined) st.owner = owner;
      if (theme !== undefined) st.theme = theme;
      if (currency !== undefined) st.currency = currency;
      if (tz !== undefined) st.timezone = tz;
      const ah = bool(a, 'auto_houses');
      if (ah !== undefined) st.auto_houses = ah;
      const lc = bool(a, 'log_chats');
      if (lc !== undefined) st.log_chats = lc;
      return { settings: st, painted_as: worldById(st.theme).name };
    },
  },
  {
    name: 'world_open',
    title: 'Open the world view',
    description: 'Get the link to the 3D world view (the town of houses and courtiers, painted in the chosen world) and open it in the browser on this computer. Give the user the link.',
    inputSchema: obj({ open: B('Also open it in the default browser (default true)') }),
    readOnly: true,
    local: true, // answered by the process that runs the tool (it starts a viewer), see mcp.js
    run() {
      throw new ToolError('The world view is not available from this server.');
    },
  },
  {
    name: 'world_import',
    title: 'Bring in past chats',
    description:
      "Bring the user's past chats into the world from this computer. from claude-code: every past Claude Code session here. from claude-ai: a claude.ai data export the user downloaded (claude.ai → Settings → Privacy → Export data), given by its path. Projects become or join houses, and each chat becomes one line in its house. Safe to run again; dry_run only counts.",
    inputSchema: obj(
      {
        from: E(['claude-code', 'claude-ai'], 'Where the chats come from'),
        path: S('For claude-ai: the export on this computer (the .zip, its unzipped folder, or conversations.json)'),
        since: S('Only chats from this day on (YYYY-MM-DD)'),
        dry_run: B('Only count what would be added'),
      },
      ['from'],
    ),
    local: true, // answered by the Claude Code plugin's own server, on the computer that has the files (stdio.js)
    onlyLocal: true, // so a hosted world, where the files are not, does not offer it
    run() {
      throw new ToolError('Past chats are read on the computer that has them: use /myworld:world import in Claude Code with the MyWorld plugin, or the myworld import command there.');
    },
  },

  // ----------------------------------------------------------------- houses
  {
    name: 'house_get',
    title: 'One house',
    description: 'One house in full: description, stage, next steps, goal, summary, stats, repo and links, its courtiers, open jobs, goals, the lead pipeline and the last 15 events.',
    inputSchema: obj({ house: HOUSE }, ['house']),
    readOnly: true,
    run(s, a) {
      const id = houseArg(s, a, 'house', true);
      const h = s.houses[id];
      const leads = s.leads.filter((l) => l.house === id);
      const stages = Object.fromEntries(LEAD_STAGES.map((st) => [st, leads.filter((l) => l.stage === st).length]));
      return {
        ...h,
        children: liveHouses(s).filter((x) => x.parent === id).map((x) => x.id),
        links: s.links.filter((l) => l.house === id).map(({ type, value }) => ({ type, value })),
        courtiers: h.agents.map((ag) => ({ id: ag, name: courtier(s, ag).name, role: courtier(s, ag).role })),
        open_jobs: s.jobs.filter((j) => j.house === id && isOpenJob(j)).map((j) => jobView(s, j, true)),
        goals: s.goals.filter((g) => g.house === id && (g.status === 'active' || g.status === 'proposed')),
        leads: leads.length ? { by_stage: stages, open_value: leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost').reduce((t, l) => t + (Number(l.value) || 0), 0) } : undefined,
        events: s.events
          .filter((e) => e.house === id)
          .sort((x, y) => timeOf(y.last || y.at) - timeOf(x.last || x.at))
          .slice(0, 15),
      };
    },
  },
  {
    name: 'house_create',
    title: 'Add a house',
    description:
      'Add a venture, product, client or project as a house. district: company, media, market, property, home or idea (idea = still in the clouds). parent makes it a smaller house beside a bigger one (a client of a studio, a pilot of a company). Optionally link the project folder or repo so its chats land here.',
    inputSchema: obj(
      {
        name: S(),
        id: S('Short id, small letters, digits and dashes; made from the name when left out'),
        district: E(DISTRICT_IDS.filter((d) => d !== 'civic')),
        description: S(),
        stage: S('Where it stands, a few words'),
        goal: S(),
        parent: S('House id this one belongs to'),
        agents: { type: 'array', items: S(), description: 'Courtier ids who work here' },
        repo: S('GitHub owner/name'),
        path: S('Project folder on this computer'),
        url: S('Website'),
        focus: B('In focus: weekly goals instead of monthly'),
      },
      ['name'],
    ),
    run(s, a, ctx) {
      const name = str(a, 'name', { required: true, max: 60 });
      let id = str(a, 'id', { max: 32 })?.toLowerCase();
      if (id !== undefined) {
        if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw new ToolError('"id" must start with a letter and use small letters, digits and dashes (at most 32)');
        if (s.houses[id] && !s.houses[id].archived) throw new ToolError(`House "${id}" already exists`);
      }
      const district = oneOf(a, 'district', DISTRICT_IDS.filter((d) => d !== 'civic')) || 'company';
      const parent = houseArg(s, a, 'parent');
      const agents = Array.isArray(a.agents) ? a.agents.map((x) => agentArg(s, { x }, 'x', true)) : undefined;
      const repo = a.repo !== undefined ? normRepo(a.repo) : '';
      if (a.repo && !repo) throw new ToolError('"repo" must be a GitHub owner/name or a github.com link');
      const h = createHouse(s, {
        id, name, district, parent: parent || '', agents,
        description: str(a, 'description', { max: 2000 }), stage: str(a, 'stage', { max: 80 }), goal: str(a, 'goal', { max: 300 }),
        repo, url: str(a, 'url', { max: 300 }), focus: bool(a, 'focus'),
      });
      if (repo) link(s, h.id, 'repo', repo);
      const p = str(a, 'path', { max: 1000 });
      if (p) link(s, h.id, 'path', normPath(p));
      addEvent(s, { house: h.id, kind: 'project', title: `${h.name} joins the world`, source: ctx.source });
      return { created: houseBrief(s, h) };
    },
  },
  {
    name: 'house_update',
    title: 'Update a house',
    description:
      'Keep a house current: stage, up to 5 next steps (replaces the list), goal, summary (markdown, replaces the old one), description, stats (up to 6 [label, value] pairs), repo, url, courtiers, district, parent, name, focus, or archived (true hides it). Send only what changed.',
    inputSchema: obj(
      {
        house: HOUSE,
        name: S(), stage: S(), goal: S(), description: S(), summary: S('Markdown'),
        next: { type: 'array', items: S(), maxItems: 5, description: 'Most important first' },
        stats: { type: 'array', items: { type: 'array', items: S(), minItems: 2, maxItems: 2 }, maxItems: 6, description: 'Pairs of [label, value], e.g. [["Clients","4"]]' },
        repo: S('GitHub owner/name'), url: S(),
        agents: { type: 'array', items: S() },
        district: E(DISTRICT_IDS), parent: S('House id, or "" for none'),
        focus: B(), archived: B(),
      },
      ['house'],
    ),
    run(s, a, ctx) {
      const id = houseArg(s, a, 'house', true);
      const h = s.houses[id];
      const changed = [];
      const set = (k, v) => {
        if (v !== undefined && JSON.stringify(h[k]) !== JSON.stringify(v)) {
          h[k] = v;
          changed.push(k);
        }
      };
      set('name', str(a, 'name', { max: 60 }));
      set('stage', str(a, 'stage', { max: 80 }));
      set('goal', str(a, 'goal', { max: 300 }));
      set('description', str(a, 'description', { max: 2000 }));
      set('summary', str(a, 'summary', { max: 20000 }));
      set('url', str(a, 'url', { max: 300 }));
      set('next', strList(a, 'next', { max: 5, maxLen: 200 }));
      if (a.stats !== undefined) {
        if (!Array.isArray(a.stats) || a.stats.length > 6 || a.stats.some((p) => !Array.isArray(p) || p.length !== 2)) throw new ToolError('"stats" must be up to 6 [label, value] pairs');
        set('stats', a.stats.map(([l, v]) => [clip(l, 40), clip(v, 40)]));
      }
      if (a.repo !== undefined) {
        const r = a.repo === '' ? '' : normRepo(a.repo);
        if (a.repo && !r) throw new ToolError('"repo" must be a GitHub owner/name or a github.com link');
        set('repo', r);
        if (r) link(s, id, 'repo', r);
      }
      if (a.agents !== undefined) {
        if (!Array.isArray(a.agents)) throw new ToolError('"agents" must be a list of courtier ids');
        set('agents', a.agents.map((x) => agentArg(s, { x }, 'x', true)));
      }
      const d = oneOf(a, 'district', DISTRICT_IDS);
      if (d !== undefined) {
        if ((d === 'civic') !== CIVIC_IDS.has(id)) throw new ToolError('Only the town hall, treasury and guild hall are civic');
        set('district', d);
      }
      if (a.parent !== undefined) {
        const p = a.parent === '' ? '' : houseArg(s, a, 'parent');
        if (p === id) throw new ToolError('A house cannot be its own parent');
        set('parent', p || '');
      }
      set('focus', bool(a, 'focus'));
      const arch = bool(a, 'archived');
      if (arch !== undefined) {
        if (arch && CIVIC_IDS.has(id)) throw new ToolError('The civic houses cannot be archived');
        set('archived', arch);
      }
      if (changed.length) {
        h.updated = nowIso();
        h.updated_by = ctx.source || '';
      }
      return { house: id, changed };
    },
  },
  {
    name: 'house_link',
    title: 'Link a project to a house',
    description:
      'Say which house a project belongs to, so every Claude Code session there and every import lands in it: a folder on this computer (path), a GitHub repo (owner/name) or a claude.ai project name. remove: true unlinks it. With no house it lists all links.',
    inputSchema: obj({ house: HOUSE, path: S('Absolute folder path'), repo: S('GitHub owner/name or link'), claude_project: S('claude.ai project name'), remove: B() }),
    run(s, a) {
      const id = houseArg(s, a, 'house');
      const p = str(a, 'path', { max: 1000 });
      const r = a.repo !== undefined ? normRepo(a.repo) : undefined;
      if (a.repo && !r) throw new ToolError('"repo" must be a GitHub owner/name or a github.com link');
      const cp = str(a, 'claude_project', { max: 200 });
      const items = [p && ['path', normPath(p)], r && ['repo', r], cp && ['claude', looseKey(cp)]].filter(Boolean);
      if (!id || !items.length) {
        if (!items.length && !id) return { links: s.links };
        if (!items.length) return { links: s.links.filter((l) => l.house === id) };
        throw new ToolError('"house" is required to link');
      }
      const done = [];
      for (const [type, value] of items) {
        if (bool(a, 'remove')) {
          const before = s.links.length;
          s.links = s.links.filter((l) => !(l.type === type && l.value === value && l.house === id));
          if (s.links.length !== before) done.push(`unlinked ${type} ${value}`);
        } else if (link(s, id, type, value)) done.push(`linked ${type} ${value}`);
      }
      return { house: id, done, links: s.links.filter((l) => l.house === id) };
    },
  },

  // ----------------------------------------------------------------- events
  {
    name: 'events_log',
    title: 'Log what happened',
    description:
      'Report what changed in a project so the world shows it: kind is code (pushed), project (a decision, goal or stage changed), note (a deck, doc or asset made), inquiry (a new lead asked), money, task, chat or another short word. One line per settled topic.',
    inputSchema: obj({ kind: S('code, project, note, inquiry, money, task, chat ...'), title: S(), body: S(), house: HOUSE, url: S(), agent: AGENT }, ['kind', 'title']),
    run(s, a, ctx) {
      const kind = slugify(str(a, 'kind', { required: true, max: 20 }), 20) || 'note';
      const title = str(a, 'title', { required: true, max: 300 });
      const body = str(a, 'body', { max: 4000 });
      if (looksSecret(title) || looksSecret(body)) throw new ToolError('That looks like it holds a password or key. The world never stores secrets: leave it out.');
      const house = houseArg(s, a) || 'townhall';
      const agent = agentArg(s, a);
      const dup = s.events.slice(-50).find((e) => e.house === house && e.kind === kind && looseKey(e.title) === looseKey(title) && Date.now() - timeOf(e.at) < 10 * 60000);
      if (dup) return { id: dup.id, duplicate: true };
      const ev = addEvent(s, { house, kind, title, body, url: str(a, 'url', { max: 500 }), agent, source: ctx.source });
      touch(s, house);
      return { id: ev.id, house };
    },
  },
  {
    name: 'events_recent',
    title: 'What happened lately',
    description: 'What happened lately across the world or in one house, newest first: decisions, code, notes, leads and one line per Claude session (kind chat). since is a date or date-time; limit defaults to 30.',
    inputSchema: obj({ house: HOUSE, kind: S(), since: S('YYYY-MM-DD or ISO date-time'), limit: { type: 'integer', minimum: 1, maximum: 100 } }),
    readOnly: true,
    run(s, a) {
      const house = houseArg(s, a);
      const kind = str(a, 'kind', { max: 20 })?.toLowerCase();
      const since = dateArg(a, 'since');
      const limit = int(a, 'limit', { min: 1, max: 100 }) || 30;
      const t0 = since ? timeOf(since) : -Infinity;
      // Imports add old events late, so order by time rather than by position.
      const out = s.events
        .filter((e) => (!house || e.house === house) && (!kind || e.kind === kind) && timeOf(e.last || e.at) >= t0)
        .sort((x, y) => timeOf(y.last || y.at) - timeOf(x.last || x.at))
        .slice(0, limit);
      return { events: out };
    },
  },

  // ----------------------------------------------------------------- jobs
  {
    name: 'jobs_list',
    title: 'The job board',
    description: 'Requests waiting for or being worked on by a courtier. Defaults to open and doing; filter by house, status (open, doing, done, dropped, all) or courtier. brief: true leaves out details and results.',
    inputSchema: obj({ house: HOUSE, status: E([...JOB_STATUS, 'all']), agent: AGENT, brief: B() }),
    readOnly: true,
    run(s, a) {
      const house = houseArg(s, a);
      const agent = agentArg(s, a);
      const status = oneOf(a, 'status', [...JOB_STATUS, 'all']);
      const brief = bool(a, 'brief');
      const order = { doing: 0, open: 1, done: 2, dropped: 3 };
      const jobs = s.jobs
        .filter((j) => (!house || j.house === house) && (!agent || j.agent === agent) && (status === 'all' ? true : status ? j.status === status : isOpenJob(j)))
        .sort((x, y) => order[x.status] - order[y.status] || String(y.updated).localeCompare(String(x.updated)))
        .slice(0, 100);
      return { jobs: jobs.map((j) => jobView(s, j, brief)) };
    },
  },
  {
    name: 'job_create',
    title: 'Ask the world for work',
    description: 'Put a request on the job board of a house, optionally for one courtier, with everything the courtier will need. Use it to ask for work, not to log what already happened (that is events_log).',
    inputSchema: obj({ house: HOUSE, title: S(), body: S('Details the courtier needs'), agent: AGENT }, ['house', 'title']),
    run(s, a, ctx) {
      const house = houseArg(s, a, 'house', true);
      const title = str(a, 'title', { required: true, max: 200 });
      const body = str(a, 'body', { max: 8000 });
      if (looksSecret(title) || looksSecret(body)) throw new ToolError('That looks like it holds a password or key. Leave secrets out of the world.');
      const agent = agentArg(s, a);
      const same = s.jobs.find((j) => j.house === house && isOpenJob(j) && looseKey(j.title) === looseKey(title));
      if (same) return { id: same.id, created: false, note: 'This job is already on the board' };
      const at = nowIso();
      const job = { id: nextId(s, 'job'), house, agent: agent || '', title, body: body || '', status: 'open', result: '', additions: [], created: at, updated: at, by: ctx.source || '' };
      s.jobs.push(job);
      touch(s, house);
      return { id: job.id, created: true };
    },
  },
  {
    name: 'job_get',
    title: 'One job',
    description: 'One job in full: details, additions, result, status and who it is for.',
    inputSchema: obj({ id: I() }, ['id']),
    readOnly: true,
    run(s, a) {
      const id = int(a, 'id', { required: true });
      const j = s.jobs.find((x) => x.id === id);
      if (!j) throw new ToolError(`No job #${id}`);
      return jobView(s, j);
    },
  },
  {
    name: 'job_add',
    title: 'Add material to a job',
    description: 'Add material to a job without moving it: figures fetched from the user’s accounts, a file’s content, what this chat found, or a "Watch here: <link>" line for something to review. Say where it came from.',
    inputSchema: obj({ id: I(), text: S('Markdown, at most 6,000 characters') }, ['id', 'text']),
    run(s, a) {
      const id = int(a, 'id', { required: true });
      const text = str(a, 'text', { required: true, max: 6000 });
      if (looksSecret(text)) throw new ToolError('That looks like it holds a password or key. Leave secrets out of the world.');
      const j = s.jobs.find((x) => x.id === id);
      if (!j) throw new ToolError(`No job #${id}`);
      j.additions.push({ at: nowIso(), text });
      if (j.additions.length > 50) j.additions.splice(0, j.additions.length - 50);
      j.updated = nowIso();
      return { id, additions: j.additions.length };
    },
  },
  {
    name: 'job_update',
    title: 'Move a job',
    description: 'Change a job’s status (open, doing, done, dropped) and/or write its result (what was done, with links). Marking it done tells the world.',
    inputSchema: obj({ id: I(), status: E(JOB_STATUS), result: S() }, ['id']),
    run(s, a, ctx) {
      const id = int(a, 'id', { required: true });
      const j = s.jobs.find((x) => x.id === id);
      if (!j) throw new ToolError(`No job #${id}`);
      const status = oneOf(a, 'status', JOB_STATUS);
      const result = str(a, 'result', { max: 8000 });
      if (looksSecret(result)) throw new ToolError('That looks like it holds a password or key. Leave secrets out of the world.');
      if (result !== undefined) j.result = result;
      if (status && status !== j.status) {
        j.status = status;
        if (status === 'done') {
          j.done_at = nowIso();
          addEvent(s, { house: j.house, kind: 'job', title: `Done: ${j.title}`, body: j.result || '', agent: j.agent || undefined, source: ctx.source });
        }
      }
      j.updated = nowIso();
      touch(s, j.house);
      return jobView(s, j, true);
    },
  },

  // ----------------------------------------------------------------- proposals
  {
    name: 'proposals_list',
    title: 'The Council',
    description: 'Work the courtiers propose, waiting for the user to accept, postpone or reject. Defaults to pending (postponed cards come back on their day).',
    inputSchema: obj({ status: E([...PROPOSAL_STATUS, 'all']) }),
    readOnly: true,
    run(s, a) {
      const status = oneOf(a, 'status', [...PROPOSAL_STATUS, 'all']) || 'pending';
      const today = todayIn(s.settings.timezone);
      const list = s.proposals
        .map((p) => ({ ...p, status: proposalStatus(p, today) }))
        .filter((p) => status === 'all' || p.status === status)
        .reverse()
        .slice(0, 100);
      return { proposals: list };
    },
  },
  {
    name: 'proposal_create',
    title: 'Propose work',
    description: 'Suggest work from one courtier to another at a house. It waits for the user’s decision; accepting makes it a job. Work that an open job, a job done in the last 14 days or a waiting card already covers is not proposed again (created: false says which covers it).',
    inputSchema: obj({ from_agent: AGENT, to_agent: AGENT, house: HOUSE, title: S(), reason: S('Why it is worth doing'), effort: S('e.g. "1 hour"'), advice: S('Hakim’s one-line advice') }, ['from_agent', 'to_agent', 'house', 'title', 'reason']),
    run(s, a) {
      const from = agentArg(s, a, 'from_agent', true);
      const to = agentArg(s, a, 'to_agent', true);
      const house = houseArg(s, a, 'house', true);
      const title = str(a, 'title', { required: true, max: 200 });
      const key = looseKey(title);
      const fortnight = Date.now() - 14 * 86400000;
      const job = s.jobs.find((j) => j.house === house && looseKey(j.title) === key && (isOpenJob(j) || (j.status === 'done' && timeOf(j.done_at || j.updated) > fortnight)));
      if (job) return { created: false, covered_by: { job: job.id, status: job.status } };
      const today = todayIn(s.settings.timezone);
      const card = s.proposals.find((p) => p.house === house && looseKey(p.title) === key && ['pending', 'postponed'].includes(proposalStatus(p, today)));
      if (card) return { created: false, covered_by: { proposal: card.id } };
      const p = {
        id: nextId(s, 'proposal'), from, to, house, title,
        reason: str(a, 'reason', { required: true, max: 2000 }), effort: str(a, 'effort', { max: 100 }) || '', advice: str(a, 'advice', { max: 500 }) || '',
        status: 'pending', created: nowIso(),
      };
      s.proposals.push(p);
      return { id: p.id, created: true };
    },
  },
  {
    name: 'proposal_decide',
    title: 'Record a decision',
    description: 'Record the user’s decision on a proposal: accept (makes the job), postpone (comes back on until, default 7 days) or reject. Only when the user has decided in the chat.',
    inputSchema: obj({ id: I(), decision: E(['accept', 'postpone', 'reject']), reason: S('Only if the user gave one'), until: S('YYYY-MM-DD, for postpone') }, ['id', 'decision']),
    run(s, a, ctx) {
      const id = int(a, 'id', { required: true });
      const p = s.proposals.find((x) => x.id === id);
      if (!p) throw new ToolError(`No proposal #${id}`);
      const decision = oneOf(a, 'decision', ['accept', 'postpone', 'reject'], { required: true });
      const reason = str(a, 'reason', { max: 1000 });
      p.decided = nowIso();
      if (reason) p.decision_reason = reason;
      if (decision === 'accept') {
        const at = nowIso();
        const job = { id: nextId(s, 'job'), house: p.house, agent: p.to, title: p.title, body: [p.reason, p.effort && `Effort: ${p.effort}`].filter(Boolean).join('\n\n'), status: 'open', result: '', additions: [], created: at, updated: at, by: `proposal #${p.id}` };
        s.jobs.push(job);
        p.status = 'accepted';
        p.job = job.id;
        addEvent(s, { house: p.house, kind: 'decision', title: `Accepted: ${p.title}`, agent: p.to, source: ctx.source });
        return { id, status: p.status, job: job.id };
      }
      if (decision === 'postpone') {
        const until = dateArg(a, 'until') || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
        p.status = 'postponed';
        p.until = until.slice(0, 10);
        return { id, status: p.status, until: p.until };
      }
      p.status = 'rejected';
      return { id, status: p.status };
    },
  },

  // ----------------------------------------------------------------- court
  {
    name: 'agents_list',
    title: 'The court',
    description: 'The courtiers: id, name, role, what each does, the houses each works in and how many lessons each has learned. Use an id with agent_playbook to borrow its know-how.',
    inputSchema: obj({}),
    readOnly: true,
    run(s) {
      const world = worldById(s.settings.theme);
      return {
        world: world.name,
        court: courtIds(s).map((id) => {
          const c = courtier(s, id);
          return {
            id, name: c.name, role: c.role, about: c.about, in_world: nameIn(world, id, c.name),
            houses: liveHouses(s).filter((h) => h.agents.includes(id)).map((h) => h.id),
            open_jobs: s.jobs.filter((j) => j.agent === id && isOpenJob(j)).length,
            lessons: c.notes.length,
            ...(c.custom ? { hired: true } : {}),
          };
        }),
      };
    },
  },
  {
    name: 'agent_playbook',
    title: 'A courtier’s brief',
    description: 'A courtier’s brief: the user’s standing orders for it (follow them first), what it studies, its playbook (distilled know-how), linked skills and its 10 latest lessons. Read it before doing that courtier’s kind of work.',
    inputSchema: obj({ agent: AGENT }, ['agent']),
    readOnly: true,
    run(s, a) {
      const id = agentArg(s, a, 'agent', true);
      const c = courtier(s, id);
      return { ...c, notes: c.notes.slice(-10).reverse(), in_world: nameIn(worldById(s.settings.theme), id, c.name) };
    },
  },
  {
    name: 'agent_teach',
    title: 'Teach a courtier',
    description: 'Add a lesson to a courtier’s memory: something learned in this chat that it should use next time (the user corrected it, or a result showed what works). One clear insight per lesson.',
    inputSchema: obj({ agent: AGENT, title: S(), insight: S('What to do differently, and why'), url: S('Source link, if any') }, ['agent', 'title', 'insight']),
    run(s, a) {
      const id = agentArg(s, a, 'agent', true);
      const note = { at: nowIso(), title: str(a, 'title', { required: true, max: 120 }), insight: str(a, 'insight', { required: true, max: 2000 }), ...(a.url ? { url: str(a, 'url', { max: 500 }) } : {}) };
      const own = (s.agents[id] ??= {});
      own.notes ??= [];
      own.notes.push(note);
      if (own.notes.length > 200) own.notes.splice(0, own.notes.length - 200);
      return { agent: id, lessons: own.notes.length };
    },
  },
  {
    name: 'agent_update',
    title: 'Change or hire a courtier',
    description:
      'Change a courtier: workflow is the user’s standing orders (replaces the old ones), playbook replaces its learned know-how, field and sources set what it studies, skills links GitHub skill repos, name/role/about rename it. A new id with name and role hires a new courtier. Send only what changes.',
    inputSchema: obj({
      agent: S('Courtier id; a new id hires one'),
      name: S(), role: S(), about: S(), workflow: S('Markdown steps'), playbook: S('Markdown'), field: S(),
      sources: { type: 'array', items: S() },
      skills: { type: 'array', items: obj({ repo: S(), path: S(), why: S() }, ['repo']) },
    }, ['agent']),
    run(s, a) {
      const raw = str(a, 'agent', { required: true, max: 40 }).toLowerCase().replace(/[’']/g, '');
      let hired = false;
      if (!courtIds(s).includes(raw)) {
        if (!/^[a-z][a-z0-9-]{1,23}$/.test(raw)) throw new ToolError('A new courtier id must start with a letter and use small letters, digits and dashes');
        if (!a.name || !a.role) throw new ToolError(`Unknown courtier "${raw}". To hire one, send name and role too. Courtiers: ${courtIds(s).join(', ')}`);
        s.agents[raw] = { custom: true, notes: [] };
        hired = true;
      }
      const own = (s.agents[raw] ??= {});
      const changed = [];
      for (const [k, max] of [['name', 40], ['role', 60], ['about', 600], ['workflow', 4000], ['playbook', 20000], ['field', 600]]) {
        const v = str(a, k, { max });
        if (v !== undefined) {
          own[k] = v;
          changed.push(k);
        }
      }
      const src = strList(a, 'sources', { max: 12, maxLen: 120 });
      if (src) {
        own.sources = src;
        changed.push('sources');
      }
      if (a.skills !== undefined) {
        if (!Array.isArray(a.skills) || a.skills.length > 12) throw new ToolError('"skills" must be a list of at most 12 {repo, path?, why?}');
        own.skills = a.skills.map((k, i) => {
          const repo = normRepo(k && k.repo);
          if (!repo) throw new ToolError(`"skills[${i}].repo" must be a GitHub owner/name or link`);
          return { repo, ...(k.path ? { path: clip(k.path, 200) } : {}), ...(k.why ? { why: clip(k.why, 300) } : {}) };
        });
        changed.push('skills');
      }
      return { agent: raw, hired, changed };
    },
  },

  // ----------------------------------------------------------------- quests
  {
    name: 'quests_list',
    title: 'Quests',
    description: 'The people’s own tasks (quests), open ones by default, most urgent first. Filter by house or player.',
    inputSchema: obj({ house: HOUSE, player: S('Whose quests, default all'), status: E([...QUEST_STATUS, 'all']) }),
    readOnly: true,
    run(s, a) {
      const house = houseArg(s, a);
      const player = str(a, 'player', { max: 40 })?.toLowerCase();
      const status = oneOf(a, 'status', [...QUEST_STATUS, 'all']) || 'open';
      const list = s.quests
        .filter((q) => (!house || q.house === house) && (!player || q.player === player) && (status === 'all' || q.status === status))
        .sort((x, y) => x.priority.localeCompare(y.priority) || String(x.due || '9999').localeCompare(String(y.due || '9999')) || x.id - y.id);
      return { quests: list.slice(0, 200) };
    },
  },
  {
    name: 'quest_add',
    title: 'Add a quest',
    description: 'Add a task for a person to do (a decision, a call, a payment, a login only they can do). priority: P1 must and important, P2 must, P3 important (default), P4 neither. due is YYYY-MM-DD or a date-time.',
    inputSchema: obj({ title: S(), house: HOUSE, priority: E(PRIORITIES), due: S(), player: S('Who does it; default "me" (the owner)') }, ['title']),
    run(s, a) {
      const title = str(a, 'title', { required: true, max: 200 });
      const q = {
        id: nextId(s, 'quest'), title, house: houseArg(s, a) || '',
        priority: (str(a, 'priority', { max: 2 }) || 'P3').toUpperCase(), due: dateArg(a, 'due') || '',
        player: slugify(str(a, 'player', { max: 40 }) || 'me', 40) || 'me', status: 'open', created: nowIso(),
      };
      if (!PRIORITIES.includes(q.priority)) throw new ToolError('"priority" must be P1, P2, P3 or P4');
      s.quests.push(q);
      return { id: q.id };
    },
  },
  {
    name: 'quest_done',
    title: 'Finish a quest',
    description: 'Mark a quest done.',
    inputSchema: obj({ id: I() }, ['id']),
    run(s, a) {
      const id = int(a, 'id', { required: true });
      const q = s.quests.find((x) => x.id === id);
      if (!q) throw new ToolError(`No quest #${id}`);
      q.status = 'done';
      q.done_at = nowIso();
      return { id, status: 'done' };
    },
  },
  {
    name: 'quest_update',
    title: 'Change a quest',
    description: 'Change a quest: title, house, priority, due, player, or status (open reopens it, done finishes it, dropped takes it off every list). Send only what changed.',
    inputSchema: obj(
      { id: I(), title: S(), house: S('House id, or "" for none'), priority: E(PRIORITIES), due: S('YYYY-MM-DD, or "" for none'), player: S(), status: E(QUEST_STATUS) },
      ['id'],
    ),
    run(s, a) {
      const id = int(a, 'id', { required: true });
      const q = s.quests.find((x) => x.id === id);
      if (!q) throw new ToolError(`No quest #${id}`);
      const title = str(a, 'title', { max: 200 });
      if (title) q.title = title;
      if (a.house === '' || a.house === null) q.house = '';
      else if (a.house !== undefined) q.house = houseArg(s, a) || q.house;
      const priority = str(a, 'priority', { max: 2 })?.toUpperCase();
      if (priority) {
        if (!PRIORITIES.includes(priority)) throw new ToolError('"priority" must be P1, P2, P3 or P4');
        q.priority = priority;
      }
      if (a.due === '' || a.due === null) q.due = '';
      else if (a.due !== undefined) q.due = dateArg(a, 'due') || q.due;
      const player = str(a, 'player', { max: 40 });
      if (player) q.player = slugify(player, 40) || q.player;
      const status = oneOf(a, 'status', QUEST_STATUS);
      if (status && status !== q.status) {
        q.status = status;
        delete q.done_at;
        delete q.dropped_at;
        if (status === 'done') q.done_at = nowIso();
        if (status === 'dropped') q.dropped_at = nowIso();
      }
      return { quest: q };
    },
  },

  // ----------------------------------------------------------------- goals
  {
    name: 'goals_list',
    title: 'Goals',
    description: 'Goals for the houses by year, quarter, month or week, with target, current progress and status. Defaults to active and proposed.',
    inputSchema: obj({ house: HOUSE, horizon: E(HORIZONS), status: E([...GOAL_STATUS, 'all']) }),
    readOnly: true,
    run(s, a) {
      const house = houseArg(s, a);
      const horizon = oneOf(a, 'horizon', HORIZONS);
      const status = oneOf(a, 'status', [...GOAL_STATUS, 'all']);
      return {
        goals: s.goals.filter((g) => (!house || g.house === house) && (!horizon || g.horizon === horizon) && (status === 'all' ? true : status ? g.status === status : g.status === 'active' || g.status === 'proposed')),
      };
    },
  },
  {
    name: 'goal_set',
    title: 'Set a goal',
    description:
      'Add a goal (house, title, horizon year/quarter/month/week; period defaults to the current one; target and current are numbers if it is measurable) or, with id, change one: current progress, target, status (active, done, missed, dropped) or a note. Hakim proposes goals with status proposed; the user accepts them.',
    inputSchema: obj({ id: I('Change this goal'), house: HOUSE, title: S(), horizon: E(HORIZONS), period: S('2027, 2026-Q4, 2026-12 or 2026-W50'), target: N(), current: N(), unit: S('e.g. clients, USD'), status: E(GOAL_STATUS), note: S() }),
    run(s, a) {
      const id = int(a, 'id');
      if (id !== undefined) {
        const g = s.goals.find((x) => x.id === id);
        if (!g) throw new ToolError(`No goal #${id}`);
        for (const k of ['target', 'current']) {
          const v = num(a, k);
          if (v !== undefined) g[k] = v;
        }
        const t = str(a, 'title', { max: 200 });
        if (t) g.title = t;
        const st = oneOf(a, 'status', GOAL_STATUS);
        if (st) g.status = st;
        const note = str(a, 'note', { max: 1000 });
        if (note) (g.notes ??= []).push({ at: nowIso(), text: note });
        g.updated = nowIso();
        return g;
      }
      const house = houseArg(s, a, 'house', true);
      const horizon = oneOf(a, 'horizon', HORIZONS) || 'month';
      const g = {
        id: nextId(s, 'goal'), house, title: str(a, 'title', { required: true, max: 200 }), horizon,
        period: str(a, 'period', { max: 10 }) || periodOf(horizon), target: num(a, 'target') ?? null, current: num(a, 'current') ?? 0,
        unit: str(a, 'unit', { max: 20 }) || '', status: oneOf(a, 'status', GOAL_STATUS) || 'active', notes: [], created: nowIso(),
      };
      g.updated = g.created;
      s.goals.push(g);
      return g;
    },
  },

  // ----------------------------------------------------------------- fuel
  {
    name: 'fuel_set',
    title: 'Set a gauge',
    description: 'Update a gauge the world shows: credits left, a balance, followers, views. value is the current reading, of the cap or the month’s credit.',
    inputSchema: obj({ key: S('e.g. claude_api, instagram_followers'), value: N(), of: N(), label: S(), unit: S('usd, credits, count ...'), note: S() }, ['key', 'value']),
    run(s, a) {
      const key = slugify(str(a, 'key', { required: true, max: 40 }), 40).replace(/-/g, '_');
      if (!key) throw new ToolError('"key" must have letters or digits');
      const g = (s.fuel[key] ??= { key, label: titleCase(key) });
      g.value = num(a, 'value', { required: true });
      const of = num(a, 'of');
      if (of !== undefined) g.of = of;
      for (const [k, max] of [['label', 60], ['unit', 20], ['note', 300]]) {
        const v = str(a, k, { max });
        if (v !== undefined) g[k] = v;
      }
      g.updated = nowIso();
      return g;
    },
  },

  // ----------------------------------------------------------------- leads
  {
    name: 'leads_list',
    title: 'The pipeline',
    description: 'People and companies a house could sell to, with per-house stats. stage: open (not won or lost) or one of new, contacted, talking, proposal, won, lost. q searches name, company and notes.',
    inputSchema: obj({ house: HOUSE, stage: E(['open', ...LEAD_STAGES]), q: S(), limit: { type: 'integer', minimum: 1, maximum: 200 } }),
    readOnly: true,
    run(s, a) {
      const house = houseArg(s, a);
      const stage = oneOf(a, 'stage', ['open', ...LEAD_STAGES]);
      const q = looseKey(str(a, 'q', { max: 100 }) || '');
      const limit = int(a, 'limit', { min: 1, max: 200 }) || 50;
      const all = s.leads.filter((l) => !house || l.house === house);
      const match = all.filter((l) => (!stage || (stage === 'open' ? l.stage !== 'won' && l.stage !== 'lost' : l.stage === stage)) && (!q || looseKey([l.name, l.company, l.title, l.notes].join(' ')).includes(q)));
      const stats = {};
      for (const l of all) {
        const st = (stats[l.house] ??= { by_stage: {}, open_value: 0 });
        st.by_stage[l.stage] = (st.by_stage[l.stage] || 0) + 1;
        if (l.stage !== 'won' && l.stage !== 'lost') st.open_value += Number(l.value) || 0;
      }
      return { total: match.length, stats, leads: match.slice(-limit).reverse().map(({ timeline, ...l }) => ({ ...l, timeline_entries: timeline.length })) };
    },
  },
  {
    name: 'lead_add',
    title: 'Add a lead',
    description: 'Add a person or company a house could sell to (stage new). When a chat brings a new inquiry, log it with events_log kind inquiry and add it here. A profile link already in the house is refused.',
    inputSchema: obj({ house: HOUSE, name: S('The person, or the company when there is no person yet'), company: S(), title: S('Their role'), channel: S('linkedin, instagram, website, email, whatsapp, referral, event, other'), contact: S('Business email or phone they gave'), profile_url: S(), value: N('Expected value in the world’s currency'), why: S('Why they fit'), notes: S(), source: S('Where it came from') }, ['house', 'name']),
    run(s, a, ctx) {
      const house = houseArg(s, a, 'house', true);
      const profile = str(a, 'profile_url', { max: 500 });
      if (profile && s.leads.some((l) => l.house === house && l.profile_url === profile)) throw new ToolError('That profile is already a lead in this house');
      const at = nowIso();
      const l = {
        id: nextId(s, 'lead'), house, name: str(a, 'name', { required: true, max: 120 }), company: str(a, 'company', { max: 120 }) || '', title: str(a, 'title', { max: 120 }) || '',
        channel: str(a, 'channel', { max: 20 }) || '', contact: str(a, 'contact', { max: 200 }) || '', profile_url: profile || '', value: num(a, 'value') ?? null,
        why: str(a, 'why', { max: 1000 }) || '', notes: str(a, 'notes', { max: 4000 }) || '', source: str(a, 'source', { max: 40 }) || ctx.source || '',
        stage: 'new', priority: '', message: '', follow_up: '', next_step: '', next_at: '', timeline: [{ at, kind: 'note', text: 'Added' }], created: at, updated: at,
      };
      s.leads.push(l);
      return { id: l.id };
    },
  },
  {
    name: 'lead_update',
    title: 'Move a lead',
    description: 'Move a lead along (new → contacted → talking → proposal → won or lost; lost needs lost_reason) or change it: value, next step and date, notes, priority, why, the ready messages (message = the next one to send, follow_up = the one after). log adds a line to its timeline (log_kind: sent, replied, meeting, proposal, won, lost, note). Send only what changed.',
    inputSchema: obj({ id: I(), stage: E(LEAD_STAGES), value: N(), next_step: S(), next_at: S('YYYY-MM-DD or date-time'), notes: S(), priority: E(['hot', 'warm', 'good']), why: S(), message: S(), follow_up: S(), log: S(), log_kind: E(['sent', 'replied', 'meeting', 'proposal', 'won', 'lost', 'note']), lost_reason: S() }, ['id']),
    run(s, a, ctx) {
      const id = int(a, 'id', { required: true });
      const l = s.leads.find((x) => x.id === id);
      if (!l) throw new ToolError(`No lead #${id}`);
      const stage = oneOf(a, 'stage', LEAD_STAGES);
      const lost = str(a, 'lost_reason', { max: 500 });
      if (stage === 'lost' && !lost && !l.lost_reason) throw new ToolError('A lost lead needs lost_reason');
      for (const [k, max] of [['next_step', 300], ['notes', 4000], ['why', 1000], ['message', 4000], ['follow_up', 4000]]) {
        const v = str(a, k, { max });
        if (v !== undefined) l[k] = v;
      }
      const pr = oneOf(a, 'priority', ['hot', 'warm', 'good']);
      if (pr) l.priority = pr;
      const v = num(a, 'value');
      if (v !== undefined) l.value = v;
      const na = dateArg(a, 'next_at');
      if (na !== undefined) l.next_at = na;
      if (lost) l.lost_reason = lost;
      const logText = str(a, 'log', { max: 2000 });
      const logKind = oneOf(a, 'log_kind', ['sent', 'replied', 'meeting', 'proposal', 'won', 'lost', 'note']) || 'note';
      if (logText) l.timeline.push({ at: nowIso(), kind: logKind, text: logText });
      if (logKind === 'sent' && l.stage === 'new' && !stage) l.stage = 'contacted';
      if (stage && stage !== l.stage) {
        l.stage = stage;
        l.timeline.push({ at: nowIso(), kind: stage === 'won' || stage === 'lost' ? stage : 'note', text: `Stage: ${stage}` });
        if (stage === 'won') addEvent(s, { house: l.house, kind: 'money', title: `Won: ${l.company || l.name}${l.value ? ` (${l.value} ${s.settings.currency})` : ''}`, agent: 'chapar', source: ctx.source });
      }
      if (l.timeline.length > 200) l.timeline.splice(0, l.timeline.length - 200);
      l.updated = nowIso();
      return { id, stage: l.stage };
    },
  },

  // ----------------------------------------------------------------- hidden: Claude Code sessions (hooks)
  {
    name: '_session_start',
    hidden: true,
    title: 'A Claude Code session starts',
    description: 'Used by the plugin’s SessionStart hook.',
    inputSchema: obj({ session_id: S(), cwd: S(), git_root: S(), repo: S(), branch: S(), source: S(), home: S() }, ['session_id']),
    run(s, a, ctx) {
      const sid = str(a, 'session_id', { required: true, max: 100 });
      const cwd = normPath(str(a, 'cwd', { max: 1000 }) || '');
      const root = normPath(str(a, 'git_root', { max: 1000 }) || '');
      const repo = normRepo(str(a, 'repo', { max: 300 }) || '');
      const home = normPath(str(a, 'home', { max: 1000 }) || '');
      let house = findHouseFor(s, { repo, paths: [cwd, root] });
      let created = false;
      if (!house && s.settings.auto_houses !== false && root && root !== home && root !== '/') {
        const base = repo ? repo.split('/')[1] : root.split('/').pop();
        if (base) {
          const h = createHouse(s, { name: titleCase(base).slice(0, 60), district: 'company', stage: 'New', repo });
          link(s, h.id, 'path', root);
          if (repo) link(s, h.id, 'repo', repo);
          addEvent(s, { house: h.id, kind: 'project', title: `${h.name} joins the world`, body: `First Claude Code session in ${root}`, source: ctx.source });
          house = h.id;
          created = true;
        }
      }
      const prev = s.sessions[sid];
      s.sessions[sid] = { ...(prev || {}), house: house || '', cwd, seen: nowIso(), ...(prev ? {} : { started: nowIso() }) };
      if (!house) return { house: null, context: '' };
      return { house, created, context: sessionContext(s, s.houses[house], { created }) };
    },
  },
  {
    name: '_session_turn',
    hidden: true,
    title: 'A Claude Code session moved on',
    description: 'Used by the plugin’s Stop hook: keeps one chat line per session.',
    inputSchema: obj({
      session_id: S(), cwd: S(), git_root: S(), repo: S(), prompt: S(), last: S(),
      commits: { type: 'array', items: obj({ sha: S(), subject: S() }, ['sha']) },
    }, ['session_id']),
    run(s, a, ctx) {
      if (s.settings.log_chats === false) return { logged: false };
      const sid = str(a, 'session_id', { required: true, max: 100 });
      const sess = (s.sessions[sid] ??= { started: nowIso() });
      sess.seen = nowIso();
      sess.turns = (sess.turns || 0) + 1;
      let house = sess.house && s.houses[sess.house] ? sess.house : '';
      if (!house) {
        house = findHouseFor(s, { repo: str(a, 'repo', { max: 300 }) || '', paths: [str(a, 'cwd', { max: 1000 }) || '', str(a, 'git_root', { max: 1000 }) || ''] }) || 'townhall';
        sess.house = house;
      }
      let prompt = str(a, 'prompt', { max: 4000 }) || '';
      if (looksSecret(prompt)) prompt = '(a prompt that looked like it held a secret)';
      const commits = Array.isArray(a.commits) ? a.commits.slice(0, 20).map((c) => ({ sha: clip(c.sha, 12), subject: clip(c.subject, 120) })) : [];
      let ev = s.events.find((e) => e.session === sid && e.kind === 'chat');
      if (!ev) {
        if (!prompt) return { logged: false };
        ev = addEvent(s, { at: sess.started || nowIso(), house, kind: 'chat', title: clip(prompt, 120), session: sid, source: ctx.source || 'claude-code' });
      }
      if (!ev.title && prompt) ev.title = clip(prompt, 120);
      ev.last = nowIso();
      ev.turns = sess.turns;
      const known = new Set((ev.commits || []).map((c) => c.sha));
      const fresh = commits.filter((c) => c.sha && !known.has(c.sha));
      if (fresh.length) ev.commits = [...(ev.commits || []), ...fresh].slice(-20);
      const lines = [`${ev.turns} turn${ev.turns === 1 ? '' : 's'}`];
      if (ev.commits && ev.commits.length) lines.push(`${ev.commits.length} commit${ev.commits.length === 1 ? '' : 's'}: ` + ev.commits.slice(-5).map((c) => c.subject).join('; '));
      const last = str(a, 'last', { max: 4000 });
      if (last && !looksSecret(last)) ev.reply = clip(last, 300);
      ev.body = lines.join(' · ');
      if (s.houses[house]) s.houses[house].last = ev.last;
      return { logged: true, house, event: ev.id };
    },
  },
  {
    name: '_import_batch',
    hidden: true,
    title: 'Import past chats',
    description: 'Used by `myworld import`: projects become (or join) houses, sessions become chat lines. Safe to run again.',
    inputSchema: obj({ origin: S(), dry_run: B(), projects: { type: 'array', items: { type: 'object' } }, sessions: { type: 'array', items: { type: 'object' } } }),
    run(state, a, ctx) {
      const s = bool(a, 'dry_run') ? structuredClone(state) : state;
      const origin = str(a, 'origin', { max: 40 }) || 'import';
      const projects = Array.isArray(a.projects) ? a.projects.slice(0, 2000) : [];
      const sessions = Array.isArray(a.sessions) ? a.sessions.slice(0, 5000) : [];
      const map = {};
      const created = [];
      for (const p of projects) {
        if (!p || typeof p.key !== 'string') continue;
        const repo = normRepo(p.repo || '');
        const dir = normPath(p.path || '');
        const cp = typeof p.claude_project === 'string' ? looseKey(p.claude_project) : '';
        let h = findHouseFor(s, { repo, paths: dir ? [dir] : [] });
        if (!h && cp) {
          const l = s.links.find((x) => x.type === 'claude' && x.value === cp && s.houses[x.house] && !s.houses[x.house].archived);
          h = l ? l.house : liveHouses(s).find((x) => looseKey(x.name) === cp)?.id || null;
        }
        if (!h && p.create && s.settings.auto_houses !== false && typeof p.name === 'string' && p.name.trim()) {
          const house = createHouse(s, { name: clip(titleCase(p.name), 60), district: 'company', stage: 'Imported', repo, description: typeof p.description === 'string' ? clip(p.description, 1000) : '' });
          addEvent(s, { house: house.id, kind: 'project', title: `${house.name} joins the world`, body: `Imported from ${origin}`, source: ctx.source });
          created.push(house.id);
          h = house.id;
        }
        if (h) {
          if (repo) link(s, h, 'repo', repo);
          if (dir) link(s, h, 'path', dir);
          if (cp) link(s, h, 'claude', cp);
        }
        map[p.key] = h || 'townhall';
      }
      const have = new Set(s.events.filter((e) => e.session).map((e) => e.session));
      let added = 0;
      let already = 0;
      for (const x of sessions) {
        if (!x || typeof x.id !== 'string' || typeof x.title !== 'string' || !x.title.trim()) continue;
        if (have.has(x.id)) {
          already++;
          continue;
        }
        have.add(x.id);
        let title = x.title;
        if (looksSecret(title)) title = '(a prompt that looked like it held a secret)';
        const at = Number.isFinite(timeOf(x.at)) ? new Date(timeOf(x.at)).toISOString() : nowIso();
        const ev = addEvent(s, { at, house: map[x.project] || 'townhall', kind: 'chat', title, body: typeof x.body === 'string' ? clip(x.body, 300) : '', session: x.id, source: origin });
        if (Number.isFinite(timeOf(x.last))) ev.last = new Date(timeOf(x.last)).toISOString();
        if (Number.isFinite(Number(x.prompts))) ev.turns = Number(x.prompts);
        const h = s.houses[ev.house];
        if (h && (!h.last || timeOf(h.last) < timeOf(ev.last || ev.at))) h.last = ev.last || ev.at;
        added++;
      }
      return { dry_run: s !== state, houses_created: created, chats_added: added, already_there: already, houses: map };
    },
  },
];

export const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

/** The tools a client is offered. A tool marked onlyLocal is offered only where the calling process answers it (`answered`). */
export function listTools({ answered = [] } = {}) {
  return TOOLS.filter((t) => !t.hidden && (!t.onlyLocal || answered.includes(t.name))).map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false },
  }));
}

/** Run a tool against a store. Read-only tools take no lock. */
export function runTool(store, name, args, ctx = {}) {
  const t = TOOL_MAP.get(name);
  if (!t) return undefined;
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  if (t.readOnly) return store.read((s) => t.run(s, a, ctx));
  return store.transact((s) => t.run(s, a, ctx));
}
