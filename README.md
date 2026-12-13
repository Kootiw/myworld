# MyWorld

**MyWorld** by [Sidraw](https://sidraw.com) shows your ventures as a living town and your AI agents as its court, painted in the style of a civilisation you choose.

This repository holds two things:

- **The public demo**, live at **https://myworld.sidraw.com**. It uses sample data only, with no backend and no keys. Its files are at the root (`index.html`, `world.js`, `themes.js`, `vendor/`).
- **The MyWorld plugin** for Claude, in [`plugin/`](plugin). It gathers every Claude chat and project into one world:
  - an MCP server that every Claude Code session reports into;
  - a court of eleven AI agents working a shared job board;
  - the 3D town, live, in all 19 civilisations.

## What you get

- **One world for all your Claude work.** Every project or venture is a *house*.
  - **Claude Code** sessions are logged in their project's house automatically: the first prompt, the number of turns, the commits made and the last reply. A repository Claude Code has not seen before gets a house of its own.
  - **Past sessions** can be imported: Claude Code transcripts and your claude.ai data export.
  - **claude.ai, your phone and your other computers** can share the same world through a server you host.
- **A court of eleven courtiers** as Claude Code subagents (`myworld:hakim`, `myworld:memar`, …). Each one reads its playbook, works a job from the board, closes it with a result and teaches the playbook what it learned.

  | Courtier | Role |
  | --- | --- |
  | Hakim | Mastermind: strategy, the knowledge base, and planning work for the others |
  | Vazir | Chief of staff: the board, deadlines, the morning brief |
  | Mostowfi | Treasurer: money, what falls due, the fuel gauges |
  | Rayzan | Strategist: pitches, pilots, pricing |
  | Rahyab | SEO analyst |
  | Mirza | Content writer |
  | Naqqash | Motion designer |
  | Pardeh-khan | Video producer |
  | Chapar | Outreach: partners, leads, client research |
  | Me'mar | Web builder |
  | Mohtaseb | QA inspector: launch audits, security first |

- **`/myworld:world`**, one command for the board, used inside Claude Code:

  | Command | What it does |
  | --- | --- |
  | `/myworld:world` | What waits on you in this project |
  | `/myworld:world all` | The whole world |
  | `/myworld:world log` | Report what this chat produced |
  | `/myworld:world ask <request>` | Put a job on the board |
  | `/myworld:world do 12` | Hand job 12 to its courtier now |
  | `/myworld:world run` | Work the board |
  | `/myworld:world open` | Open the 3D town |
  | `/myworld:world import` | Bring in past chats |
  | `/myworld:world setup` | Name your world and pick its civilisation |

  The world stays silent otherwise: it never announces itself in a chat you didn't ask it into.
- **The 3D town**, live.
  - Each house is a building with its stage, next steps, goal, numbers and courtiers.
  - Jobs show as courtiers walking to work, and new events arrive as birds bringing letters.
  - Cards wait in the Council for your *accept*, *later* or *reject*. Quests are your own to-do list.
  - It comes in 19 civilisations: Isfahan, Baghdad, Granada, Chang'an, Ming, Heian, Edo, Rome, a medieval town, Florence, Muscovy, St Petersburg, the Frontier, Boston, Art Deco Manhattan, Tenochtitlan, Oaxaca, Bahia and Brasília.
- **31 MCP tools** for houses, events, jobs, proposals, courtiers and their playbooks, quests, goals, fuel gauges and leads. They work from Claude Code, claude.ai or any MCP client.

## Install in Claude Code

You need [Node.js](https://nodejs.org) 18.17 or newer on your PATH.

```
/plugin marketplace add Kootiw/myworld
/plugin install myworld@myworld
```

On Claude Code 2.1.275 or newer you can do it in one step instead: `/plugin install myworld --marketplace Kootiw/myworld`.

Restart Claude Code, then type `/myworld:world setup`.

- Your world lives in `~/.myworld/world.json`, on your computer only. Set `MYWORLD_HOME` to keep it somewhere else.
- Sessions are logged from then on.
- To bring in the past, use `/myworld:world import`. For claude.ai chats, first ask for your data export (claude.ai → Settings → Privacy → Export data).

## One world everywhere: claude.ai, your phone, other computers

claude.ai cannot reach a file on your laptop, so to share one world you host it. Any small server or always-on computer works. It needs Node 18.17+ or Docker, and HTTPS in front.

```bash
git clone https://github.com/Kootiw/myworld && cd myworld
```

```bash
MYWORLD_PUBLIC_URL=https://world.example.com node plugin/server/bin/myworld.js serve
```

Or with Docker:

```bash
docker build -t myworld https://github.com/Kootiw/myworld.git
```

```bash
docker run -d --name myworld -p 127.0.0.1:4319:4319 -v myworld:/data -e MYWORLD_PUBLIC_URL=https://world.example.com myworld
```

`127.0.0.1:` keeps the server's plain-http port on that machine, so the only way in from outside is the HTTPS in front of it. Put it behind HTTPS. With [Caddy](https://caddyserver.com) on the same machine, for example:

```bash
caddy reverse-proxy --from world.example.com --to localhost:4319
```

Then print the token and the connection details. Use `docker exec myworld myworld token` with Docker, or:

```bash
node plugin/server/bin/myworld.js token
```

That prints what you need for each client:

- **claude.ai**: Settings → Connectors → *Add custom connector*, with the URL `https://world.example.com/mcp/<token>`.
- **Claude Code with the plugin**, on any computer:

  ```bash
  claude plugin install myworld@myworld --config world_url=https://world.example.com --config world_token=<token>
  ```

  For a plugin you already installed, use `claude plugin configure myworld@myworld` instead. The plugin's tools and hooks then use the hosted world.
- **Any other MCP client**: `https://world.example.com/mcp` with the header `Authorization: Bearer <token>`.
- **The 3D town**: open `https://world.example.com/?key=<token>` once. A cookie keeps you signed in for 30 days.

Clients reach a hosted world over `https://`. An address typed without one gets it. Plain `http://` works only for this computer (`localhost`, `127.0.0.1`). For a server on your own network without HTTPS, run `myworld connect http://<address>:4319 --token <token> --insecure` once on each computer. The plugin then accepts that address too, and the `myworld` command warns each time that the token and your chats cross the network unencrypted.

To move your local world to the server, copy `~/.myworld/world.json` into the server's world folder (its `~/.myworld`, or `MYWORLD_HOME`) while the server is stopped. With Docker, copy it into the container, then give it to the user the server runs as:

```bash
docker cp ~/.myworld/world.json myworld:/data/world.json
```

```bash
docker exec -u root myworld chown node:node /data/world.json
```

`myworld token --rotate` changes the token.

## The `myworld` command

The plugin runs it for you, but you can use it directly: `node plugin/server/bin/myworld.js <command>`, or `npx github:Kootiw/myworld <command>`.

| Command | What it does |
| --- | --- |
| `myworld status` | What is in the world, and where it lives |
| `myworld open` | Open the 3D town in your browser |
| `myworld import claude-code` | Bring in past Claude Code sessions (`--since YYYY-MM-DD`, `--dry-run`) |
| `myworld import claude-ai <export>` | Bring in a claude.ai data export (`.zip`, folder or `conversations.json`) |
| `myworld link <house> --path DIR` | Send a folder's sessions to a house (also `--repo owner/name`, `--claude-project NAME`) |
| `myworld serve` | Host the world (`--port`, `--host`, `--public-url`) |
| `myworld token [--rotate]` | The hosted world's token and how to connect to it |
| `myworld connect <url> --token T` | Use a hosted world from this computer (`--insecure` for plain http on your own network; `myworld disconnect` to stop) |
| `myworld backup [file]` | Copy the world file |

## Privacy

- **The world is a JSON file on your computer, unless you host it.** It is readable only by you (mode 600) and is backed up beside itself.
- **A chat is logged as a short line, not a transcript:** its first prompt, how many turns, the commits and the end of the last reply. A prompt that looks like it holds a key or password is replaced with a note.
- **You can turn chat logging off.** Ask Claude to set `log_chats` to false with `world_settings`.
- **The courtiers' standing orders:** nothing is sent, posted, published or paid without your word, and no passwords, keys or account numbers go into the world.
- **The token is a password.** Whoever has it can read and change your world.

## Develop

- The server has no dependencies. To run its tests: `cd plugin/server && npm test`.
- `node scripts/build-view.mjs` rebuilds `plugin/web` from the demo files at the root. Every patch it applies must match exactly once, and `--check` fails if the built view is out of date.
- `node scripts/build-agents.mjs` regenerates `plugin/agents/` from the court in `plugin/server/src/court.js`.
- `claude plugin validate ./plugin` checks the plugin.

## Licence

© 2026 Sidraw (Ali Malakouti Rad). All rights reserved.
This repository hosts the built demo and the MyWorld plugin. No licence is granted to copy, modify, redistribute or reuse any part of it, including the code, the artwork and the world designs.
