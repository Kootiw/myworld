/** One way to reach the world from the CLI and the hooks: the local file, or the hosted world when one is set. */
import { Store } from './store.js';
import { worldHome, remoteTarget } from './config.js';
import { runTool } from './tools.js';
import { callRemoteTool } from './remote.js';

export function openWorld({ local = false } = {}) {
  const remote = local ? null : remoteTarget();
  const store = new Store(worldHome());
  return {
    remote,
    store,
    where: !remote ? store.file : remote.url ? remote.url.replace(/\/mcp\/.*$/, '/mcp/…') : 'a hosted world whose address cannot be used',
    async call(name, args = {}, source = 'cli') {
      if (remote && remote.error) throw new Error(remote.error);
      if (remote) return callRemoteTool(remote, name, args);
      const out = runTool(store, name, args, { source });
      if (out === undefined) throw new Error(`Unknown tool: ${name}`);
      return out;
    },
  };
}
