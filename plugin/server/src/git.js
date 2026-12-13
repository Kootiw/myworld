/** What the hooks and importers learn about a project folder from git, without ever failing loudly. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** The folder that holds .git (a directory, or a file for worktrees), walking up from `dir`. */
export function gitRoot(dir) {
  let d = path.resolve(dir || '.');
  for (let i = 0; i < 64; i++) {
    try {
      if (fs.existsSync(path.join(d, '.git'))) return d;
    } catch {
      return '';
    }
    const up = path.dirname(d);
    if (up === d) return '';
    d = up;
  }
  return '';
}

function git(cwd, args, timeout = 1500) {
  try {
    return execFileSync('git', args, { cwd, timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  } catch {
    return '';
  }
}

/** "owner/name" for a GitHub origin, else the origin URL without credentials, else "". */
export function originRepo(root) {
  if (!root) return '';
  const url = git(root, ['config', '--get', 'remote.origin.url']);
  if (!url) return '';
  const m = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  if (m) return `${m[1]}/${m[2]}`.toLowerCase();
  // A session proxy or another host: keep the last two path parts when they look like owner/name.
  const parts = url.replace(/\.git$/i, '').split(/[/:]/).filter(Boolean);
  if (parts.length >= 2) {
    const [owner, name] = parts.slice(-2);
    if (/^[\w.-]+$/.test(owner) && /^[\w.-]+$/.test(name)) return `${owner}/${name}`.toLowerCase();
  }
  return '';
}

export const headSha = (root) => (root ? git(root, ['rev-parse', 'HEAD']) : '');
export const branchName = (root) => (root ? git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) : '');

/** Commits made since `from` on the current branch, oldest first, at most 20. */
export function commitsSince(root, from) {
  if (!root || !from || !/^[0-9a-f]{7,40}$/i.test(from)) return [];
  const out = git(root, ['log', '--reverse', '-n', '20', '--format=%h%x09%s', `${from}..HEAD`]);
  return out
    ? out.split('\n').map((l) => {
        const i = l.indexOf('\t');
        return { sha: l.slice(0, i), subject: l.slice(i + 1) };
      })
    : [];
}
