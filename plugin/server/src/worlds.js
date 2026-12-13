/**
 * The worlds (civilisations) a town can be painted in. The list is extracted from the 3D view's themes.js by
 * scripts/build-view.mjs into data/worlds.json; each world renames the courtiers and the civic houses.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let cache;

export function worlds() {
  if (cache) return cache;
  try {
    const list = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'worlds.json'), 'utf8'));
    cache = Array.isArray(list) && list.length ? list : null;
  } catch {
    cache = null;
  }
  cache ??= [{ id: 'isfahan', name: 'Isfahan', region: 'Persia', year: '1620', art: 'Persian miniature', agents: {}, civic: {} }];
  return cache;
}

export const worldById = (id) => worlds().find((w) => w.id === id) || worlds()[0];
export const worldIds = () => worlds().map((w) => w.id);

/** A courtier's name in the given world, e.g. hakim -> "The Brain" in 1930s Manhattan. */
export function nameIn(world, agentId, fallback) {
  const w = typeof world === 'string' ? worldById(world) : world;
  const n = w && w.agents && w.agents[agentId];
  return (n && n[0]) || fallback;
}
