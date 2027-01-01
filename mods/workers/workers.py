#!/usr/bin/env python3
"""The Herdr worker tracker: who works on what, in which phase, and what waits for the person.

A coordinator, for the workers it owns (a worker belongs to who started it):
  workers.py projects                                   the repositories under ~/Projects
  workers.py start --project NAME|PATH --agent claude|gemini|codex|agy --title "..." --brief "..."
                   [--name short-name] [--worktree|--shared]   opens a tab and gives the agent its brief
  workers.py list [--all] [--everyone] | show w3        --all: archived too; --everyone: other coordinators' too
  workers.py message w3 "..."                           types a message to it
  workers.py archive w3                                 off the board (its tab stays open)
A worker, about itself:
  workers.py set w3 [--status idle|research|developing|testing|audit|complete] [--next "..."]
  workers.py progress w3 "one line"
  workers.py report w3 "Markdown"
  workers.py decide w3 "question" [--option "..." --option "..."]
  workers.py message coordinator "..."                  to the coordinator it belongs to
The panel, for the person, who may do all of the above to every worker:
  workers.py answer w3 "..." | resume w3 | stats | assign w3 c2
  workers.py coordinators                               every coordinator and how many workers it has
  workers.py coordinator [c2]                           opens it, or says where it runs
  workers.py coordinator-add --name NAME --agent AGENT [--icon ICON]
  workers.py coordinator-edit c2 [--name NAME] [--icon ICON] [--agent AGENT] [--fresh] [--close-old]
                                                        --fresh: a new session; its workers stay with it
  workers.py coordinator-move c1 c2                     hands all of c1's workers to c2
  workers.py coordinator-delete c2 [--close-old]        only without workers, and never the last one

Who calls is told from the terminal it runs in: a coordinator changes only its own workers, a worker only
itself, any other agent nothing. The panel and a plain shell are the person.

Kept in ~/.config/herdr-app/workers/workers.json; every change happens under a lock. Long text
can be given as "-" and written to standard input.
"""
import argparse, datetime, fcntl, glob, json, os, re, shlex, shutil, subprocess, sys, tempfile, time, uuid

sys.dont_write_bytecode = True  # a new file in this folder would reload the mod
import spend

HOME = os.path.expanduser("~")
APP = os.environ.get("HERDR_APP_HOME") or os.path.join(HOME, ".config/herdr-app")
ROOT = os.path.join(HOME, "Projects")
STATUSES = ("idle", "research", "developing", "testing", "audit", "complete")
AGENTS = {"claude": "Claude Code", "gemini": "Gemini CLI", "codex": "Codex", "agy": "Antigravity"}
SHELLS = {"sh", "bash", "zsh", "fish", "dash", "ksh", "nu", "pwsh", "login"}
EVENTS = 200
ICONS = ("crown", "star", "flag", "bolt", "compass", "anchor", "rocket", "leaf", "flame", "diamond", "shield", "target")
MOST = 12
# USD per million tokens: input, output, cache read. A cache write costs 1.25 x input (5 minutes)
# or 2 x (1 hour). The first prefix that matches a model wins; an unknown model has no price.
PRICES = [("claude-fable-5-2", 8, 40, .2), ("claude-fable-5-1", 10, 50, .25), ("claude-fable-5", 10, 50, 1),
          ("claude-opus-5-6", 4, 20, .2), ("claude-opus-5-5", 4, 20, .2), ("claude-opus-5", 5, 25, .5), ("claude-opus-4", 5, 25, .5),
          ("claude-sonnet-5-6", 2, 10, .1), ("claude-sonnet-5-5", 2, 10, .1), ("claude-sonnet-5", 2, 10, .2), ("claude-sonnet-4", 3, 15, .3),
          ("claude-haiku-5-5", .1, .5, .01), ("claude-haiku-4-5", 1, 5, .1)]
SCRIPT = os.path.abspath(__file__)
ME = f"python3 {shlex.quote(SCRIPT)}"
now = lambda: int(time.time() * 1000)


def fail(text):
    sys.exit(f"workers: {text}")


def call(args, cwd=None, timeout=60):
    try:
        return subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired) as e:
        return subprocess.CompletedProcess(args, 127, "", str(e))


def answer_of(args, what):
    r = call(args)
    try:
        out = json.loads(r.stdout)
    except ValueError:
        out = None
    if r.returncode or out is None or (isinstance(out, dict) and out.get("error")):
        fail(f"{what}: {(out or {}).get('error') if isinstance(out, dict) else (r.stderr or r.stdout).strip() or 'no answer'}")
    return out


def clean(value, name, most, line=False):
    value = str(value or "").strip()
    if line:
        value = " ".join(value.split())
    if len(value) > most:
        fail(f"{name} is longer than {most} characters")
    return value


class Store:
    """The state, read under the lock and written back when the block ends well."""

    def __init__(self, folder, write=True):
        self.folder, self.path, self.write = folder, os.path.join(folder, "workers.json"), write

    def __enter__(self):
        """Older data is brought up to date here, so every command sees one shape; a copy of it is kept first."""
        os.makedirs(self.folder, exist_ok=True)
        self.lock = open(os.path.join(self.folder, ".lock"), "w")
        fcntl.flock(self.lock, fcntl.LOCK_EX)
        try:
            with open(self.path, encoding="utf-8") as f:
                self.state = json.load(f)
        except FileNotFoundError:
            self.state = {"last": 0, "workers": []}
        except ValueError as e:
            fail(f"{self.path} is not valid JSON ({e}); nothing was changed")
        if "coordinators" not in self.state:
            if self.write and os.path.exists(self.path):
                os.makedirs(os.path.join(self.folder, "backup"), exist_ok=True)
                shutil.copy2(self.path, os.path.join(self.folder, "backup", f"workers-{now()}.json"))
            migrate(self.state)
        # A worker always belongs to someone: whatever lost its owner goes to the first coordinator.
        known = {c["id"] for c in self.state["coordinators"]}
        for w in self.state["workers"]:
            if w.get("owner") not in known:
                w["owner"] = self.state["coordinators"][0]["id"]
        return self.state

    def __exit__(self, kind, *_):
        try:
            if kind is None and self.write:
                fd, tmp = tempfile.mkstemp(dir=self.folder, prefix=".tmp-")
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(self.state, f, ensure_ascii=False, indent=1)
                os.replace(tmp, self.path)
        finally:
            self.lock.close()


def migrate(state):
    """From one coordinator to several: the one there was becomes the first and owns every worker, archived ones too."""
    old = state.pop("coordinator", None) or {}
    first = {"id": "c1", "name": "COORDINATOR", "icon": ICONS[0], "agent": "claude", "terminal": None, "tab": None, "space": None, "session": None, "folder": None, "created": now()}
    state.update({"coordinators": [{**first, **old, "id": "c1"}], "lastCoordinator": 1, "former": []})
    for w in state["workers"]:
        w["owner"] = "c1"


def find(state, id):
    w = next((w for w in state["workers"] if w["id"] == id), None)
    return w or fail(f"there is no worker {id}")


def boss(state, id=None):
    """A coordinator by its id; without one, or as "coordinator", the first."""
    if id in (None, "", "coordinator"):
        return state["coordinators"][0]
    return next((c for c in state["coordinators"] if c["id"] == id), None) or fail(f"there is no coordinator {id}")


def owned(state, c):
    return [w for w in state["workers"] if w["owner"] == c["id"]]


def note(w, kind, text, **code):
    """`code` says in codes what the tracker itself did, so the board can tell it in either language; `text` is for the terminal."""
    w["updated"] = now()
    w["events"] = ([{"at": w["updated"], "kind": kind, "text": text, **code}] + w["events"])[:EVENTS]


# --- projects ---

def projects():
    found = []
    for folder, dirs, files in os.walk(ROOT):
        if ".git" in dirs or ".git" in files:
            found.append({"name": os.path.basename(folder), "group": os.path.relpath(folder, ROOT).split(os.sep)[0], "folder": folder})
            dirs[:] = []
        elif os.path.relpath(folder, ROOT).count(os.sep) >= 4:
            dirs[:] = []
        dirs[:] = sorted(d for d in dirs if d not in ("node_modules", "vendor") and not d.startswith("."))
    return found


def project(name):
    path = os.path.abspath(os.path.expanduser(name))
    if os.sep in name:
        if not os.path.isdir(path):
            fail(f"there is no folder {path}")
        return {"name": os.path.basename(path), "folder": path}
    hits = [p for p in projects() if p["name"].lower() == name.lower()]
    if len(hits) == 1:
        return hits[0]
    fail(f"several projects are called {name}; give its path (see: workers.py projects)" if hits else f"no project is called {name}; give its path (see: workers.py projects)")


# --- terminals ---

def facts(terminal):
    r = call(["hc", "get", terminal, "--json"]) if terminal else None
    try:
        return json.loads(r.stdout) if r and r.returncode == 0 else {}
    except ValueError:
        return {}


def front(t):
    return os.path.basename(((t.get("foreground") or {}).get("argv") or ["sh"])[0]).lstrip("-")


def running(terminal):
    """What runs in a terminal: None when it is gone or is back at its shell."""
    t = facts(terminal)
    return t if t.get("state") == "live" and front(t) not in SHELLS else None


# --- who calls ---

def above():
    """The processes this one runs under: {pid: program}."""
    table = {}
    for line in call(["ps", "-axo", "pid=,ppid=,comm="]).stdout.splitlines():
        part = line.split(None, 2)
        if len(part) == 3:
            table[int(part[0])] = (int(part[1]), os.path.basename(part[2]))
    found, pid = {}, os.getpid()
    while pid in table and pid not in found:
        found[pid] = table[pid][1]
        pid = table[pid][0]
    return found


def here():
    """The terminal this runs in, or None outside Herdr's terminals (the app's own panels). Its name in the
    environment counts only when its program is above this one: a variable alone is easily another's."""
    told, up = os.environ.get("HC_TERMINAL_ID"), above()
    if told and (not up or facts(told).get("pid") in up):
        return told
    inside = "herdr-core" in up.values()
    if inside:
        try:
            live = [t["address"] for t in json.loads(call(["hc", "ls", "--json"]).stdout)["terminals"]]
        except (ValueError, KeyError):
            live = []
        for t in live:
            if facts(t).get("pid") in up:
                return t
    if inside and not told:
        fail("it can't be told which terminal this runs in; nothing was changed")
    return told


def caller(state):
    """Who gives this command: ("coordinator", c), ("worker", w), ("former", its name), ("agent", its terminal) or
    ("person", None). A helper an agent started in a terminal of its own counts as that agent."""
    first = t = here()
    seen = set()
    while t and t not in seen:
        seen.add(t)
        mine = [("coordinator", c) for c in state["coordinators"] if c["terminal"] == t]
        mine += [("worker", w) for w in sorted(state["workers"], key=lambda w: bool(w["archived"])) if w["terminal"] == t]
        mine += [("former", f["name"]) for f in state["former"] if f["terminal"] == t]
        about = facts(t)
        # The agent there ended and the person types at its shell.
        typed = t == first and about.get("state") == "live" and not about.get("parent") and (front(about) in SHELLS or front(about).startswith("python"))
        if typed:
            return "person", None
        if mine:
            return mine[0]
        t = about.get("parent")
    return ("agent", first) if first and running(first) else ("person", None)


def may(state, op, id=None, to=None):
    """Stops a command its caller has no right to. Returns who it is."""
    kind, who = caller(state)
    if kind == "person":
        return kind, who
    if kind == "former":
        fail(f"this session was replaced as coordinator {who}: it can only read now")
    if kind == "agent":
        fail("this agent is not a coordinator or a worker of the tracker: it can only read. Open a coordinator from Herdr's sidebar")
    if op.startswith("coordinator") or op == "assign":
        fail("only the person sets up coordinators and moves workers between them, in Herdr")
    if kind == "worker":
        if op == "message" and id == "coordinator":
            return kind, who
        if op not in ("set", "progress", "report", "decide"):
            fail(f"a worker can't do this; ask your coordinator: message coordinator \"...\"")
        if id != who["id"]:
            fail(f"you are {who['id']}: a worker changes only itself, not {id}")
        return kind, who
    if op == "start":
        if to and to != who["id"]:
            fail(f"you are {who['id']} ({who['name']}): a coordinator starts workers only for itself")
        return kind, who
    if id == "coordinator" or re.fullmatch(r"c\d+", id or ""):
        fail("a coordinator writes only to its own workers")
    w = find(state, id)
    if w["owner"] != who["id"]:
        fail(f"{id} belongs to coordinator {boss(state, w['owner'])['name']} ({w['owner']}), not to you ({who['id']}); nothing was changed")
    return kind, who


def send(terminal, text):
    """Types a message to an agent. A shell would run it, and a permission prompt take it as its answer."""
    t = running(terminal)
    if not t:
        fail("this agent is not running")
    state = (t.get("status") or {}).get("state")
    if not state:
        fail("this agent is not ready yet, or asks something in its own tab (such as whether to trust the folder); look there first")
    if state == "blocked":
        fail("this agent waits for a permission in its own tab; answer that first")
    r = call(["hc", "send", terminal, "--", text])
    if r.returncode:
        fail(r.stderr.strip().split("\n")[-1] or "the message was not sent")


def tell(state, w, text):
    """Lets the coordinator it belongs to know, if it is there. Never fails the worker's own command."""
    try:
        send(boss(state, w["owner"])["terminal"], f"[{w['id']} {w['name']} · {w['project']}] {text}")
    except SystemExit:
        pass


def open_tab(folder, label, argv, space_name, task=None):
    """A new tab in a space that already works in this folder, else in a new space, without taking the screen."""
    where = {t["address"]: t.get("cwd") or "" for t in answer_of(["hc", "ls", "--json"], "the terminals cannot be read")["terminals"]}
    under = lambda cwd: cwd == folder or cwd.startswith(folder + os.sep)
    spaces = answer_of(["herdr-app", "ls"], "the spaces cannot be read")["spaces"]
    space = next((s for s in spaces if not s.get("machine") and any(under(where.get(t["terminal"], "")) for tab in s["tabs"] for t in tab["terminals"])), None)
    what = {"folder": folder, "argv": argv, "focus": False, **({"task": task} if task else {})}
    do = ["tab.new", {**what, "space": space["id"], "name": label}] if space else ["space.new", {**what, "tab": label, "name": space_name, "machine": ""}]
    made = answer_of(["herdr-app", "do", do[0], json.dumps(do[1])], "the tab was not opened")
    return {"terminal": made["terminal"], "tab": made["tab"], "space": made["space"]}


def trusted(folder, agent="claude"):
    """Whether the agent was already told to trust this folder (Claude Code: or one above it)."""
    if agent == "codex":
        try:
            with open(os.path.join(HOME, ".codex/config.toml"), encoding="utf-8") as f:
                return f'[projects."{folder}"]' in f.read()
        except OSError:
            return False
    if agent != "claude":
        return True
    try:
        with open(os.path.join(HOME, ".claude.json"), encoding="utf-8") as f:
            known = json.load(f).get("projects", {})
    except (OSError, ValueError):
        return True
    while folder != os.path.dirname(folder):
        if known.get(folder, {}).get("hasTrustDialogAccepted"):
            return True
        folder = os.path.dirname(folder)
    return False


def allowed(prefix, ops):
    """Claude Code may run these tracker commands, and nothing more, without asking each time."""
    return ["--allowedTools", ",".join(f"Bash({prefix} {op}:*)" for op in ops)]


def command(w, folder):
    agent = w["agent"]
    if agent == "claude":
        return ["claude", *allowed(prefix_of(folder), [f"{op} {w['id']}" for op in ("set", "progress", "report", "decide")]), "--session-id", w["session"], "--name", w["name"]]
    return plain(agent, folder)


def plain(agent, folder):
    """How the others start; their first message follows as the last argument."""
    if agent == "codex":
        # Its sandbox writes only in the project: the tracker's folder is added, for its reports.
        # Without a shared daemon each session keeps its own terminal; older versions have none, nor the flag.
        own = ["--no-daemon"] if "--no-daemon" in call(["codex", "--help"]).stdout else []
        return ["codex", *own, "-c", f"sandbox_workspace_write.writable_roots={json.dumps([folder])}"]
    # agy takes the message only after -i.
    return ["agy", "-i"] if agent == "agy" else [agent]


def prefix_of(folder):
    return ME + ("" if folder == os.path.join(APP, "workers") else f" --dir {shlex.quote(folder)}")


def brief_of(w, folder):
    me = prefix_of(folder)
    return f"""{w['brief']}

---
You are worker {w['id']} ({w['name']}) on the project {w['project']}, in {w['folder']}. I follow your work on a board, so keep it true, in short Indonesian:
{me} set {w['id']} --status <research|developing|testing|audit|complete> --next "<what comes next>"   (whenever your phase changes)
{me} progress {w['id']} "<one line>"   (after each meaningful step)
{me} decide {w['id']} "<question>" --option "<A>" --option "<B>"   (when you need a decision from me; then stop and wait, the answer arrives here)
{me} report {w['id']} "<Markdown: what was done, how it was checked, what is left>"   (before you set complete)
Phases: research = reading and planning, developing = changing files, testing = running checks, audit = reviewing your own diff, complete = done and checked.
Do not push, merge, deploy or delete anything unless the task above says so; use decide instead."""


def start(folder, a):
    p = project(a["project"])
    title, brief = clean(a["title"], "title", 200, True), clean(a["brief"], "brief", 40000)
    if not title or not brief:
        fail("a title and a brief are needed")
    if not shutil.which(a["agent"]):
        fail(f"{a['agent']} is not installed")
    name = clean(a["name"], "name", 40, True) or re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:28].strip("-") or p["name"]
    w = {"name": name, "project": p["name"], "folder": p["folder"], "repo": p["folder"], "branch": None, "agent": a["agent"], "title": title, "brief": brief,
         "status": "idle", "next": "Membaca brief", "auto": "brief", "decision": None, "report": None, "terminal": None, "tab": None, "space": None,
         "session": str(uuid.uuid4()) if a["agent"] == "claude" else None, "created": now(), "updated": now(), "archived": None, "events": []}
    with Store(folder) as state:
        kind, who = may(state, "start", to=a["coordinator"])
        owner = who if kind == "coordinator" else boss(state, a["coordinator"])
        w["owner"] = owner["id"]
        if not a["worktree"]:
            # One being opened has no terminal yet.
            busy = [x for x in state["workers"] if x["repo"] == p["folder"] and x["folder"] == p["folder"] and not x["archived"] and x["status"] != "complete"
                    and (running(x["terminal"]) if x["terminal"] else now() - x["created"] < 600000)]
            others = [x for x in busy if x["owner"] != owner["id"]]
            if others and not a["shared"]:
                x = others[0]
                fail(f"{x['id']} of coordinator {boss(state, x['owner'])['name']} works in {p['name']} too. Use --worktree, so they don't change the same files, or --shared if the person wants them in one folder")
            if busy:
                print(f"note: {', '.join(x['id'] for x in busy)} also works in this folder; --worktree keeps them apart", file=sys.stderr)
        state["last"] += 1
        w["id"] = f"w{state['last']}"
        note(w, "added", title)
        state["workers"].append(w)
    try:
        if a["worktree"]:
            w["branch"], w["folder"] = f"worker/{w['id']}-{re.sub(r'[^A-Za-z0-9._-]+', '-', name)}", os.path.join(HOME, ".herdr/worktrees", p["name"], f"{w['id']}-{re.sub(r'[^A-Za-z0-9._-]+', '-', name)}")
            r = call(["git", "worktree", "add", "-b", w["branch"], w["folder"]], cwd=p["folder"], timeout=300)
            if r.returncode:
                fail(f"the worktree was not made: {r.stderr.strip().splitlines()[-1]}")
        w.update(open_tab(w["folder"], f"{w['id']} {name}", command(w, folder), p["name"], brief_of(w, folder)))
    except BaseException:
        with Store(folder) as state:
            state["workers"] = [x for x in state["workers"] if x["id"] != w["id"]]
        raise
    with Store(folder) as state:
        # The worker may have reported already: only what was made here is written.
        kept = find(state, w["id"])
        kept.update({k: w[k] for k in ("terminal", "tab", "space", "folder", "branch")})
        note(kept, "worker", f"{AGENTS[w['agent']]} di {w['terminal']}, {w['folder']}" + (f", branch {w['branch']}" if w["branch"] else ""),
             ev="opened", agent=w["agent"], terminal=w["terminal"], folder=w["folder"], branch=w["branch"])
        if not trusted(w["folder"], w["agent"]) and kept["status"] == "idle":
            kept["decision"] = {"at": now(), "kind": "trust", "text": f"{AGENTS[w['agent']]} belum pernah diizinkan bekerja di folder ini. Buka worker, lalu jawab pertanyaannya di sana.", "options": []}
    return w["id"]


# --- the coordinators ---

def guide(folder, c):
    path = os.path.join(folder, "COORDINATOR.md")
    if not os.path.exists(path):
        path = os.path.join(os.path.dirname(SCRIPT), "COORDINATOR.md")
    with open(path, encoding="utf-8") as f:
        return f.read().replace("{ME}", prefix_of(folder)).replace("{NAME}", c["name"]).replace("{ID}", c["id"])


def launch(folder, c, resumed):
    """Opens a tab with this coordinator's agent and says where it is. Writes nothing down."""
    where, label, task = ROOT if os.path.isdir(ROOT) else HOME, c["name"], None
    text, session = guide(folder, c), c["session"] if resumed else None
    if c["agent"] == "claude":
        session = session or str(uuid.uuid4())
        argv = ["claude", *allowed(prefix_of(folder), ("projects", "list", "show", "start", "message", "archive")), "--resume" if resumed else "--session-id", session, "--name", label, "--append-system-prompt", text]
    else:
        # The others have no option for standing instructions: they get them as the first message, and
        # as a file to read again when a long conversation was shortened.
        kept = os.path.join(folder, f"guide-{c['id']}.md")
        with open(kept, "w", encoding="utf-8") as f:
            f.write(text)
        argv, task = plain(c["agent"], folder), f"{text}\n\n---\nThese are your standing instructions, kept in {kept}: read that file again whenever they are no longer in front of you. Start nothing yet. Run `{prefix_of(folder)} list` to see your workers, say in one line that you are ready, and wait."
    what = {"folder": where, "argv": argv, "focus": False, **({"task": task} if task else {})}
    # Beside another coordinator when one has a space, else in a new one.
    with Store(folder, write=False) as state:
        had = [x["space"] for x in state["coordinators"] if x["space"]]
    there = {s["id"] for s in answer_of(["herdr-app", "ls"], "the spaces cannot be read")["spaces"]}
    space = next((s for s in had if s in there), None)
    do = ["tab.new", {**what, "space": space, "name": label}] if space else ["space.new", {**what, "tab": label, "name": "Coordinator", "machine": ""}]
    made = answer_of(["herdr-app", "do", do[0], json.dumps(do[1])], "the coordinator was not opened")
    return {"terminal": made["terminal"], "tab": made["tab"], "space": made["space"], "session": session, "folder": where, "trusted": trusted(where, c["agent"])}


class Opening:
    """One at a time for each coordinator, so two clicks don't open two sessions."""

    def __init__(self, folder, id):
        self.path = os.path.join(folder, f".open-{id}")

    def __enter__(self):
        self.lock = open(self.path, "w")
        fcntl.flock(self.lock, fcntl.LOCK_EX)

    def __exit__(self, *_):
        self.lock.close()


def coordinator(folder, id):
    with Store(folder, write=False) as state:
        id = boss(state, id)["id"]
    with Opening(folder, id):
        with Store(folder, write=False) as state:
            c = boss(state, id)
        if running(c["terminal"]):
            return c["terminal"]
        resumed = bool(c["agent"] == "claude" and c["session"] and glob.glob(os.path.join(HOME, ".claude/projects/*", f"{c['session']}.jsonl")))
        made = launch(folder, c, resumed)
        with Store(folder) as state:
            boss(state, id).update(made)
    return made["terminal"]


def named(state, name, but=None):
    name = clean(name, "name", 40, True)
    if not name:
        fail("a name is needed")
    if any(c["name"].lower() == name.lower() and c["id"] != but for c in state["coordinators"]):
        fail(f"a coordinator is called {name} already")
    return name


def installed(agent):
    if not shutil.which(agent):
        fail(f"{agent} is not installed")
    return agent


def add(folder, a):
    installed(a["agent"])
    with Store(folder) as state:
        if len(state["coordinators"]) >= MOST:
            fail(f"there are {MOST} coordinators already; that is the most")
        name = named(state, a["name"])
        state["lastCoordinator"] += 1
        c = {"id": f"c{state['lastCoordinator']}", "name": name, "icon": a["icon"] or ICONS[(state["lastCoordinator"] - 1) % len(ICONS)], "agent": a["agent"],
             "terminal": None, "tab": None, "space": None, "session": None, "folder": None, "created": now()}
        state["coordinators"].append(c)
    return c["id"]


def retire(state, c):
    """Its session loses its rights, whether its tab stays open or not."""
    if c["terminal"]:
        state["former"] = ([{"terminal": c["terminal"], "name": c["name"], "at": now()}] + state["former"])[:50]


def edit(folder, a):
    id = a["id"]
    with Opening(folder, id if re.fullmatch(r"c\d+", id) else "c1"):
        with Store(folder, write=False) as state:
            c = dict(boss(state, id))
            before = c["tab"]
            name = named(state, a["name"], c["id"]) if a["name"] is not None else c["name"]
        id, agent, old = c["id"], a["agent"] or c["agent"], c["terminal"]
        if agent != c["agent"]:
            installed(agent)
            if old and not a["fresh"]:
                fail("a conversation can't move to another provider: a new session is needed (--fresh). The old tab stays open unless --close-old is given")
        # The new session is opened before anything is written: when that fails, all stays as it was.
        made = launch(folder, {**c, "name": name, "agent": agent, "session": None}, False) if a["fresh"] else {}
        with Store(folder) as state:
            c = boss(state, id)
            named(state, name, id)
            if made:
                retire(state, c)
            if agent != c["agent"]:
                c["session"] = None
            c.update({"name": name, "agent": agent, "icon": a["icon"] or c["icon"], **made})
            tab = c["tab"]
    if made and old and a["close_old"]:
        close(old)
    elif made and running(old):
        call(["herdr-app", "do", "tab.rename", json.dumps({"id": before, "name": f"{c['name']} (old)"})])
    if a["name"] is not None and not made and tab and running(old):
        call(["herdr-app", "do", "tab.rename", json.dumps({"id": tab, "name": name})])
    return id


def close(terminal):
    if running(terminal):
        answer_of(["herdr-app", "do", "terminal.kill", json.dumps({"terminal": terminal})], "the old session was not closed")


def delete(folder, a):
    with Store(folder) as state:
        c = boss(state, a["id"])
        mine = owned(state, c)
        if len(state["coordinators"]) == 1:
            fail("the last coordinator can't be deleted")
        if mine:
            fail(f"{c['name']} still has {len(mine)} workers, archived ones included: move them to another coordinator first")
        retire(state, c)
        state["coordinators"].remove(c)
    if a["close_old"]:
        close(c["terminal"])
    return c["id"]


def move(folder, to, worker=None, source=None):
    """One worker, or all of a coordinator's with the archived ones."""
    with Store(folder) as state:
        c = boss(state, to)
        those = [find(state, worker)] if worker else owned(state, boss(state, source))
        those = [w for w in those if w["owner"] != c["id"]]
        for w in those:
            was, seen = boss(state, w["owner"])["name"], w["updated"]
            w["owner"] = c["id"]
            note(w, "worker", f"pindah dari {was} ke {c['name']}", ev="moved", was=was, to=c["name"])
            w["updated"] = seen  # not news of its work
    shown = [w["id"] for w in those if not w["archived"]]
    if shown:
        try:
            send(c["terminal"], f"[tracker] The person moved these workers to you: {', '.join(shown)}. See them with: {prefix_of(folder)} list")
        except SystemExit:
            pass
    return " ".join(w["id"] for w in those)


def resume(folder, id):
    with Store(folder, write=False) as state:
        w = find(state, id)
    if running(w["terminal"]):
        fail("this worker is still running")
    if w["agent"] != "claude" or not glob.glob(os.path.join(HOME, ".claude/projects/*", f"{w['session']}.jsonl")):
        fail("only a Claude worker that has a session can be continued")
    made = open_tab(w["folder"], f"{w['id']} {w['name']}", ["claude", *command(w, folder)[1:3], "--resume", w["session"]], w["project"])
    with Store(folder) as state:
        w = find(state, id)
        w.update(made)
        note(w, "worker", f"sesi dilanjutkan di {made['terminal']}", ev="resumed", terminal=made["terminal"])
    return made["terminal"]


# --- figures ---

def spent(x):
    """A worker's or a coordinator's tokens and price: {calls, cost, today, ...}, or None without figures."""
    return usage(x["session"]) if x["agent"] == "claude" else spend.usage(x, HOME, PRICES)


def usage(session):
    """Tokens and their price at API rates, from Claude Code's own transcript and its helpers'."""
    main = glob.glob(os.path.join(HOME, ".claude/projects/*", f"{session}.jsonl")) if session else []
    if not main:
        return None
    today, seen, last = datetime.date.today(), {}, None
    for path in main + glob.glob(os.path.join(main[0][:-6], "**", "*.jsonl"), recursive=True):
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                if '"usage"' not in line:
                    continue
                try:
                    o = json.loads(line)
                    m = o["message"]
                    u, model, at = m["usage"], m["model"], datetime.datetime.fromisoformat(o["timestamp"].replace("Z", "+00:00"))
                except (ValueError, KeyError, TypeError):
                    continue
                if not model.startswith("claude"):
                    continue
                # One answer is written as several lines, each with the figures so far.
                seen[m.get("id") or o.get("uuid")] = (u, model, at)
                if path == main[0]:
                    last = (u, model, at, o.get("effort"))
    out = {"calls": len(seen), "input": 0, "output": 0, "read": 0, "write": 0, "cost": 0.0, "today": 0.0, "priced": True, "model": None, "effort": None, "context": 0, "window": 1000000, "at": None, "days": {}}
    for u, model, at in seen.values():
        n = lambda k, d=u: d.get(k) or 0
        write, hour = n("cache_creation_input_tokens"), n("ephemeral_1h_input_tokens", u.get("cache_creation") or {})
        out["input"] += n("input_tokens"); out["output"] += n("output_tokens"); out["read"] += n("cache_read_input_tokens"); out["write"] += write
        price = next((p for p in PRICES if model.startswith(p[0])), None)
        tokens = (n("input_tokens"), n("output_tokens"), n("cache_read_input_tokens"), write)
        if not price:
            out["priced"] = False
            spend.add(out["days"], at.timestamp(), tokens, None)
            continue
        cost = (n("input_tokens") * price[1] + n("output_tokens") * price[2] + n("cache_read_input_tokens") * price[3] + ((write - hour) * 1.25 + hour * 2) * price[1]) / 1e6
        out["cost"] += cost
        spend.add(out["days"], at.timestamp(), tokens, cost)
        if at.astimezone().date() == today:
            out["today"] += cost
    if last:
        u, out["model"], at, out["effort"] = last
        out["context"] = sum(u.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
        out["at"] = int(at.timestamp() * 1000)
        if out["model"].startswith("claude-haiku-4"):
            out["window"] = 200000
    return out


def git(folder):
    r = call(["git", "status", "--porcelain=v2", "--branch"], cwd=folder, timeout=15) if os.path.isdir(folder) else None
    if not r or r.returncode:
        return None
    head = dict(l[2:].split(" ", 1) for l in r.stdout.splitlines() if l.startswith("# ") and " " in l[2:])
    ab = re.match(r"\+(\d+) -(\d+)", head.get("branch.ab", ""))
    last = call(["git", "log", "-1", "--format=%s%x09%ct"], cwd=folder, timeout=15).stdout.strip().split("\t")
    base = next((b for b in ("origin/HEAD", "origin/main", "origin/master", "main", "master") if call(["git", "rev-parse", "-q", "--verify", b], cwd=folder, timeout=15).returncode == 0), None)
    ahead = call(["git", "rev-list", "--count", f"{base}..HEAD"], cwd=folder, timeout=15).stdout.strip() if base else ""
    return {"branch": head.get("branch.head"), "commit": head.get("branch.oid", "")[:7], "upstream": head.get("branch.upstream"), "ahead": int(ab[1]) if ab else None, "behind": int(ab[2]) if ab else None,
            "changed": sum(not l.startswith("#") for l in r.stdout.splitlines()), "base": base, "over": int(ahead) if ahead.isdigit() else None,
            "last": last[0], "lastAt": int(last[1]) * 1000 if len(last) == 2 and last[1].isdigit() else None}


def main():
    p = argparse.ArgumentParser(prog="workers.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dir", default=os.path.join(APP, "workers"), help=argparse.SUPPRESS)
    s = p.add_subparsers(dest="op", required=True)
    a = s.add_parser("start")
    a.add_argument("--project", required=True)
    a.add_argument("--agent", required=True, choices=list(AGENTS))
    a.add_argument("--title", required=True)
    a.add_argument("--brief", required=True)
    a.add_argument("--name", default="")
    a.add_argument("--worktree", action="store_true")
    a.add_argument("--shared", action="store_true", help="in one folder with another coordinator's worker")
    a.add_argument("--coordinator", help="whose worker it is; only the person chooses")
    a = s.add_parser("set")
    a.add_argument("id")
    a.add_argument("--status", choices=STATUSES)
    a.add_argument("--next")
    for op in ("progress", "report", "message", "answer", "decide"):
        a = s.add_parser(op)
        a.add_argument("id")
        a.add_argument("text")
        if op == "decide":
            a.add_argument("--option", action="append", default=[])
        if op == "answer":
            a.add_argument("--asked", type=int, help="only if this is still the question: when it was asked")
    for op in ("show", "archive", "resume"):
        s.add_parser(op).add_argument("id")
    a = s.add_parser("list")
    a.add_argument("--all", action="store_true")
    a.add_argument("--everyone", action="store_true")
    for op in ("projects", "stats", "coordinators", "migrate"):
        s.add_parser(op)
    s.add_parser("coordinator").add_argument("id", nargs="?")
    a = s.add_parser("coordinator-add")
    a.add_argument("--name", required=True)
    a.add_argument("--agent", required=True, choices=list(AGENTS))
    a.add_argument("--icon", choices=ICONS)
    a = s.add_parser("coordinator-edit")
    a.add_argument("id")
    a.add_argument("--name")
    a.add_argument("--agent", choices=list(AGENTS))
    a.add_argument("--icon", choices=ICONS)
    a.add_argument("--fresh", action="store_true")
    a.add_argument("--close-old", action="store_true")
    a = s.add_parser("coordinator-delete")
    a.add_argument("id")
    a.add_argument("--close-old", action="store_true")
    a = s.add_parser("coordinator-move")
    a.add_argument("id")
    a.add_argument("to")
    a = s.add_parser("assign")
    a.add_argument("id")
    a.add_argument("to")
    a = vars(p.parse_args())
    folder, op, id = os.path.abspath(a["dir"]), a["op"], a.get("id")
    for k in ("text", "brief"):
        if a.get(k) == "-":
            a[k] = sys.stdin.read()

    if op == "projects":
        return print(json.dumps(projects(), ensure_ascii=False, indent=1))
    if op == "start":
        return print(start(folder, a))
    if op == "migrate":
        with Store(folder) as state:
            pass
        return print(f"{len(state['coordinators'])} coordinators, {len(state['workers'])} workers")
    if op not in ("list", "show", "stats", "coordinators"):
        with Store(folder, write=False) as state:
            pass
        may(state, op, id)
    if op in ("coordinator", "coordinator-add", "coordinator-edit", "coordinator-delete", "coordinator-move", "assign", "resume"):
        return print({"coordinator": lambda: coordinator(folder, id), "coordinator-add": lambda: add(folder, a), "coordinator-edit": lambda: edit(folder, a), "coordinator-delete": lambda: delete(folder, a),
                      "coordinator-move": lambda: move(folder, a["to"], source=id), "assign": lambda: move(folder, a["to"], worker=id), "resume": lambda: resume(folder, id)}[op]())
    if op in ("list", "show", "stats", "coordinators"):
        with Store(folder, write=False) as state:
            pass
        if op == "coordinators":
            return print(json.dumps([{**{k: c[k] for k in ("id", "name", "icon", "agent", "terminal")}, "running": bool(running(c["terminal"])), "workers": sum(not w["archived"] for w in owned(state, c)), "archived": sum(bool(w["archived"]) for w in owned(state, c))} for c in state["coordinators"]], ensure_ascii=False, indent=1))
        shown = [w for w in state["workers"] if a.get("all") or not w["archived"]]
        if op == "show":
            return print(json.dumps(find(state, id), ensure_ascii=False, indent=1))
        if op == "list":
            # A coordinator sees its own; anyone else, and with --everyone, all of them with whose they are.
            kind, who = caller(state) if len(state["coordinators"]) > 1 and not a["everyone"] else (None, None)
            mine = [w for w in shown if kind != "coordinator" or w["owner"] == who["id"]]
            if len(mine) < len(shown):
                print(f"note: {len(shown) - len(mine)} more of other coordinators (--everyone)", file=sys.stderr)
            several = len({w["owner"] for w in mine}) > 1
            for w in mine:
                print("\t".join([w["id"], w["project"], w["agent"], w["status"] + (" (archived)" if w["archived"] else ""), w["title"], f"NEEDS A DECISION: {w['decision']['text']}" if w["decision"] else f"next: {w['next'] or '-'}"] + [f"of {w['owner']} {boss(state, w['owner'])['name']}"] * several))
            return
        # Archived ones too, for the figures of a day, week or month: what they used was used.
        made, on = spend.commits(state["workers"] + state["coordinators"], HOME), {w["id"] for w in shown}
        out = {x["id"]: {"agent": x["agent"], "usage": spent(x), "git": git(x["folder"]) if x["id"] in on else None, "commits": made[x["id"]]} for x in state["workers"] + state["coordinators"]}
        return print(json.dumps(out, ensure_ascii=False))

    text = clean(a.get("text"), op, 40000 if op == "report" else 4000, op in ("progress", "decide"))
    if op not in ("set", "archive") and not text:
        fail("a text is needed")
    if op == "message" and (id == "coordinator" or re.fullmatch(r"c\d+", id)):
        with Store(folder, write=False) as state:
            kind, who = caller(state)
        send((boss(state, who["owner"]) if kind == "worker" else boss(state, id))["terminal"], f"[{who['id']} {who['name']} · {who['project']}] {text}" if kind == "worker" else text)
        return print(id)
    if op in ("answer", "message"):
        # Sent before it is written down, so the board never shows an answer that did not arrive.
        with Store(folder, write=False) as state:
            w = find(state, id)
        q = w["decision"]
        if op == "answer" and a["asked"] and (q or {}).get("at") != a["asked"]:
            fail("this question was already answered or replaced; nothing was sent")
        send(w["terminal"], f"My decision on \"{q['text']}\": {text}" if op == "answer" and q else text)
    with Store(folder) as state:
        may(state, op, id)  # again under the lock: it may have changed hands meanwhile
        w = find(state, id)
        if op in ("set", "progress", "report") and w["decision"] and w["decision"].get("kind") == "trust":
            w["decision"] = None  # it works, so the folder was allowed
        if op == "set":
            before = w["status"]
            if a["status"] is None and a["next"] is None:
                fail("give --status or --next")
            if a["status"]:
                w["status"] = a["status"]
            if a["next"] is not None:
                w["next"] = clean(a["next"], "next", 500, True)
                w.pop("auto", None)
            note(w, "set", ", ".join([f"status={w['status']}"] * bool(a["status"]) + [f"next={w['next']}"] * (a["next"] is not None)))
            if w["status"] == "complete" != before:
                tell(state, w, f"complete. Read its report: {prefix_of(folder)} show {id}")
        elif op == "progress":
            note(w, "progress", text)
        elif op == "report":
            w["report"] = {"at": now(), "text": text}
            note(w, "report", " ".join(text.split())[:300])
        elif op == "decide":
            w["decision"] = {"at": now(), "kind": "question", "text": text, "options": [clean(o, "option", 300, True) for o in a["option"]][:6]}
            note(w, "decision", text)
            tell(state, w, f"asked the person to decide: {text}")
        elif op == "answer":
            w["decision"] = None
            note(w, "answer", text)
        elif op == "message":
            note(w, "message", text)
        elif op == "archive":
            w["archived"] = now()
            note(w, "archived", "dilepas dari board", ev="archived")
    print(id)


main()
