/**
 * What the 3D world view needs, built from the world: houses and their details, the board, letters (the latest
 * events, brought by birds), the Council's cards, quests and the numbers in the sky. The view's own script
 * (web/live.js) places the houses on the town plan of the chosen world.
 */
import { worldById } from './worlds.js';
import { timeOf } from './util.js';

const KIND_AGENT = { code: 'memar', project: 'hakim', decision: 'hakim', note: 'mirza', inquiry: 'chapar', money: 'mostowfi', task: 'vazir', job: 'vazir', chat: 'vazir' };
const ms = (v) => {
  const t = timeOf(v);
  return Number.isFinite(t) ? t : Date.now();
};

export function viewData(s) {
  const world = worldById(s.settings.theme);
  const live = Object.values(s.houses).filter((h) => !h.archived);
  const known = new Set(live.map((h) => h.id));
  const courtIds = new Set(['hakim', 'vazir', 'mostowfi', 'rayzan', 'rahyab', 'mirza', 'naqqash', 'pardeh', 'chapar', 'memar', 'mohtaseb']);
  const agentOr = (id, fallback = 'vazir') => (id && courtIds.has(id) ? id : fallback);
  const houseOr = (id) => (id && known.has(id) ? id : 'townhall');

  const activity = {};
  for (const e of s.events) activity[e.house] = (activity[e.house] || 0) + 1;
  for (const j of s.jobs) activity[j.house] = (activity[j.house] || 0) + 3;

  const houses = live.map((h) => ({
    id: h.id,
    name: h.name,
    district: h.district,
    parent: h.parent && known.has(h.parent) ? h.parent : '',
    agents: (h.agents || []).filter((a) => courtIds.has(a)),
    focus: !!h.focus,
    weight: (activity[h.id] || 0) + (h.focus ? 50 : 0),
    created: ms(h.created),
  }));

  const details = {};
  for (const h of live) {
    details[h.id] = {
      desc: h.description || '',
      stage: h.stage || '',
      next: h.next || [],
      goal: h.goal || '',
      stats: h.stats || [],
      updatedAt: ms(h.updated),
      updatedBy: h.updated_by || '',
    };
  }

  const fortnight = Date.now() - 14 * 86400000;
  const jobs = s.jobs
    .filter((j) => known.has(j.house) && (j.status === 'open' || j.status === 'doing' || (j.status === 'done' && ms(j.done_at || j.updated) > fortnight)))
    .slice(-60)
    .reverse()
    .map((j) => ({
      id: j.id,
      agent: agentOr(j.agent),
      house: j.house,
      text: j.title,
      status: j.status === 'done' ? 'done' : 'open',
      result: j.result || null,
      createdAt: ms(j.created),
      by: null,
    }));

  const letters = [...s.events]
    .sort((x, y) => ms(y.last || y.at) - ms(x.last || x.at))
    .slice(0, 40)
    .map((e) => ({
      id: 'e' + e.id,
      agent: agentOr(e.agent, KIND_AGENT[e.kind] || 'vazir'),
      house: houseOr(e.house),
      title: e.kind === 'chat' ? `Chat: ${e.title}` : e.title,
      msg: e.body || e.reply || '',
      at: ms(e.last || e.at),
      unread: false,
    }));

  const today = new Date().toISOString().slice(0, 10);
  const proposals = s.proposals
    .filter((p) => p.status === 'pending' || (p.status === 'postponed' && p.until && p.until <= today))
    .filter((p) => known.has(p.house))
    .map((p) => ({ id: p.id, from: agentOr(p.from), to: agentOr(p.to), house: p.house, title: p.title, reason: p.reason || '', effort: p.effort || '', advice: p.advice || '' }));

  const week = Date.now() - 7 * 86400000;
  const quests = s.quests
    .filter((q) => q.status === 'open' || (q.status === 'done' && ms(q.done_at) > week))
    .map((q) => ({
      id: 'q' + q.id,
      qid: q.id,
      player: q.player === 'partner' ? 'partner' : 'me',
      text: q.title,
      house: q.house && known.has(q.house) ? q.house : '',
      priority: q.priority || 'P3',
      done: q.status === 'done',
      doneAt: q.status === 'done' ? ms(q.done_at) : 0,
      createdAt: ms(q.created),
    }));

  const cur = s.settings.currency || 'USD';
  const isUsd = cur === 'USD';
  const metrics = [];
  for (const g of Object.values(s.fuel)) {
    const money = /usd|\$/i.test(g.unit || '');
    metrics.push({
      id: 'fuel_' + g.key,
      group: 'Fuel',
      label: g.label || g.key,
      short: (g.label || g.key).slice(0, 18),
      value: Number(g.value) || 0,
      ...(g.of ? { of: Number(g.of) } : {}),
      fmt: money ? 'usd' : 'int',
      ...(money ? {} : { unit: g.unit && g.unit !== 'count' ? g.unit : '' }),
      ...(g.note ? { sub: g.note } : {}),
    });
  }
  const openLeads = s.leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost');
  const pipeline = openLeads.reduce((t, l) => t + (Number(l.value) || 0), 0);
  const chatsWeek = s.events.filter((e) => e.kind === 'chat' && ms(e.at) > week).length;
  metrics.push(
    { id: 'openJobs', group: 'The court', label: 'Jobs on the board', short: 'Open jobs', value: s.jobs.filter((j) => j.status === 'open' || j.status === 'doing').length, fmt: 'int' },
    { id: 'council', group: 'The court', label: 'Cards waiting in the Council', short: 'Council', value: proposals.length, fmt: 'int' },
    { id: 'chatsWeek', group: 'The court', label: 'Claude chats this week', short: 'Chats', value: chatsWeek, fmt: 'int' },
    { id: 'pipeline', group: 'Growth', label: 'Open pipeline', short: 'Pipeline', value: pipeline, fmt: isUsd ? 'cash' : 'int', ...(isUsd ? {} : { unit: cur }) },
    { id: 'leads', group: 'Growth', label: 'Open leads', short: 'Leads', value: openLeads.length, fmt: 'int' },
    { id: 'p1', group: 'Quests', label: 'P1 quests open', short: 'P1 open', value: s.quests.filter((q) => q.status === 'open' && q.priority === 'P1').length, fmt: 'int' },
    { id: 'openQuests', group: 'Quests', label: 'Open quests', short: 'Open quests', value: s.quests.filter((q) => q.status === 'open').length, fmt: 'int' },
  );

  return {
    rev: s.rev || 0,
    world: world.id,
    name: s.settings.name || 'My World',
    owner: s.settings.owner || '',
    houses,
    details,
    jobs,
    letters,
    proposals,
    quests,
    metrics,
    pinned: ['openJobs', 'council', 'chatsWeek'],
    note: 'Live from your world. Tap a star to choose the three numbers on the top bar; courtiers can set gauges with fuel_set.',
  };
}
