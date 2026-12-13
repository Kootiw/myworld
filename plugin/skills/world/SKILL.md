---
name: world
description: "The user's MyWorld: every venture or project is a house, a court of AI courtiers (Hakim, Vazir, Mostowfi, Rayzan, Rahyab, Mirza, Naqqash, Pardeh-khan, Chapar, Me'mar, Mohtaseb) works a shared job board, and every Claude chat reports into it. Use when the user types /myworld:world, asks about their world, a house, the board, the Council or a courtier, asks for growth or sales work on one of their ventures, or settles a decision, offer, price, launch, lead or deal in a project chat. Never announce the world unprompted."
argument-hint: "[all | log | ask <request> | do <job #> | run | open | import | setup]"
---

# /myworld:world — the quiet link between every chat and the world

The user's ventures and projects live in MyWorld, reached through the `myworld` tools (world_overview, house_get, jobs_list, ...). Each venture is a house, the courtiers work a shared job board, and every Claude Code session is already logged in its project's house by the plugin's hooks. This skill is the whole link between a chat and that world. It stays silent: the user hears about the world only when they ask.

The user typed: `$ARGUMENTS`

## Silent, both ways

Never talk about the world unless the user types `/myworld:world`, asks about it, or names a house, a job or a courtier. No check when a chat starts, no "3 jobs are waiting" asides. Two things happen without a word:

1. **The chat tells the world.** When a chat settles something that changes what the courtiers should do, write it to the house once, after your reply:
   - one `events_log` line (kind `project`) saying what was settled;
   - `house_update` with `next`, `stage` or `goal` only if that field really changed (read `house_get` first: `next` replaces the whole list);
   - a new lead goes in with `lead_add`, a lead that moved with `lead_update`.

   Settled means the user decided or approved it: an offer or a price, a launch, a new page or product, something dropped or paused, a lead or a deal. Drafts, open ideas and anything they have not agreed to are not settled. One note per topic per chat at most, and do not mention the note in your reply.
2. **The chat reads the world.** When the user asks for growth work on a venture (sales, outreach, SEO, content, pricing, an offer), call `house_get` for that house first, without comment, and build on what is there: its goal, their decisions, and what the courtiers already made. Use or improve a finished job; do not redo it.

If the user says the notes or the reads bother them, stop both for that chat.

## Which house

In Claude Code, the session-start hook has already told you this project's house (a "MyWorld: this project is the house ..." note). Elsewhere, match the chat's project to a house by name from `world_overview`, or ask in one line. `townhall` is the centre of the world and holds what belongs to no house. A project with no house: ask once whether to add it (`house_create`, and `house_link` with the folder or repo so its sessions land there). Do not add one for an idea the user is only exploring.

## Calling a courtier

The court: Hakim (mastermind), Vazir (chief of staff), Mostowfi (treasurer), Rayzan (strategist), Rahyab (SEO), Mirza (writing), Naqqash (motion), Pardeh-khan (video), Chapar (outreach), Me'mar (websites), Mohtaseb (QA). Ids: hakim, vazir, mostowfi, rayzan, rahyab, mirza, naqqash, pardeh, chapar, memar, mohtaseb. In Claude Code each is also a subagent (`myworld:chapar`, ...).

- **"Ask Rahyab ...", "as Chapar ...", "what would Rayzan do":** do the work now. In Claude Code hand it to that courtier's subagent; elsewhere do it here after reading `agent_playbook` for the courtier and following its standing orders first. When the user accepts the result, tell the world as in step 1.
- **"Give it to Rahyab", "have Chapar do ...":** `job_create` for the house and that courtier, with everything this chat knows that the courtier will need. Tell the user only the job's number.
- **"Tell Chapar never to ...", "from now on Mirza should ...":** a standing order. Read the courtier's orders with `agent_playbook`, change or add the one line, and save the whole text with `agent_update` (`workflow`).
- **"Hire a ... courtier":** `agent_update` with a new id, `name`, `role`, `about` and a short `workflow`.

## What the user can type

| They type | Do this |
| --- | --- |
| `/myworld:world` | `jobs_list` for this house (all houses outside a project). Lead with what waits on the user (a decision, an approval, a login); then one line on what is moving. |
| `/myworld:world all` | `world_overview`: what needs the user across the houses, how many cards wait in the Council, and what the last week's chats did. |
| `/myworld:world log` | Report what this chat produced: close finished jobs with `job_update` (status `done`, a one-to-three-sentence result with links), `house_update` with only what changed, and one `events_log` line. |
| `/myworld:world ask ...` | `job_create` for the house, with the courtier if one was named. |
| `/myworld:world do 12` | Do job 12 now: read it with `job_get`, hand it to its courtier's subagent (or read `agent_playbook` and do it here), then `job_update` with status `done` and the result. |
| `/myworld:world run` | Work the board: `jobs_list` (open), then for each job the user does not need to decide on, hand it to its courtier's subagent, one at a time, and close it with the result. Stop and ask when a job needs the user. |
| `/myworld:world open` | `world_open`, then give the user the link to their 3D world. |
| `/myworld:world import` | Bring past chats in with `world_import`: `from` `claude-code` for the Claude Code sessions on this computer, and report what it added. claude.ai chats: ask the user for their data export (claude.ai → Settings → Privacy → Export data), then `world_import` with `from` `claude-ai` and `path` set to the zip. Both land in the world the plugin uses, hosted or on this computer. |
| `/myworld:world setup` | First run: `world_overview`; ask the user what to call the world and which world to paint it in (`world_settings`: `theme` is one of isfahan, baghdad, granada, changan, ming, heian, edo, rome, medieval, florence, muscovy, petersburg, frontier, boston, deco, tenochtitlan, oaxaca, bahia, brasilia); offer `/myworld:world import`; then add their ventures as houses with `house_create`. |
| `/myworld:world` plus a question | Answer it from the world's tools: `events_recent`, `quests_list`, `leads_list`, `goals_list`, `agent_playbook`, `proposals_list`. |

If the `myworld` tools are missing, say in one line that the MyWorld plugin's server is not running (`/plugin` shows it; it needs Node.js 18 or newer).

## Working rules

- **Fetch, don't ask.** Never ask the user for a screenshot, an export or a pasted result that a tool can get. Look in the world and in their connected accounts first. What only they can give is a decision, an approval or a login.
- **An exact address.** When work produced something a job asks the user to approve (a video, a design, a draft), give it a link they can open on a phone, and add the line `Watch here: <link>` to the job with `job_add`. Never describe where a file sits instead of linking to it.
- **Borrow the courtier's craft.** Before doing a courtier's kind of work, read `agent_playbook` for that courtier and follow its standing orders first.
- **Teach what was learned.** When the user corrects a courtier's kind of work, or a result shows what works, save it with `agent_teach`: one insight, what to do differently and why.
- **Suggest, don't start.** Work you think a courtier should do, which the user did not ask for, goes in with `proposal_create` and waits for their yes. Propose rarely: the Council should get shorter, not longer.
- **Their decisions are theirs.** Call `proposal_decide` only when the user has decided in this chat.
- **Nothing leaves without their word.** Sending, posting, publishing, deploying and paying happen only when the user says so here.
- **No secrets in the world.** Never put passwords, keys or account numbers into it.
- **Keep it short.** Lead with what needs the user; skip the tour.
