# herdr-coordinator

Mods and a layout for the [Herdr app](https://herdr.dev). A main worker (a COORDINATOR) hands tasks to other agents, and seven menus at the top right collect what needs your attention.

The interface is available in **Indonesian** (the default) and **English**. Choose one with the flag at the right of the bottom row. The screenshots show English. Text you or an agent wrote is never translated.

All names, projects, tickets, messages and accounts in the screenshots are made up.

![Toolbar with the Inbox, Kanban, Slack, Jira, Sentry, Issues, PR, Changes, Files, Search and Worker buttons](docs/screenshots/toolbar.png)

## Menus

### Inbox

A list of things waiting for you: to-dos, replies, reviews and decisions. You can write items yourself, or agents can add them with `inbox.py`. Each item has a status (Todo, In progress, Waiting, Done) and labels that you make yourself. Send an item to a worker, and the worker reports on that same item; only you mark it as done. Search, or filter by kind, status and one or more labels. The Inbox button shows the number of open items.

![Inbox: a list of items on the left, the selected item with its status, notes and history on the right](docs/screenshots/inbox.png)

### Kanban and Worker

The Kanban has two tabs. **Inbox** shows the Inbox items by status; drag a card to another column to change it, and filter them by label and project. **Workers** has one card per worker, in the Idle, Research, Developing, Testing, Audit or Complete column. A red mark means the worker is waiting for your decision or permission. The **+** beside Workers in the sidebar gives a task to Claude Code, Gemini CLI, Codex or Antigravity, in a separate worktree if needed.

![Kanban: worker cards in six columns, filters by coordinator and project, one card red because it needs a decision](docs/screenshots/kanban.png)

The sidebar shows your coordinators and every worker, grouped by project. The one whose tab is open is outlined. The **Worker** panel on the right starts with an overview: a greeting, active workers (a small robot works while one is active, and rests otherwise), today's estimated cost, issues and pull requests to review. Below it are your coordinators and everything that waits for you. Opening a worker shows its report, history, Git state and estimated cost.

Click the cost to see tokens, estimated cost and commits by session, for today, this week or this month, with totals for Antigravity, Claude and Codex. Click a column title to sort. The cost is what the tokens would cost at API prices, not what your subscription bills; Gemini CLI is not counted. Click the workers figure to see every open worker and its status.

<img src="docs/screenshots/sidebar-worker.png" alt="Sidebar with two coordinators and their workers grouped by project" width="250"> <img src="docs/screenshots/worker-panel.png" alt="Worker panel with the greeting card, four figures, two coordinators, a permission request and a decision" width="380">

**Permissions and decisions.** When a worker asks for permission, the panel shows the command with **Allow once** and **Refuse**. When it asks for a decision, it shows the options the worker gave. When an agent asks whether it may work in a new folder, the panel shows the folder with **Trust folder** and **Refuse**. An answer is sent only when you click it. Nothing is approved automatically, there is no "approve all", and the tracker refuses answers from a coordinator. The buttons read the permission prompts of Claude Code and Antigravity; for other agents, or a prompt they don't recognize, use **Open worker** and answer in the terminal.

**Several coordinators.** You can have more than one, each with its own name, icon and agent. A worker belongs to the coordinator that started it and reports only to that one. Only you can add, change or remove coordinators and move workers between them.

A coordinator follows [`COORDINATOR.md`](mods/workers/COORDINATOR.md). To use your own instructions, put a copy at `~/.config/herdr-app/workers/COORDINATOR.md`. The shipped instructions tell it to answer in Indonesian, and workers are asked to update the board in Indonesian, whichever interface language you choose.

**The greeting card** shows a name and the weather only if you fill them in with its gear button. Its picture follows the time of day and the weather, and moves while the Herdr window is active. That redraws the window all the time and takes some CPU; Reduce Motion in the macOS settings stops it and the robot.

### Clock

A digital clock under the Spaces list, with a short saying that changes every hour. The icons beside its title switch to a **pomodoro** (25/5, 50/10 or 15/3 minutes of work and break, with a notification and a sound) or a **stopwatch**. Both keep counting while the clock is folded or the app is closed. Click the title to fold it; drag its top edge to change its height.

### Slack

Your DMs, and the threads that mention you, that you follow or that you started, with what is unread and what still needs an answer. Messages are shown newest first. This menu only reads: it sends no messages or reactions and marks nothing as read.

- **DMs:** the number counts every DM in Slack's list, except those found to have no messages. The tab starts with the 8 newest, and **Load more** adds 8 at a time. Older unread ones that were found are listed above them.
- **Send to Inbox:** tick the messages you want, up to 30 per item; the newest one is ticked at first. A preview shows what goes in, oldest first, and marks messages that are cut because the item gets too long. Messages in an open Inbox item are marked and can't be picked again, but others from the same thread or DM can become a new item.

![Slack: conversations that need attention on the left, the selected thread on the right with two messages ticked for the Inbox](docs/screenshots/slack.png)

### Jira

Tasks assigned to you, tasks you created and the contents of a board, with search and an overdue marker. Send a task to a worker or to the Inbox. This menu only reads Jira; it never changes anything there.

![Jira: tasks grouped by status on the left, the selected task on the right](docs/screenshots/jira.png)

### Sentry

Unresolved issues and the ones assigned to you, by project, period and order, with the release and stack trace of the latest event. Send an issue to a worker or to the Inbox. This menu only reads Sentry.

![Sentry: unresolved issues on the left, the selected issue with its events, users and release on the right](docs/screenshots/sentry.png)

### Issues

GitHub issues that are assigned to you, created by you or mention you, from your own and your organizations' repositories. Send an issue to a worker or to the Inbox.

![Issues: a list of issues on the left, the selected issue on the right](docs/screenshots/issues.png)

### PR

Pull requests that wait for your review, are ready to merge, have failing checks or have conflicts, with their diffs. You can ask a worker to review or fix one from here. Commenting, reviewing, merging, closing, changing draft state and updating the branch **really change GitHub**, and run only when you press their button.

![Pull Requests: a list of pull requests on the left, the selected one with its merge, check and review state on the right](docs/screenshots/pr.png)

### Top-right buttons

**Settings > Look > Top-right buttons > Customize…** (or **Top-right buttons** in the command palette) turns each button on or off and chooses between icons with names and icons only. Turning a button off keeps that menu's data and connection.

<img src="docs/screenshots/toolbar-settings.png" alt="Top-right buttons: a switch for the button names and one for every button" width="320">

### Google AI, Claude and Codex usage

`google-ai-quota`, `claude-usage` and `codex-usage` show your remaining quota in the bottom row; click one for details, or hide them in Settings > Look. They are not pictured here.

## Requirements

- macOS. The Slack, Jira and Sentry menus use the Keychain and `/usr/bin/open`; nothing here has been tried on other systems.
- The [Herdr app](https://herdr.dev), with `hc` and `herdr-app` on your PATH.
- `python3`.
- [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools), for the layout with its toolbar buttons, sidebar and panel. Without it, the menus still open from the command palette.
- [GitHub CLI](https://cli.github.com) (`gh`), logged in, for Issues and PR.
- Claude Code, Gemini CLI, Codex or Antigravity (`agy`) for coordinators and workers. A coordinator uses Claude Code unless you choose another agent.
- Optional: a Slack workspace where you may install an app, a Jira Cloud account, a Sentry account.
- Git projects under `~/Projects`. To use another location, change `ROOT` in `mods/workers/workers.py`; the sidebar's grouping also uses `~/Projects` (`mods/workers/data.js`).

## Installation

Back up `~/.config/herdr-app` first. The commands below overwrite mods with the same name. Coming from v0.1.1 or older? Read [Upgrading](#upgrading-from-v011) first.

**1. Copy the mods.**

```sh
git clone https://github.com/mohikhwan/herdr-coordinator.git
cd herdr-coordinator
cp -R mods shared-ui ~/.config/herdr-app/
for m in inbox workers slack jira sentry github-issues github-prs claude-usage codex-usage google-ai-quota language toolbar-settings clock; do
  herdr-app check ~/.config/herdr-app/mods/$m
done
```

The menus now open from the command palette, or with a command such as `herdr-app do mod.open --name inbox`.

**2. Apply the Power Tools patches and add the layout.** Install Power Tools first, and do step 1 before this one, because the layout uses the mods above.

The patches were made against Power Tools commit [`25cb4bc`](https://github.com/stefanoginella/herdr-powertools/tree/25cb4bc7103e0bf929b3a4ce1039a84954729401) (December 8, 2026). **They don't fully apply to newer versions**: parts of both fail there and need to be adapted by hand. Try them first without changing anything:

```sh
for p in tabs-names spaces-sidebar; do
  patch -p1 --dry-run -d ~/.config/herdr-app < patches/$p.patch
done
```

If everything applies, run it again without `--dry-run`. Then add the layout and switch to it:

```sh
cp layouts/herdr-coordinator.json layouts/herdr-coordinator.svg ~/.config/herdr-app/layouts/
herdr-app do layout.switch --name herdr-coordinator
```

| File | What it does |
|---|---|
| `patches/tabs-names.patch` | Adds the Inbox, Kanban, Slack, Jira, Sentry, Issues, PR and Worker buttons and their settings, adds space between buttons, removes the Editor button |
| `patches/spaces-sidebar.patch` | Lets the Spaces list fold, and adds the interface language |
| `layouts/herdr-coordinator.json` | A layout of its own, based on the Power Tools one: coordinators, workers and a clock in the sidebar, the Worker panel, and quotas and language in the bottom row. Your other layouts stay as they are |

**3. Connect the services you use** (all optional). Each menu has a connection screen; enter the token there, never in a chat with an agent.

- **Slack:** choose **Create the app in Slack…**. It opens Slack with the app from [`manifest.json`](mods/slack/manifest.json) filled in, which has only read permissions. Create it, install it to your workspace, then copy the **User OAuth Token** (`xoxp-…`) from **OAuth & Permissions**. Your workspace may require an admin's approval. Bot tokens and browser session tokens are refused.
- **Jira:** your site URL, email and an API token.
- **Sentry:** your organization's address and a personal token with only the `org:read` and `event:read` scopes (Organization: Read, Issue & Event: Read).
- **GitHub:** run `gh auth login`.

### Upgrading from v0.1.1

The old patches must come off before the new ones go on. In your clone, before step 1:

```sh
git pull --tags
for p in tabs-names spaces-sidebar layout; do
  git show v0.1.1:patches/$p.patch | patch -R -p1 --dry-run -d ~/.config/herdr-app
done
```

If everything applies, run the loop again without `--dry-run`, then follow the installation from step 1. This also returns the `herdr-powertools` layout to its original form. Your Inbox, workers and Jira connection are kept.

## Data and credentials

This repo contains no personal data or tokens. When you use the mods:

- **Slack, Jira and Sentry:** the tokens are kept only in the macOS Keychain (`herdr-app-slack`, `herdr-app-jira`, `herdr-app-sentry`). The address and account name, and your email for Jira, are kept in `connection.json` under `~/.config/herdr-app/slack/`, `jira/` and `sentry/`. **Disconnect** on the connection screen removes the token.
- **Slack messages** are not written to disk, except the ones you tick and send to the Inbox: their text, author, time, link and the names of attached files are kept in the Inbox item, with the name of the DM or channel. `slack/limits.json` only holds how long Slack asked to wait.
- **Sentry events** can hold data about your users. The menu leaves out users, requests, headers, cookies, breadcrumbs and local variables, masks what looks personal or secret in the rest, and writes no event to disk. Masking can miss things.
- **What you send to a worker** goes to that agent's provider, like anything else you type to it.
- **Weather:** nothing is requested until you search for a city. Then the name you typed and the city's rounded coordinates go to [Open-Meteo](https://open-meteo.com). Your location is never detected.
- **GitHub:** uses your `gh` login; the mods store no token.
- **`claude-usage`** reads your Claude Code login token from the Keychain or `~/.claude/.credentials.json` to ask `api.anthropic.com` for your usage. The request is sent from inside the Herdr app, so the token does not appear in your computer's process list.
- **`codex-usage`** reads Codex's login from `~/.codex/auth.json` and asks `chatgpt.com` for your usage, also from inside the Herdr app. OpenAI does not document this service, so it may change.
- **`google-ai-quota`** runs `agy usage --json`, and reads Antigravity's log and login file to show which account is in use.
- **Cost and commits** are counted on your computer, from the session files of Claude Code, Antigravity and Codex and from your Git repositories. Only figures and model names are taken from them, and nothing is sent. The files of Antigravity and Codex have no documented format, so an update of either may stop its count.
- **Inbox and workers** are stored in `~/.config/herdr-app/inbox/` and `~/.config/herdr-app/workers/`, with copies of the worker list in `workers/backup/`.
- **Claude coordinators and workers** may run the tracker's commands (`workers.py`) without asking each time. All other permissions follow your Claude Code settings.

## Changing the mods

A Herdr mod can't import another mod's files. The style and translations shared by the menus therefore live in `shared-ui/` and are copied into each mod. The Indonesian text in the code is the key; each mod's `en.js` holds the English.

```sh
python3 shared-ui/sync.py          # copy
python3 shared-ui/sync.py --check  # only check, also for missing translations
```

The worker tracker has tests, which use a temporary folder and made-up data:

```sh
python3 -m unittest discover -s mods/workers/tests
```

## License

[MIT](LICENSE), except for the files in [`patches/`](patches) and [`layouts/herdr-coordinator.json`](layouts/herdr-coordinator.json), which remain under the Apache License 2.0.

## Credits

The patches change files from [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools) (Copyright 2026 Stefano Ginella, Apache License 2.0), and the layout is a modified copy of its layout; some of them derive from Herdr. The license and NOTICE of Power Tools are in [`patches/`](patches), and [`layouts/NOTICE`](layouts/NOTICE) lists the changes to the layout.
