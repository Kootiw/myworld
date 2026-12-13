# MyWorld plugin

Every Claude chat and project in one world.

- Each venture or project is a house in a 3D town.
- A court of eleven AI courtiers works a shared job board.
- Every Claude Code session reports into the world on its own.

```
/plugin install myworld --marketplace Kootiw/myworld
```

On Claude Code before 2.1.275, install it in two steps:

```
/plugin marketplace add Kootiw/myworld
/plugin install myworld@myworld
```

Then type `/myworld:world setup`. You need Node.js 18.17 or newer on your PATH.

## What's inside

| Part | What it does |
| --- | --- |
| `server/` | The MCP server (`world`): the world's 31 tools, the hooks' logic, the importers, the CLI and the HTTP server for hosting. No dependencies. |
| `agents/` | The eleven courtiers as subagents: `myworld:hakim`, `myworld:vazir`, `myworld:memar`, … |
| `skills/world/` | `/myworld:world`: the board, asking the court, working jobs, opening the town, importing past chats. |
| `hooks/` | `SessionStart` tells Claude which house the project belongs to. `Stop` keeps one line per chat in that house. |
| `web/` | The live 3D town in 19 civilisations, built from the demo by `scripts/build-view.mjs`. |

## Options

| Option | What it does |
| --- | --- |
| `world_url`, `world_token` | Use a world you host instead of the local file `~/.myworld/world.json`. Hosting is how claude.ai and your other computers share the world: run `myworld serve`, then `myworld token` for the values. |

Set them when you install (`--config world_url=…`), or later with `claude plugin configure myworld@myworld`.

Full documentation: the [repository README](https://github.com/Kootiw/myworld#readme).
