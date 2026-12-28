# herdr-coordinator

Mods for the [Herdr app](https://herdr.dev): one main worker (the COORDINATOR) hands tasks to other agents, and five menus at the top right collect what needs your attention.

**The interface is in Indonesian.** This page keeps the original button names and gives their meaning in English.

All names, projects, tickets and accounts in the screenshots are made up.

![Toolbar with the Inbox, Kanban, Jira, Issues, PR, Changes, Files, Search and Worker buttons](docs/screenshots/toolbar.png)

## Menus

### Inbox

A list of things waiting for you: to-dos, replies, reviews and decisions. You can write items yourself, or agents can add them with `inbox.py`. Send an item to a worker, and the worker reports its status on that same item. The Inbox button shows the number of open items.

![Inbox: a list of items on the left, the selected item with its status, notes and history on the right](docs/screenshots/inbox.png)

### Kanban and Worker

One card per worker, in the Idle, Research, Developing, Testing, Audit or Complete column. A red card means the worker is waiting for your decision or permission. **+ Tugaskan** (assign) gives a task to Claude Code, Gemini CLI, Codex or Antigravity, in a separate worktree if needed.

![Kanban: worker cards in six columns, one of them red because it needs a decision](docs/screenshots/kanban.png)

The sidebar shows the COORDINATOR and every worker, grouped by project. The **Worker** tab in the right panel holds a worker's report, history, Git state and estimated cost, and it is where you answer a worker's questions.

<img src="docs/screenshots/sidebar-worker.png" alt="Sidebar with the COORDINATOR and workers grouped by project" width="250">

The COORDINATOR is a Claude Code session that follows [`COORDINATOR.md`](mods/workers/COORDINATOR.md). To use your own instructions, put a copy at `~/.config/herdr-app/workers/COORDINATOR.md`. The shipped instructions tell it to answer in Indonesian, and workers are asked to update the board in Indonesian.

### Jira

Tasks assigned to you, tasks you created and the contents of a board, with search and an overdue marker. Send a task to a worker, or to the Inbox with **Kirim ke Inbox** (send to Inbox). This menu only reads Jira; it never changes anything there.

![Jira: tasks grouped by status on the left, the selected task on the right](docs/screenshots/jira.png)

### Issues

GitHub issues that are assigned to you, created by you or mention you, from your own and your organizations' repositories. Send an issue to a worker or to the Inbox.

![Issues: a list of issues on the left, the selected issue on the right](docs/screenshots/issues.png)

### PR

Pull requests that wait for your review, are ready to merge, have failing checks or have conflicts, with their diffs. You can ask a worker to review or fix one from here. Commenting, reviewing, merging, closing, changing draft state and updating the branch **really change GitHub**, and run only when you press their button.

![Pull Requests: a list of pull requests on the left, the selected one with its merge, check and review state on the right](docs/screenshots/pr.png)

### Claude and Google AI usage

`claude-usage` and `google-ai-quota` show your remaining quota in the bottom row; click one for details. They are not pictured here.

## Requirements

- macOS. The Jira menu uses the Keychain and `/usr/bin/open`; nothing here has been tried on other systems.
- The [Herdr app](https://herdr.dev), with `hc` and `herdr-app` on your PATH.
- `python3`.
- [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools), for the toolbar buttons, sidebar and panel. Without it, the five menus still open from the command palette.
- [GitHub CLI](https://cli.github.com) (`gh`), logged in, for Issues and PR.
- Claude Code for the COORDINATOR. Gemini CLI, Codex and Antigravity (`agy`) are optional.
- Git projects under `~/Projects`. To use another location, change `ROOT` in `mods/workers/workers.py`; the sidebar's grouping also uses `~/Projects` (`mods/workers/data.js`).

## Installation

Back up `~/.config/herdr-app` first. The commands below overwrite mods with the same name.

**1. Copy the mods.**

```sh
git clone https://github.com/mohikhwan/herdr-coordinator.git
cd herdr-coordinator
cp -R mods shared-ui ~/.config/herdr-app/
for m in inbox workers jira github-issues github-prs claude-usage google-ai-quota; do
  herdr-app check ~/.config/herdr-app/mods/$m
done
```

The menus now open from the command palette, or with a command such as `herdr-app do mod.open --name inbox`.

**2. Apply the Power Tools patches** (toolbar buttons, worker sidebar, Worker panel, bottom row). Do this after step 1, because the layout uses the mods above.

The patches were made against Power Tools commit [`25cb4bc`](https://github.com/stefanoginella/herdr-powertools/tree/25cb4bc7103e0bf929b3a4ce1039a84954729401) (December 8, 2026). On newer versions, parts of them fail and need to be adapted by hand. Try them first without changing anything:

```sh
for p in tabs-names spaces-sidebar layout; do
  patch -p1 --dry-run -d ~/.config/herdr-app < patches/$p.patch
done
```

If everything applies, run it again without `--dry-run`, then switch to the layout with `herdr-app do layout.switch --name herdr-powertools`.

| Patch | Changes |
|---|---|
| `tabs-names.patch` | Adds the Inbox, Kanban, Jira, Issues, PR and Worker buttons, adds space between buttons, removes the Editor button |
| `spaces-sidebar.patch` | Lets the Spaces list fold |
| `layout.patch` | Adds the worker block in the sidebar, the Worker panel and the quotas in the bottom row; removes the usage block from the sidebar and hides the agents list |

**3. Connect Jira** (optional). Open the Jira menu and enter your site URL, email and API token on the connection screen.

## Data and credentials

This repo contains no personal data or tokens. When you use the mods:

- **Jira:** the token is kept in the macOS Keychain. The site, email and account name are kept in `~/.config/herdr-app/jira/connection.json`.
- **GitHub:** uses your `gh` login; the mods store no token.
- **`claude-usage`** reads your Claude Code login token from the Keychain or `~/.claude/.credentials.json` to ask `api.anthropic.com` for your usage. It passes that token to `curl` as an argument, so the token is briefly visible in your computer's process list.
- **`google-ai-quota`** runs `agy usage --json`, and reads Antigravity's log and login file to show which account is in use.
- **Inbox and workers** are stored in `~/.config/herdr-app/inbox/` and `~/.config/herdr-app/workers/`.
- **Claude workers** may run the tracker's commands (`workers.py`) without asking each time. All other permissions follow your Claude Code settings.

## Changing the shared look

A Herdr mod can't import another mod's files. The style shared by the five menus therefore lives in `shared-ui/` and is copied into each mod:

```sh
python3 shared-ui/sync.py          # copy
python3 shared-ui/sync.py --check  # only check
```

## License

[MIT](LICENSE), except for the files in [`patches/`](patches), which remain under the Apache License 2.0.

## Credits

The three patches change files from [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools) (Copyright 2026 Stefano Ginella, Apache License 2.0), some of which derive from Herdr. Its license and NOTICE are in [`patches/`](patches) and apply to those patches.
