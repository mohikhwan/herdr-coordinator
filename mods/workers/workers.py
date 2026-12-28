#!/usr/bin/env python3
"""The Herdr worker tracker: who works on what, in which phase, and what waits for the person.

The coordinator:
  workers.py projects                                   the repositories under ~/Projects
  workers.py start --project NAME|PATH --agent claude|gemini|codex|agy --title "..." --brief "..."
                   [--name short-name] [--worktree]     opens a tab and gives the agent its brief
  workers.py list [--all] | show w3
  workers.py message w3|coordinator "..."               types a message to it
  workers.py archive w3                                 off the board (its tab stays open)
A worker, about itself:
  workers.py set w3 [--status idle|research|developing|testing|audit|complete] [--next "..."]
  workers.py progress w3 "one line"
  workers.py report w3 "Markdown"
  workers.py decide w3 "question" [--option "..." --option "..."]
The panel, for the person:
  workers.py answer w3 "..." | resume w3 | coordinator | stats

Kept in ~/.config/herdr-app/workers/workers.json; every change happens under a lock. Long text
can be given as "-" and written to standard input.
"""
import argparse, datetime, fcntl, glob, json, os, re, shlex, shutil, subprocess, sys, tempfile, time, uuid

HOME = os.path.expanduser("~")
APP = os.environ.get("HERDR_APP_HOME") or os.path.join(HOME, ".config/herdr-app")
ROOT = os.path.join(HOME, "Projects")
STATUSES = ("idle", "research", "developing", "testing", "audit", "complete")
AGENTS = {"claude": "Claude Code", "gemini": "Gemini CLI", "codex": "Codex", "agy": "Antigravity"}
SHELLS = {"sh", "bash", "zsh", "fish", "dash", "ksh", "nu", "pwsh", "login"}
EVENTS = 200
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
        os.makedirs(self.folder, exist_ok=True)
        self.lock = open(os.path.join(self.folder, ".lock"), "w")
        fcntl.flock(self.lock, fcntl.LOCK_EX)
        try:
            with open(self.path, encoding="utf-8") as f:
                self.state = json.load(f)
        except FileNotFoundError:
            self.state = {"last": 0, "coordinator": None, "workers": []}
        except ValueError as e:
            fail(f"{self.path} is not valid JSON ({e}); nothing was changed")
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


def find(state, id):
    w = next((w for w in state["workers"] if w["id"] == id), None)
    return w or fail(f"there is no worker {id}")


def note(w, kind, text):
    w["updated"] = now()
    w["events"] = ([{"at": w["updated"], "kind": kind, "text": text}] + w["events"])[:EVENTS]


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
    fail(f"{'several projects are' if hits else 'no project is'} called {name}; give its path (see: workers.py projects)")


# --- terminals ---

def running(terminal):
    """What runs in a terminal: None when it is gone or is back at its shell."""
    r = call(["hc", "get", terminal, "--json"]) if terminal else None
    try:
        t = json.loads(r.stdout) if r and r.returncode == 0 else {}
    except ValueError:
        t = {}
    front = os.path.basename(((t.get("foreground") or {}).get("argv") or ["sh"])[0]).lstrip("-")
    return t if t.get("state") == "live" and front not in SHELLS else None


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
    """Lets the coordinator know, if it is there. Never fails the worker's own command."""
    c = state.get("coordinator") or {}
    try:
        send(c.get("terminal"), f"[{w['id']} {w['name']} · {w['project']}] {text}")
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
    if agent == "codex":
        # Its sandbox writes only in the project: the tracker's folder is added, for its reports.
        # Without a shared daemon each session keeps its own terminal; older versions have none, nor the flag.
        own = ["--no-daemon"] if "--no-daemon" in call(["codex", "--help"]).stdout else []
        return ["codex", *own, "-c", f"sandbox_workspace_write.writable_roots={json.dumps([folder])}"]
    # The brief follows as the last argument; agy takes it only after -i.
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
         "status": "idle", "next": "Membaca brief", "decision": None, "report": None, "terminal": None, "tab": None, "space": None,
         "session": str(uuid.uuid4()) if a["agent"] == "claude" else None, "created": now(), "updated": now(), "archived": None, "events": []}
    with Store(folder) as state:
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
        note(kept, "worker", f"{AGENTS[w['agent']]} di {w['terminal']}, {w['folder']}" + (f", branch {w['branch']}" if w["branch"] else ""))
        if not trusted(w["folder"], w["agent"]) and kept["status"] == "idle":
            kept["decision"] = {"at": now(), "kind": "trust", "text": f"{AGENTS[w['agent']]} belum pernah diizinkan bekerja di folder ini. Buka worker, lalu jawab pertanyaannya di sana.", "options": []}
    return w["id"]


# --- the coordinator ---

def coordinator(folder):
    with Store(folder, write=False) as state:
        c = state.get("coordinator")
    if c and running(c["terminal"]):
        return c["terminal"]
    guide = os.path.join(folder, "COORDINATOR.md")
    if not os.path.exists(guide):
        guide = os.path.join(os.path.dirname(SCRIPT), "COORDINATOR.md")
    with open(guide, encoding="utf-8") as f:
        prompt = f.read().replace("{ME}", prefix_of(folder))
    where = ROOT if os.path.isdir(ROOT) else HOME
    old = c and c.get("session")
    resumed = bool(old and glob.glob(os.path.join(HOME, ".claude/projects/*", f"{old}.jsonl")))
    session = old if resumed else str(uuid.uuid4())
    argv = ["claude", *allowed(prefix_of(folder), ("projects", "list", "show", "start", "message", "archive")), "--resume" if resumed else "--session-id", session, "--name", "COORDINATOR", "--append-system-prompt", prompt]
    made = answer_of(["herdr-app", "do", "space.new", json.dumps({"folder": where, "argv": argv, "focus": False, "tab": "COORDINATOR", "name": "Coordinator", "machine": ""})], "the coordinator was not opened")
    with Store(folder) as state:
        state["coordinator"] = {"terminal": made["terminal"], "tab": made["tab"], "space": made["space"], "session": session, "folder": where, "agent": "claude",
                                "created": (c or {}).get("created") if resumed else now(), "trusted": trusted(where)}
    return made["terminal"]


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
        note(w, "worker", f"sesi dilanjutkan di {made['terminal']}")
    return made["terminal"]


# --- figures ---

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
    out = {"calls": len(seen), "input": 0, "output": 0, "read": 0, "write": 0, "cost": 0.0, "today": 0.0, "priced": True, "model": None, "effort": None, "context": 0, "window": 1000000, "at": None}
    for u, model, at in seen.values():
        n = lambda k, d=u: d.get(k) or 0
        write, hour = n("cache_creation_input_tokens"), n("ephemeral_1h_input_tokens", u.get("cache_creation") or {})
        out["input"] += n("input_tokens"); out["output"] += n("output_tokens"); out["read"] += n("cache_read_input_tokens"); out["write"] += write
        price = next((p for p in PRICES if model.startswith(p[0])), None)
        if not price:
            out["priced"] = False
            continue
        cost = (n("input_tokens") * price[1] + n("output_tokens") * price[2] + n("cache_read_input_tokens") * price[3] + ((write - hour) * 1.25 + hour * 2) * price[1]) / 1e6
        out["cost"] += cost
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
    for op in ("show", "archive", "resume"):
        s.add_parser(op).add_argument("id")
    s.add_parser("list").add_argument("--all", action="store_true")
    for op in ("projects", "coordinator", "stats"):
        s.add_parser(op)
    a = vars(p.parse_args())
    folder, op, id = os.path.abspath(a["dir"]), a["op"], a.get("id")
    for k in ("text", "brief"):
        if a.get(k) == "-":
            a[k] = sys.stdin.read()

    if op == "projects":
        return print(json.dumps(projects(), ensure_ascii=False, indent=1))
    if op == "start":
        return print(start(folder, a))
    if op == "coordinator":
        return print(coordinator(folder))
    if op == "resume":
        return print(resume(folder, id))
    if op in ("list", "show", "stats"):
        with Store(folder, write=False) as state:
            pass
        shown = [w for w in state["workers"] if a.get("all") or not w["archived"]]
        if op == "show":
            return print(json.dumps(find(state, id), ensure_ascii=False, indent=1))
        if op == "list":
            for w in shown:
                print("\t".join([w["id"], w["project"], w["agent"], w["status"] + (" (archived)" if w["archived"] else ""), w["title"], f"NEEDS A DECISION: {w['decision']['text']}" if w["decision"] else f"next: {w['next'] or '-'}"]))
            return
        out, c = {w["id"]: {"usage": usage(w["session"]), "git": git(w["folder"])} for w in shown}, state["coordinator"]
        if c:
            out["coordinator"] = {"usage": usage(c["session"]), "git": None}
        return print(json.dumps(out, ensure_ascii=False))

    text = clean(a.get("text"), op, 40000 if op == "report" else 4000, op in ("progress", "decide"))
    if op not in ("set", "archive") and not text:
        fail("a text is needed")
    if op == "message" and id == "coordinator":
        with Store(folder, write=False) as state:
            c = state["coordinator"] or {}
        send(c.get("terminal"), text)
        return print(id)
    if op in ("answer", "message"):
        # Sent before it is written down, so the board never shows an answer that did not arrive.
        with Store(folder, write=False) as state:
            w = find(state, id)
        q = w["decision"]
        send(w["terminal"], f"My decision on \"{q['text']}\": {text}" if op == "answer" and q else text)
    with Store(folder) as state:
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
            note(w, "archived", "dilepas dari board")
    print(id)


main()
