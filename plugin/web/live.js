/*
 * MyWorld live: paints your own world into the town. The server puts the world's data in
 * window.MW_LIVE_DATA; this script places your houses on the town plan of the chosen civilisation, hands
 * the town its jobs, letters, Council cards, quests and numbers, keeps them current, and sends the
 * view's buttons back to the server. Without MW_LIVE_DATA (the public demo) it does nothing.
 */
(function () {
  'use strict';
  let D = window.MW_LIVE_DATA;
  if (!D || !Array.isArray(D.houses)) return;

  const CIVIC = ['townhall', 'treasury', 'guild'];
  const clip = (s, n) => {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
  };

  // A world picked in the view arrives as ?w=<id> and the server keeps it as the world's own choice.
  // Drop it from the address so a later reload follows the saved choice (it can also change from Claude).
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('w') && q.get('w') === D.world) {
      q.delete('w');
      history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    }
  } catch (e) {
    /* the address stays as it is */
  }

  // ------------------------------------------------------------------ who lives where
  // houseId -> slot id on the town plan, and back. Filled by plan(), which world.js calls once.
  let slotOf = {};
  let houseOf = {};
  let placed = {}; // slot id -> plan entry
  let hidden = [];

  const rank = (a, b) => (b.focus ? 1 : 0) - (a.focus ? 1 : 0) || b.weight - a.weight || a.created - b.created;

  /** Takes the demo's town plan (the slots, with their geometry) and returns the plan with your houses in it. */
  function plan(sample) {
    const slots = {};
    sample.forEach((s) => (slots[s.id] = s));
    const free = new Set(sample.filter((s) => !CIVIC.includes(s.id)).map((s) => s.id));
    const byImp = (a, b) => (slots[b].imp || 0) - (slots[a].imp || 0);
    const mains = sample.filter((s) => !s.fog && !s.sub && s.d !== 'civic').map((s) => s.id).sort(byImp);
    const subsOf = {};
    sample.filter((s) => s.sub && !s.fog).forEach((s) => (subsOf[s.parent] = subsOf[s.parent] || []).push(s.id));
    const clouds = sample.filter((s) => s.fog).map((s) => s.id);
    const live = {};
    D.houses.forEach((h) => (live[h.id] = h));
    const out = [];
    const DIST = (d) => (['company', 'media', 'market', 'property', 'home'].includes(d) ? d : 'company');
    const put = (h, slotId, extra) => {
      free.delete(slotId);
      slotOf[h.id] = slotId;
      houseOf[slotId] = h.id;
      const s = slots[slotId];
      const e = Object.assign({}, s, { name: clip(h.name, 30), house: h.id, d: s.d === 'civic' || s.fog ? s.d : DIST(h.district), agents: h.agents.slice(0, 4) }, extra || {});
      if (!e.sub) delete e.parent;
      placed[slotId] = e;
      out.push(e);
    };

    // The civic heart is always there, in the names of the chosen world.
    CIVIC.forEach((id) => {
      if (!slots[id]) return;
      const h = live[id];
      const e = Object.assign({}, slots[id], h ? { house: id, agents: h.agents.length ? h.agents.slice(0, 4) : slots[id].agents } : {});
      slotOf[id] = id;
      houseOf[id] = id;
      placed[id] = e;
      out.push(e);
    });

    const rest = D.houses.filter((h) => !CIVIC.includes(h.id)).sort(rank);
    const ideas = rest.filter((h) => h.district === 'idea');
    const ground = rest.filter((h) => h.district !== 'idea');
    const isChild = (h) => h.parent && live[h.parent] && live[h.parent].district !== 'idea' && !CIVIC.includes(h.parent);
    let left = [];
    // 1. Houses of their own, in their district's buildings, the busiest in the biggest.
    ground.filter((h) => !isChild(h)).forEach((h) => {
      const slot = mains.find((id) => free.has(id) && slots[id].d === DIST(h.district));
      slot ? put(h, slot) : left.push(h);
    });
    // 2. Rooms of a house, next to it.
    ground.filter(isChild).forEach((h) => {
      const ps = slotOf[h.parent];
      const slot = ps && (subsOf[ps] || []).find((id) => free.has(id));
      slot ? put(h, slot, { sub: true, parent: ps }) : left.push(h);
    });
    // 3. The rest in any building left, then in any small one.
    left.sort(rank);
    const still = [];
    left.forEach((h) => {
      const slot = mains.find((id) => free.has(id));
      slot ? put(h, slot) : still.push(h);
    });
    still.forEach((h) => {
      const slot = Object.keys(subsOf).reduce((a, p) => a.concat(subsOf[p]), []).find((id) => free.has(id));
      slot ? put(h, slot, { sub: false }) : hidden.push(h);
    });
    // 4. Ideas in the clouds.
    ideas.forEach((h) => {
      const slot = clouds.find((id) => free.has(id));
      slot ? put(h, slot, { agents: h.agents.slice(0, 3) }) : hidden.push(h);
    });
    return out;
  }

  const toSlot = (id, fallback) => slotOf[id] || fallback;
  const nameOf = (id) => {
    const h = D.houses.find((x) => x.id === id);
    return h ? h.name : id;
  };

  // ------------------------------------------------------------------ what world.js reads
  function jobs() {
    return D.jobs.map((j) => {
      const slot = slotOf[j.house];
      return Object.assign({}, j, { house: slot || 'townhall', text: slot ? j.text : nameOf(j.house) + ': ' + j.text });
    });
  }
  function letters() {
    return D.letters.map((l) => Object.assign({}, l, { house: toSlot(l.house, 'townhall'), unread: false }));
  }
  function proposals() {
    return D.proposals.map((p) => {
      const slot = slotOf[p.house];
      return Object.assign({}, p, { house: slot || 'townhall', title: slot ? p.title : nameOf(p.house) + ': ' + p.title });
    });
  }
  function quests() {
    return D.quests.map((q) => Object.assign({}, q, { house: toSlot(q.house, '') }));
  }
  /** Fills the house details (world.js keeps them in a constant object, so it is refilled in place). */
  function details(bs) {
    Object.keys(bs).forEach((k) => delete bs[k]);
    Object.keys(placed).forEach((slot) => {
      const d = D.details[houseOf[slot]];
      if (d) bs[slot] = Object.assign({}, d);
    });
    return bs;
  }
  function state(bs) {
    const note = hidden.length
      ? D.note + ' ' + hidden.length + (hidden.length === 1 ? ' house is' : ' houses are') + ' not drawn (the town has no room left): ' + hidden.slice(0, 5).map((h) => h.name).join(', ') + (hidden.length > 5 ? '…' : '') + '.'
      : D.note;
    return { metrics: D.metrics, pinned: D.pinned, houses: bs, note: note, asOf: Date.now() };
  }

  /** Where each courtier stands when idle: their own post if that building is in your town, else a house they work for, else the civic square. */
  function posts(def) {
    const out = {};
    const taken = {};
    const OFFS = [-2.6, 2.6, -1.2, 1.2, 0];
    const free = (slot, want) => {
      const used = taken[slot] || (taken[slot] = []);
      const off = [want].concat(OFFS).find((o) => o != null && !used.some((u) => Math.abs(u - o) < 1));
      const v = off == null ? 0 : off;
      used.push(v);
      return v;
    };
    const lost = [];
    Object.keys(def).forEach((k) => {
      const [slot, off] = def[k];
      if (placed[slot] && !placed[slot].fog) out[k] = [slot, free(slot, off)];
      else lost.push(k);
    });
    const civic = ['guild', 'treasury', 'townhall'];
    lost.forEach((k, i) => {
      const mine = Object.keys(placed).filter((s) => !placed[s].fog && !CIVIC.includes(s) && (placed[s].agents || []).includes(k));
      mine.sort((a, b) => (taken[a] || []).length - (taken[b] || []).length);
      const slot = mine[0] || civic[i % civic.length];
      out[k] = [slot, free(slot, null)];
    });
    return out;
  }

  /** The town's cats keep their homes when you have them; otherwise they move in with a house you have. */
  function cats(list, Le) {
    const homes = ['home', 'home2', 'rentals', 'cafe', 'workshop', 'shop', 'studio', 'channel', 'treasury', 'guild', 'townhall'];
    const used = new Set();
    return list
      .map((c) => {
        if (Le[c.home] && !Le[c.home].fog && !used.has(c.home)) {
          used.add(c.home);
          return c;
        }
        const alt = homes.find((h) => Le[h] && !Le[h].fog && !used.has(h));
        if (!alt) return null;
        used.add(alt);
        return Object.assign({}, c, { home: alt });
      })
      .filter(Boolean);
  }

  // ------------------------------------------------------------------ the view's buttons
  function toast(msg) {
    if (window.__mw && window.__mw.toast) window.__mw.toast(msg);
  }
  function post(path, body) {
    return fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-myworld': '1' },
      body: JSON.stringify(body || {}),
    }).then((r) =>
      r
        .json()
        .catch(() => ({}))
        .then((j) => {
          if (r.status === 401) throw new Error('Signed out of this world. Open it again from Claude.');
          if (!r.ok) throw new Error(j.error || 'The world did not take that (' + r.status + ').');
          return j;
        }),
    );
  }
  const failed = (e) => {
    toast(e && e.message ? e.message : 'Could not reach your world.');
    poll(true);
  };
  function decide(p, decision) {
    if (p.id == null) return;
    post('/api/world/proposals/' + p.id, { decision: decision }).then(() => poll(true), failed);
  }
  function questDone(q, done) {
    if (q.qid == null) return; // added a moment ago: it gets its number on the next refresh
    post('/api/world/quests/' + q.qid, { done: !!done }).then(() => poll(true), failed);
  }
  function questDrop(q) {
    if (q.qid == null) return;
    post('/api/world/quests/' + q.qid, { drop: true }).then(() => poll(true), failed);
  }
  function addQuest(text, slot, player) {
    post('/api/world/quests', { title: text, house: houseOf[slot] || '', player: player === 'partner' ? 'partner' : 'me' }).then(() => poll(true), failed);
  }

  // ------------------------------------------------------------------ keeping current
  // A new or renamed house redraws the town (a reload); everything else flows into the open view.
  const planKey = (d) =>
    d.world +
    '|' +
    d.houses
      .map((h) => [h.id, h.name, h.district, h.parent, h.agents.join('+'), h.focus ? 1 : 0].join(':'))
      .sort()
      .join('|');
  let busy = false;
  let lastPoll = 0;
  function poll(force) {
    if (busy || (!force && document.hidden)) return;
    busy = true;
    lastPoll = Date.now();
    fetch('/api/world', { credentials: 'same-origin', cache: 'no-store', headers: { 'x-myworld': '1' } })
      .then((r) => {
        if (r.status === 401) {
          location.reload(); // shows how to open the world again
          return null;
        }
        return r.ok ? r.json() : null;
      })
      .then((N) => {
        if (!N || !Array.isArray(N.houses)) return;
        if (planKey(N) !== planKey(D)) return location.reload();
        if (N.rev === D.rev && !force) return;
        D = N;
        if (window.__mw && window.__mw.live) window.__mw.live();
      })
      .catch(() => {})
      .then(() => {
        busy = false;
      });
  }
  setInterval(() => {
    if (Date.now() - lastPoll > 14000) poll(false);
  }, 15000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastPoll > 4000) poll(false);
  });

  window.MW_LIVE = {
    data: () => D,
    plan: plan,
    details: details,
    state: state,
    jobs: jobs,
    letters: letters,
    proposals: proposals,
    quests: quests,
    metrics: () => D.metrics,
    posts: posts,
    cats: cats,
    decide: decide,
    questDone: questDone,
    questDrop: questDrop,
    addQuest: addQuest,
    houseOf: (slot) => houseOf[slot] || '',
    slotOf: (id) => slotOf[id] || '',
    hidden: () => hidden.map((h) => h.id),
    poll: poll,
  };
})();
