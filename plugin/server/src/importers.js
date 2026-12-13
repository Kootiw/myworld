/**
 * Bringing past chats into the world.
 *
 *   Claude Code: every transcript under ~/.claude/projects becomes a chat line in the house of its project
 *                (git projects become houses of their own).
 *   claude.ai:   a data export (Settings → Privacy → Export data: a zip with conversations.json and projects.json)
 *                turns each claude.ai project into a house and each conversation into a chat line.
 *
 * Both only collect here; the hidden _import_batch tool applies the result, so a hosted world imports the same way.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { summarize } from './transcript.js';
import { gitRoot, originRepo } from './git.js';
import { readZip } from './zip.js';
import { clip, timeOf, ToolError } from './util.js';

export const claudeDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

const tmpLike = (p) => /^(\/tmp|\/var\/folders|\/private\/var|[A-Za-z]:\/Users\/[^/]+\/AppData\/Local\/Temp)(\/|$)/.test(p);

export function collectClaudeCode({ dir = claudeDir(), since } = {}) {
  const t0 = since ? timeOf(since) : -Infinity;
  const home = os.homedir().replace(/\\/g, '/');
  const byProject = new Map();
  const sessions = [];
  let scanned = 0;
  let projectDirs = [];
  try {
    projectDirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    throw new Error(`No Claude Code transcripts at ${dir}`);
  }
  for (const d of projectDirs) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(dir, d.name)).filter((f) => f.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const f of files) {
      scanned++;
      const t = summarize(path.join(dir, d.name, f));
      if (!t.first || !t.cwd) continue;
      if (timeOf(t.lastAt || t.firstAt) < t0) continue;
      const cwd = t.cwd.replace(/\\/g, '/');
      const root = fs.existsSync(t.cwd) ? gitRoot(t.cwd).replace(/\\/g, '/') : '';
      const key = root || cwd;
      let p = byProject.get(key);
      if (!p) {
        const repo = root ? originRepo(root) : '';
        p = { key, name: clip(repo ? repo.split('/')[1] : path.basename(key) || key, 60), repo, path: key, sessions: 0, git: !!root };
        byProject.set(key, p);
      }
      p.sessions++;
      sessions.push({
        id: t.sessionId || path.basename(f, '.jsonl'),
        project: key,
        title: clip(t.first, 120),
        at: t.firstAt,
        last: t.lastAt,
        prompts: t.prompts,
        body: `${t.prompts} prompt${t.prompts === 1 ? '' : 's'}${t.branch && t.branch !== 'HEAD' ? ` · branch ${t.branch}` : ''}`,
      });
    }
  }
  const projects = [...byProject.values()].map((p) => ({
    key: p.key,
    name: p.name,
    repo: p.repo,
    path: p.path,
    // A git project becomes a house; so does a plain folder used again and again (not the home folder or a temp one).
    create: p.key !== home && p.key !== '/' && !tmpLike(p.key) && (p.git || p.sessions >= 3),
  }));
  return { origin: 'claude-code', scanned, projects, sessions };
}

function readExport(source) {
  const st = fs.statSync(source);
  const get = {};
  if (st.isDirectory()) {
    for (const n of ['conversations.json', 'projects.json']) {
      const p = path.join(source, n);
      if (fs.existsSync(p)) get[n] = fs.readFileSync(p, 'utf8');
    }
  } else if (/\.zip$/i.test(source)) {
    const z = readZip(source);
    for (const name of z.names()) {
      const base = name.split('/').pop();
      if (base === 'conversations.json' || base === 'projects.json') get[base] = z.read(name).toString('utf8');
    }
  } else {
    get['conversations.json'] = fs.readFileSync(source, 'utf8');
  }
  if (!get['conversations.json']) throw new Error('No conversations.json in that export');
  const parse = (k) => {
    if (!get[k]) return [];
    const v = JSON.parse(get[k]);
    return Array.isArray(v) ? v : Array.isArray(v && v.items) ? v.items : [];
  };
  return { conversations: parse('conversations.json'), projects: parse('projects.json') };
}

function messageText(m) {
  if (!m) return '';
  if (typeof m.text === 'string' && m.text.trim()) return m.text;
  if (Array.isArray(m.content)) return m.content.filter((c) => c && c.type === 'text').map((c) => c.text || '').join('\n');
  return '';
}

export function collectClaudeAi(source, { since } = {}) {
  const t0 = since ? timeOf(since) : -Infinity;
  const { conversations, projects: rawProjects } = readExport(source);
  const projects = rawProjects
    .filter((p) => p && p.uuid && p.name && !p.is_starter_project)
    .map((p) => ({ key: 'claude.ai:' + p.uuid, name: clip(p.name, 60), claude_project: p.name, description: clip(p.description || '', 1000), create: true }));
  const known = new Set(projects.map((p) => p.key));
  const sessions = [];
  for (const c of conversations) {
    if (!c || !c.uuid) continue;
    const msgs = Array.isArray(c.chat_messages) ? c.chat_messages : [];
    const human = msgs.filter((m) => m && (m.sender === 'human' || m.role === 'user'));
    const first = messageText(human[0]).trim();
    const title = (c.name || '').trim() || first;
    if (!title) continue;
    if (timeOf(c.updated_at || c.created_at) < t0) continue;
    const pid = c.project_uuid || (c.project && c.project.uuid) || '';
    sessions.push({
      id: 'claude.ai:' + c.uuid,
      project: pid && known.has('claude.ai:' + pid) ? 'claude.ai:' + pid : '',
      title: clip(title, 120),
      at: c.created_at || '',
      last: c.updated_at || c.created_at || '',
      prompts: human.length,
      body: `${human.length} message${human.length === 1 ? '' : 's'} on claude.ai${first && c.name ? ` · ${clip(first, 140)}` : ''}`,
    });
  }
  return { origin: 'claude.ai', scanned: conversations.length, projects, sessions };
}

/**
 * Collects past chats on this computer: `from` is 'claude-code' (the Claude Code folder) or 'claude-ai'
 * (the export at `file`: a .zip, its folder, or conversations.json; ~ is the home folder). Mistakes come back as ToolError.
 */
export function collect(from, { file, since, dir } = {}) {
  const when = typeof since === 'string' && since.trim() ? since.trim() : undefined;
  if (from === 'claude-code') {
    const where = dir || claudeDir();
    if (!fs.existsSync(where)) throw new ToolError(`There are no Claude Code sessions on this computer yet (no ${where}).`);
    return collectClaudeCode({ dir: where, since: when });
  }
  if (from !== 'claude-ai' && from !== 'claude.ai') throw new ToolError('from must be claude-code or claude-ai.');
  if (typeof file !== 'string' || !file.trim()) throw new ToolError('Give the path of the claude.ai export: the .zip the user downloaded, its unzipped folder, or conversations.json.');
  const where = path.resolve(file.trim().replace(/^~(?=$|[\\/])/, os.homedir()));
  if (!fs.existsSync(where)) throw new ToolError(`There is no file or folder at ${where}.`);
  try {
    return collectClaudeAi(where, { since: when });
  } catch {
    // Not the parser's message: it can quote the start of the file.
    throw new ToolError(`${where} is not a claude.ai export (the .zip from claude.ai → Settings → Privacy → Export data, its unzipped folder, or conversations.json).`);
  }
}

/** Sends collected chats to a world, 400 sessions at a time (`send` runs _import_batch there), and adds up what happened. */
export async function sendBatch(send, batch, { dryRun = false } = {}) {
  const total = { houses_created: [], chats_added: 0, already_there: 0 };
  for (let i = 0; i < Math.max(1, batch.sessions.length); i += 400) {
    const out = await send({ origin: batch.origin, dry_run: dryRun, projects: batch.projects, sessions: batch.sessions.slice(i, i + 400) });
    for (const h of out.houses_created) if (!total.houses_created.includes(h)) total.houses_created.push(h);
    total.chats_added += out.chats_added;
    total.already_there += out.already_there;
    if (dryRun) break;
  }
  return total;
}
