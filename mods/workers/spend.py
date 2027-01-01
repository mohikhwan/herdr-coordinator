"""Tokens and their price at API rates for the agents other than Claude Code, and the commits every
session made, from what the programs write on this computer themselves. Only figures and model names
leave this file, never text.

Antigravity: ~/.gemini/antigravity-cli/conversations/<id>.db, one row of `gen_metadata` per call of the
model. Its protobuf fields are not documented; read from real ones on 2027-01-01 (agy 1.6.7).
Codex: ~/.codex/sessions/<y>/<m>/<d>/*.jsonl, a `token_count` event per call.
Neither takes a session id from us, so a session is a worker's when it is in its folder, not older
than it, and its first message names it (the brief has the worker's own tracker commands).
"""
import datetime, glob, json, os, re, sqlite3, subprocess

# USD per million tokens: new input, output (thinking included), cache read, cache write (None: as new
# input). Read on 2027-01-01 at aistudio.google.com/docs/pricing and developers.openai.com/api/docs/pricing.
# The first pattern found in a model's name wins; an unknown model has no price. Google says cache
# writes cost 1.25 x input from 2027-01-12; Antigravity doesn't tell which tokens were written.
GOOGLE = [("carbon", 4, 20, .2, None), ("neon", 3, 15, .15, None), ("helium", 1.5, 7.5, .075, None), ("hydrogen", 1.5, 7.5, .075, None)]
OPENAI = [("gpt-6.3-astra", 8, 40, .4, 10), ("gpt-6.2-astra", 8, 40, .4, 10), ("gpt-6-astra", 10, 50, 1, 12.5),
          ("gpt-6.2-sol", 2, 10, .1, 2.5), ("gpt-6.1-sol", 2, 10, .1, 2.5), ("gpt-6-sol", 2, 10, .2, 2.5),
          ("gpt-6.1-terra", 1, 5, .05, 1.25), ("gpt-6-luna", .1, .5, .01, .125),
          ("gpt-5.6-sol", 5, 30, .5, 6.25), ("gpt-5.6-terra", 2, 12, .2, 2.5), ("gpt-5.6-luna", .2, 1.2, .02, .25),
          ("gpt-5.4-mini", .75, 4.5, .075, None), ("gpt-5.4-nano", .2, 1.25, .02, None), ("gpt-5.5", 5, 30, .5, None),
          ("gpt-5.4", 2.5, 15, .25, None), ("gpt-5.3-codex", 1.75, 14, .175, None), ("gpt-5.2", 1.75, 14, .175, None), ("gpt-5.1", 1.25, 10, .125, None)]
LONG = 272_000  # above this much input OpenAI asks 2 x for all input and 1.5 x for output
LONG_MODELS = re.compile(r"gpt-(6|5\.[456])(?!.*(mini|nano))")
OTHER_KINDS = re.compile(r"-(pro|cyber|law|healthcare)")  # priced apart: better no price than a wrong one


def price_of(model, claude):
    model = model.lower().replace(" ", "-")
    if model.startswith("claude"):
        p = next((p for p in claude if model.replace(".", "-").startswith(p[0])), None)
        return p and (p[1], p[2], p[3], p[1] * 1.25)
    if OTHER_KINDS.search(model):
        return None
    return next((p[1:] for p in (OPENAI if model.startswith("gpt") else GOOGLE) if p[0] in model), None)


def since():
    """The first day any period of the overview needs: of this month, or of this week (from Monday)."""
    today = datetime.date.today()
    return min(today.replace(day=1), today - datetime.timedelta(days=today.weekday()))


def add(days, at, tokens, cost):
    """One call, to the figures of its day. tokens: new input, output, cache read, cache write."""
    day = datetime.date.fromtimestamp(at) if at else None
    if not day or day < since():
        return
    d = days.setdefault(day.isoformat(), {"calls": 0, "input": 0, "output": 0, "read": 0, "write": 0, "cost": 0.0, "priced": True})
    d["calls"] += 1
    for k, n in zip(("input", "output", "read", "write"), tokens):
        d[k] += n
    if cost is None:
        d["priced"] = False
    else:
        d["cost"] += cost


def total(calls, claude):
    """calls: (new input, output, cache read, cache write, model, unix time), oldest first."""
    today = datetime.date.today()
    out = {"calls": len(calls), "input": 0, "output": 0, "read": 0, "write": 0, "cost": 0.0, "today": 0.0, "priced": True, "model": None, "effort": None, "context": 0, "window": 0, "at": None, "days": {}}
    for new, made, read, write, model, at in calls:
        out["input"] += new; out["output"] += made; out["read"] += read; out["write"] += write
        p = price_of(model, claude)
        if not p:
            out["priced"] = False
            add(out["days"], at, (new, made, read, write), None)
            continue
        long = LONG_MODELS.match(model) and new + read + write > LONG
        cost = ((new * p[0] + read * p[2] + write * (p[3] or p[0])) * (2 if long else 1) + made * p[1] * (1.5 if long else 1)) / 1e6
        out["cost"] += cost
        add(out["days"], at, (new, made, read, write), cost)
        if at and datetime.date.fromtimestamp(at) == today:
            out["today"] += cost
    if calls:
        new, _, read, write, out["model"], at = calls[-1]
        out["context"], out["at"] = new + read + write, int(at * 1000) if at else None
    return out


def named(text, id):
    """Whether the first tracker command or guide named in a session's start is this one's."""
    m = re.search(rb"workers\.py[^\n]{0,400}? (?:set|progress|report|decide) (w\d+)\b|guide-(c\d+)\.md", text)
    return bool(m) and (m[1] or m[2]).decode() == id


def changed(path):
    """When a file, or the log beside a database that is still open, was last written."""
    return max((os.path.getmtime(p) for p in (path, path + "-wal") if os.path.exists(p)), default=0)


# --- Antigravity ---

def fields(b):
    """A protobuf message as [(number, int or bytes)]. Raises ValueError or IndexError when it is none."""
    out, i = [], 0

    def number():
        nonlocal i
        n = shift = 0
        while True:
            c = b[i]
            i += 1
            n |= (c & 127) << shift
            shift += 7
            if c < 128:
                return n

    while i < len(b):
        key = number()
        kind = key & 7
        if kind == 0:
            v = number()
        elif kind in (1, 2, 5):
            size = number() if kind == 2 else 8 if kind == 1 else 4
            v = b[i:i + size]
            i += size
        else:
            raise ValueError("not a message")
        out.append((key >> 3, v))
    return out


def first(message, *path):
    for n in path:
        if not isinstance(message, bytes):
            return None
        message = next((v for k, v in fields(message) if k == n), None)
    return message


def antigravity_calls(db):
    times, calls, window = {}, [], 0
    for idx, meta in db.execute("select idx, metadata from steps"):
        try:
            times[idx] = first(meta, 1, 1)
        except (ValueError, IndexError):
            pass
    for (data,) in db.execute("select data from gen_metadata order by idx"):
        try:
            call = first(data, 1)
            use = {k: v for k, v in fields(first(call, 4) or b"") if isinstance(v, int)}
            if not use.get(2) and not use.get(3) and not use.get(5):
                continue
            model = (first(call, 19) or first(call, 21) or b"").decode()
            steps = list(first(data, 2) or b"")
            window = first(call, 9, 10, 4) or window
        except (ValueError, IndexError, UnicodeDecodeError, TypeError):
            continue
        # The steps a call made are packed varints; the first says when it was.
        n = shift = 0
        for c in steps:
            n |= (c & 127) << shift
            shift += 7
            if c < 128:
                break
        calls.append((use.get(2, 0), use.get(3, 0), use.get(5, 0), 0, model, times.get(n) or 0))
    return calls, window


def antigravity_sessions(w, home):
    """Calls `read(db)` for each of its conversations, and gives [(last change, what read gave)], oldest first."""
    def each(read):
        found = []
        for path in glob.glob(os.path.join(home, ".gemini/antigravity-cli/conversations/*.db")):
            try:
                if changed(path) < w["created"] / 1000:
                    continue
                db = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=2)
                try:
                    where = (db.execute("select data from trajectory_metadata_blob").fetchone() or [b""])[0] or b""
                    if not re.search(re.escape(b"file://" + w["folder"].encode()) + rb"(?![\w/.\-])", where):
                        continue
                    if named(b"\n".join(r[0] or b"" for r in db.execute("select step_payload from steps order by idx limit 4")), w["id"]):
                        found.append((changed(path), read(db)))
                finally:
                    db.close()
            except (sqlite3.Error, OSError):
                continue
        return sorted(found, key=lambda x: x[0])
    return each


# --- Codex ---

def codex_calls(lines):
    calls, model, window, before = [], "", 0, None
    for line in lines:
        if '"turn_context"' not in line and '"token_count"' not in line:
            continue
        try:
            o = json.loads(line)
            p = o["payload"]
            if o["type"] == "turn_context":
                model = p.get("model") or model
            elif p.get("type") == "token_count" and p.get("info"):
                info = p["info"]
                u, window = info["last_token_usage"], info.get("model_context_window") or window
                # The same figures are written again when only the limits changed.
                if info["total_token_usage"] == before:
                    continue
                before = info["total_token_usage"]
                read, write = u.get("cached_input_tokens") or 0, u.get("cache_write_input_tokens") or 0
                at = datetime.datetime.fromisoformat(o["timestamp"].replace("Z", "+00:00")).timestamp()
                calls.append((max(0, u["input_tokens"] - read - write), u["output_tokens"], read, write, model, at))
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return calls, window


def codex_sessions(w, home):
    def each(read):
        found = []
        for path in glob.glob(os.path.join(home, ".codex/sessions/*/*/*/*.jsonl")):
            try:
                if changed(path) < w["created"] / 1000:
                    continue
                with open(path, encoding="utf-8", errors="replace") as f:
                    if json.loads(f.readline())["payload"].get("cwd") != w["folder"]:
                        continue
                    head = [line for _, line in zip(range(20), f)]
                    if named("".join(head).encode(), w["id"]):
                        found.append((changed(path), read([*head, *f])))
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                continue
        return sorted(found, key=lambda x: x[0])
    return each


# Per agent: its sessions, what reads their tokens, what reads when they ran `git commit`.
READERS = {"agy": (antigravity_sessions, antigravity_calls, lambda db: antigravity_spans(db)),
           "codex": (codex_sessions, codex_calls, lambda lines: codex_spans(lines))}


def usage(w, home, claude):
    if w["agent"] not in READERS or not w.get("folder"):
        return None
    sessions, calls, _ = READERS[w["agent"]]
    found = [x for _, x in sessions(w, home)(calls)]
    return {**total([c for cs, _ in found for c in cs], claude), "window": found[-1][1]} if found else None


# --- commits ---
#
# No program says which session made a commit. But each writes down when it ran a command: a commit
# whose author time is within a command with `git commit` in it, in a repository of that session, is its own.
# The author time outlives a rebase, and the reflog one on a branch that was squashed away.

COMMIT = re.compile(r"\bgit\b[^|;&\n]{0,120}?\bcommit\b(?!-)")
PATH = re.compile(r"(?:~|/(?:Users|home|private|tmp|var))(?:/[\w.@\-]+)+")
unix = lambda text: datetime.datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()


def folders(text):
    return {os.path.expanduser(p) for p in PATH.findall(text)}


def antigravity_spans(db):
    for meta, payload in db.execute("select metadata, step_payload from steps"):
        text = (payload or b"").decode("utf-8", "replace")
        if "commit" not in text or not COMMIT.search(text):
            continue
        try:
            start, times = first(meta, 1, 1), []
            for _, v in fields(meta):
                if isinstance(v, bytes):
                    try:
                        times.append(first(v, 1))
                    except (ValueError, IndexError):
                        pass
            ends = [x for x in times if isinstance(x, int) and start <= x < start + 86400]
            yield start, max(ends), folders(text)
        except (ValueError, IndexError, TypeError):
            continue


def codex_spans(lines):
    open_ = {}
    for line in lines:
        if "call_id" not in line:
            continue
        try:
            o = json.loads(line)
            p, at = o["payload"], unix(o["timestamp"])
            if str(p.get("type", "")).endswith("_call") and COMMIT.search(json.dumps(p)):
                open_[p["call_id"]] = (at, folders(json.dumps(p)))
            elif str(p.get("type", "")).endswith("_call_output") and p["call_id"] in open_:
                start, where = open_.pop(p["call_id"])
                yield start, at, where
        except (ValueError, KeyError, TypeError, AttributeError):
            continue


def claude_spans(path):
    open_ = {}
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            asks = '"tool_use"' in line and "commit" in line
            if not asks and not (open_ and '"tool_result"' in line and any(i in line for i in open_)):
                continue
            try:
                o = json.loads(line)
                at = unix(o["timestamp"])
                for b in o["message"]["content"]:
                    if b.get("type") == "tool_use" and COMMIT.search(str((b.get("input") or {}).get("command", ""))):
                        open_[b["id"]] = (at, folders(b["input"]["command"]) | {o.get("cwd") or ""})
                    elif b.get("type") == "tool_result" and b.get("tool_use_id") in open_:
                        start, where = open_.pop(b["tool_use_id"])
                        yield start, at, where
            except (ValueError, KeyError, TypeError, AttributeError):
                continue


def spans(w, home):
    if w["agent"] == "claude":
        main = glob.glob(os.path.join(home, ".claude/projects/*", f"{w['session']}.jsonl")) if w.get("session") else []
        for path in main + (glob.glob(os.path.join(main[0][:-6], "**", "*.jsonl"), recursive=True) if main else []):
            yield from claude_spans(path)
    elif w["agent"] in READERS and w.get("folder"):
        sessions, _, read = READERS[w["agent"]]
        for _, found in sessions(w, home)(lambda x: list(read(x))):
            yield from found


def git(folder, *args):
    try:
        r = subprocess.run(["git", "-C", folder, *args], capture_output=True, text=True, errors="replace", timeout=20, stdin=subprocess.DEVNULL)
        return r.stdout if r.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        return ""


def commits(people, home):
    """{id: {day: how many commits}} of every worker and coordinator, since since()."""
    start = datetime.datetime.combine(since(), datetime.time()).timestamp()
    repo_of, logs, taken = {}, {}, {}

    def repo(folder):
        if folder not in repo_of:
            repo_of[folder] = git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir").strip() if os.path.isdir(folder) else ""
        return repo_of[folder]

    def log(repo_):
        if repo_ not in logs:
            read = lambda *which: [(int(at), text) for at, text in (l.split(" ", 1) for l in git(repo_, "log", *which, f"--since=@{int(start)}", "--format=%at %s").splitlines() if " " in l)]
            kept = set(read("--all"))
            times = {at for at, _ in kept}
            # Of the reflog only what no branch has any more, in no newer version either.
            logs[repo_] = kept | {(at, text) for at, text in read("--reflog") if at not in times}
        return logs[repo_]

    for w in people:
        for begun, ended, where in spans(w, home):
            if ended < start:
                continue
            for r in {repo(f) for f in where | {w.get("folder") or "", w.get("repo") or ""}} - {""}:
                for c in log(r):
                    # A second of slack: Git keeps whole seconds. In two sessions' time it is the shorter command's.
                    if c[0] >= start and begun - 1 <= c[0] <= ended + 1:
                        key, long = (r, *c), ended - begun
                        if key not in taken or long < taken[key][1]:
                            taken[key] = (w["id"], long)
    out = {w["id"]: {} for w in people}
    for (_, at, _), (id, _) in taken.items():
        day = datetime.date.fromtimestamp(at).isoformat()
        out[id][day] = out[id].get(day, 0) + 1
    return out
