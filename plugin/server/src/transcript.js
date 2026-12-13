/**
 * Reading Claude Code transcripts (~/.claude/projects/<project>/<session>.jsonl) without loading them whole:
 * the session's folder, its first real prompt, when it started and ended, and how many prompts it had.
 */
import fs from 'node:fs';

const CHUNK = 1 << 20;

/** Call fn(line) for each line; fn returns false to stop early. */
export function eachLine(file, fn) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return;
  }
  try {
    const buf = Buffer.alloc(CHUNK);
    let rest = '';
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, null);
      if (n <= 0) break;
      const text = rest + buf.toString('utf8', 0, n);
      const lines = text.split('\n');
      rest = lines.pop();
      for (const l of lines) if (l && fn(l) === false) return;
    }
    if (rest) fn(rest);
  } finally {
    fs.closeSync(fd);
  }
}

/** The text a person typed, or '' for tool results, injected notes and command output. */
export function promptText(entry) {
  if (!entry || entry.type !== 'user' || entry.isMeta || entry.isSidechain) return '';
  const m = entry.message;
  if (!m || m.role !== 'user') return '';
  let text = '';
  if (typeof m.content === 'string') text = m.content;
  else if (Array.isArray(m.content)) {
    if (m.content.some((c) => c && c.type === 'tool_result')) return '';
    text = m.content.filter((c) => c && c.type === 'text').map((c) => c.text || '').join('\n');
  }
  text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (!text) return '';
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(text);
  if (cmd) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
    return `${cmd[1].trim()} ${args ? args[1].trim() : ''}`.trim();
  }
  if (/^<(local-command|bash-|user-memory|task-notification)/.test(text) || /^Caveat:/.test(text)) return '';
  return text;
}

/** One pass over a transcript. */
export function summarize(file, { firstOnly = false } = {}) {
  const out = { sessionId: '', cwd: '', branch: '', first: '', firstAt: '', lastAt: '', prompts: 0 };
  eachLine(file, (line) => {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      return;
    }
    if (!out.sessionId && e.sessionId) out.sessionId = e.sessionId;
    if (!out.cwd && e.cwd) out.cwd = e.cwd;
    if (!out.branch && e.gitBranch) out.branch = e.gitBranch;
    if (e.timestamp) {
      if (!out.firstAt) out.firstAt = e.timestamp;
      out.lastAt = e.timestamp;
    }
    const p = promptText(e);
    if (p) {
      out.prompts++;
      if (!out.first) {
        out.first = p;
        if (firstOnly && out.cwd) return false;
      }
    }
  });
  return out;
}
