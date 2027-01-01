#!/usr/bin/env python3
"""Who may do what in the tracker, moving old data to several coordinators, and their life.

Run: python3 mods/workers/tests/test_workers.py
Everything is made up: hc, herdr-app, ps and the agents are small stand-ins in a folder of its own, so
no real terminal, worker or data is touched.
"""
import datetime, json, os, shutil, sqlite3, subprocess, sys, tempfile, time, unittest
from concurrent.futures import ThreadPoolExecutor

SCRIPT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "workers.py")
FAKE = '''#!%s
import fcntl, json, os, sys
root = os.environ["FAKE"]; me = os.path.basename(sys.argv[0]); a = sys.argv[1:]
if me == "ps":
    # The command runs in the terminal whose program is 100, under Herdr's core; the panels run under the app.
    top = "Herdr" if os.environ.get("CALLER", "panel") == "panel" else "herdr-core"
    print(os.getppid(), 100, "python3"); print(100, 50, "zsh"); print(50, 1, top); sys.exit()
lock = open(root + "/.lock", "w"); fcntl.flock(lock, fcntl.LOCK_EX)
path = root + "/world.json"; world = json.load(open(path)); terms = world["terminals"]
log = lambda *x: open(root + "/log", "a").write(json.dumps(x) + "\\n")
def get(t):
    x = terms[t]
    return {"address": t, "state": x.get("state", "live"), "pid": 100 if t == os.environ.get("CALLER") else 900, "parent": x.get("parent"),
            "foreground": {"argv": [x.get("front", "claude")]}, "status": {"state": x.get("status", "idle")}}
if me == "hc":
    if a[0] == "get":
        if a[1] not in terms: sys.exit(1)
        print(json.dumps(get(a[1])))
    elif a[0] == "ls": print(json.dumps({"terminals": [{"address": t, "cwd": x.get("cwd", "")} for t, x in terms.items()]}))
    elif a[0] == "send": log("send", a[1], a[3])
elif me == "herdr-app":
    if a[0] == "ls": print(json.dumps({"spaces": [{"id": s, "machine": None, "tabs": []} for s in world["spaces"]]})); sys.exit()
    op, args = a[1], json.loads(a[2]); log(op, args)
    if world.get("broken"): print(json.dumps({"error": "no window"})); sys.exit(1)
    if op in ("tab.new", "space.new"):
        world["n"] += 1; t = "n%%d" %% world["n"]
        terms[t] = {"front": args["argv"][0]}; space = args.get("space") or "s%%d" %% world["n"]
        if space not in world["spaces"]: world["spaces"].append(space)
        print(json.dumps({"terminal": t, "tab": "tab-" + t, "space": space}))
    elif op == "terminal.kill": terms[args["terminal"]]["state"] = "exited"; print("{}")
    else: print("{}")
    json.dump(world, open(path, "w"))
''' % sys.executable


def worker(id, terminal, **more):
    return {"id": id, "name": f"kerja-{id}", "project": "toko", "folder": "/x", "repo": "/x", "branch": None, "agent": "claude", "title": "Contoh", "brief": "b", "status": "developing", "next": "",
            "decision": None, "report": None, "terminal": terminal, "tab": f"tab-{terminal}", "space": "s0", "session": "s", "created": 1, "updated": 5, "archived": None, "events": [], **more}


class Case(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="uji-workers-")
        self.addCleanup(shutil.rmtree, self.root)
        self.bin, self.dir, self.home = (os.path.join(self.root, x) for x in ("bin", "data", "home"))
        for x in (self.bin, self.dir, os.path.join(self.home, "Projects/toko/.git"), os.path.join(self.home, "Projects/kasir/.git")):
            os.makedirs(x)
        for x in ("hc", "herdr-app", "ps"):
            with open(os.path.join(self.bin, x), "w") as f:
                f.write(FAKE)
            os.chmod(os.path.join(self.bin, x), 0o755)
        for x in ("claude", "codex", "agy"):  # gemini is not installed
            with open(os.path.join(self.bin, x), "w") as f:
                f.write("#!/bin/sh\necho --no-daemon\n")
            os.chmod(os.path.join(self.bin, x), 0o755)
        self.toko = os.path.join(self.home, "Projects/toko")
        self.world({"tA": {}, "tB": {"front": "codex"}, "t1": {}, "t2": {}, "t3": {}, "tX": {}, "tS": {"front": "zsh"}, "tO": {}, "h1": {"parent": "t1", "front": "python3"}, "hA": {"parent": "tA"}, "far": {"cwd": "/x"}})
        self.save({"last": 3, "lastCoordinator": 2, "former": [{"terminal": "tO", "name": "Lama", "at": 1}],
                   "coordinators": [self.boss("c1", "COORDINATOR", "tA"), self.boss("c2", "Gudang", "tB", agent="codex")],
                   "workers": [worker("w1", "t1", owner="c1"), worker("w2", "t2", owner="c2"), worker("w3", "t3", owner="c1", archived=9)]})

    boss = staticmethod(lambda id, name, terminal, **more: {"id": id, "name": name, "icon": "crown", "agent": "claude", "terminal": terminal, "tab": f"tab-{terminal}", "space": "s0", "session": "old", "folder": "/x", "created": 1, **more})

    def world(self, terminals, **more):
        with open(os.path.join(self.root, "world.json"), "w") as f:
            json.dump({"terminals": terminals, "spaces": ["s0"], "n": 0, **more}, f)

    def change(self, **more):
        with open(os.path.join(self.root, "world.json")) as f:
            w = json.load(f)
        for t, x in more.pop("terminals", {}).items():
            w["terminals"][t] = x
        self.world(w["terminals"], **more)

    def save(self, state):
        with open(os.path.join(self.dir, "workers.json"), "w") as f:
            json.dump(state, f)

    @property
    def state(self):
        with open(os.path.join(self.dir, "workers.json")) as f:
            return json.load(f)

    def log(self):
        try:
            with open(os.path.join(self.root, "log")) as f:
                return [json.loads(l) for l in f]
        except FileNotFoundError:
            return []

    def run_as(self, terminal, *args, told=True):
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": self.home, "FAKE": self.root, "CALLER": terminal or "panel"}
        if told and terminal:
            env["HC_TERMINAL_ID"] = terminal if told is True else told
        return subprocess.run([sys.executable, "-B", SCRIPT, "--dir", self.dir, *args], capture_output=True, text=True, env=env, timeout=60)

    def ok(self, terminal, *args, **more):
        r = self.run_as(terminal, *args, **more)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout.strip()

    def no(self, terminal, words, *args, **more):
        before = self.state
        r = self.run_as(terminal, *args, **more)
        self.assertNotEqual(r.returncode, 0, f"allowed: {args}")
        self.assertIn(words, r.stderr)
        self.assertEqual(self.state, before)

    def of(self, id):
        return next(w for w in self.state["workers"] if w["id"] == id)

    def start(self, terminal, *more, project=None):
        return self.run_as(terminal, "start", "--project", project or self.toko, "--agent", "claude", "--title", "Uji", "--brief", "b", *more)


class Rights(Case):
    def test_coordinator_has_only_its_own(self):
        self.ok("tA", "message", "w1", "halo")
        self.ok("tA", "set", "w1", "--status", "testing")
        for args in (["message", "w2", "halo"], ["set", "w2", "--status", "idle"], ["archive", "w2"], ["progress", "w2", "x"], ["report", "w2", "x"], ["decide", "w2", "x"], ["answer", "w2", "x"], ["resume", "w2"]):
            self.no("tA", "belongs to coordinator Gudang (c2), not to you (c1)", *args)
        self.assertEqual([x[1] for x in self.log()], ["t1"])
        self.ok("tA", "archive", "w1")

    def test_coordinator_reads_the_others(self):
        self.assertEqual(self.ok("tA", "list").split("\t")[0], "w1")
        self.assertIn("w2", self.ok("tA", "list", "--everyone"))
        self.assertEqual(json.loads(self.ok("tA", "show", "w2"))["id"], "w2")
        self.assertIn("w3", self.ok("tA", "list", "--all"))

    def test_coordinator_manages_no_coordinators(self):
        for args in (["coordinator-add", "--name", "X", "--agent", "claude"], ["coordinator-edit", "c1", "--name", "X"], ["coordinator-move", "c2", "c1"], ["coordinator-delete", "c2"], ["assign", "w2", "c1"], ["coordinator", "c2"]):
            self.no("tA", "only the person", *args)
        self.no("tA", "only to its own workers", "message", "c2", "halo")

    def test_worker_changes_only_itself_and_reports_to_its_owner(self):
        self.ok("t2", "progress", "w2", "jalan")
        self.ok("t2", "decide", "w2", "A atau B?")
        self.ok("t2", "message", "coordinator", "tanya")
        self.ok("t1", "set", "w1", "--status", "complete")
        self.assertEqual([x[1] for x in self.log()], ["tB", "tB", "tA"])
        self.no("t2", "you are w2", "set", "w1", "--status", "idle")
        for args in (["message", "w1", "x"], ["archive", "w2"], ["answer", "w2", "ya"], ["message", "c1", "x"]):
            self.no("t2", "ask your coordinator", *args)
        r = self.start("t2")
        self.assertIn("ask your coordinator", r.stderr)

    def test_the_person_may_do_everything(self):
        self.ok(None, "message", "w1", "a")
        self.ok(None, "message", "w2", "b")
        self.ok(None, "message", "c2", "c")
        self.ok(None, "message", "coordinator", "d")
        self.ok("tS", "archive", "w2")  # typed in a plain shell
        self.assertEqual([x[1] for x in self.log()], ["t1", "t2", "tB", "tA"])

    def test_an_agent_that_is_nobody_and_a_replaced_one_only_read(self):
        self.no("tX", "it can only read", "archive", "w1")
        self.no("tO", "was replaced as coordinator Lama", "message", "w1", "x")
        self.assertIn("w1", self.ok("tO", "list"))
        self.assertIn("it can only read", self.start("tX").stderr)

    def test_the_variable_alone_makes_no_coordinator(self):
        self.no("t1", "ask your coordinator", "archive", "w1", told="tA")
        self.no("tB", "belongs to coordinator COORDINATOR", "archive", "w1", told="tA")
        self.no("tB", "belongs to coordinator COORDINATOR", "archive", "w1", told=False)

    def test_a_helper_counts_as_who_started_it(self):
        self.no("h1", "ask your coordinator", "archive", "w1")
        self.ok("h1", "progress", "w1", "x")
        self.no("hA", "not to you (c1)", "archive", "w2")
        self.ok("hA", "archive", "w1")


class Starting(Case):
    def test_owner_and_one_row_of_numbers(self):
        self.assertEqual(self.start("tA", project=os.path.join(self.home, "Projects/kasir")).stdout.strip(), "w4")
        self.assertEqual(self.start("tB", project=self.toko).stdout.strip(), "w5")
        self.assertEqual(self.start(None, "--coordinator", "c2", "--shared").stdout.strip(), "w6")
        self.assertEqual([self.of(x)["owner"] for x in ("w4", "w5", "w6")], ["c1", "c2", "c2"])
        self.assertIn("only for itself", self.start("tA", "--coordinator", "c2").stderr)

    def test_the_same_repository(self):
        self.assertEqual(self.start("tA").returncode, 0)
        r = self.start("tB")
        self.assertIn("Use --worktree", r.stderr)
        self.assertEqual(len(self.state["workers"]), 4)
        self.assertEqual(self.start("tB", "--shared").returncode, 0)
        r = self.start("tB", "--shared")
        self.assertEqual(r.returncode, 0)
        self.assertIn("also works in this folder", r.stderr)

    def test_a_worktree_needs_no_word(self):
        shutil.rmtree(self.toko)
        subprocess.run(["git", "-c", "init.defaultBranch=main", "init", "-q", self.toko], check=True)
        subprocess.run(["git", "-C", self.toko, "-c", "user.name=u", "-c", "user.email=u@example.com", "commit", "-q", "--allow-empty", "-m", "x"], check=True)
        self.assertEqual(self.start("tA").returncode, 0)
        r = self.start("tB", "--worktree")
        self.assertEqual((r.returncode, r.stderr), (0, ""))
        self.assertNotEqual(self.of("w5")["folder"], self.toko)

    def test_many_at_once_lose_nothing(self):
        with ThreadPoolExecutor(12) as pool:
            jobs = [pool.submit(self.start, t, "--shared") for t in ("tA", "tB") * 4] + [pool.submit(self.run_as, t, "progress", w, f"n{i}") for i in range(6) for t, w in (("t1", "w1"), ("t2", "w2"))]
            for j in jobs:
                self.assertEqual(j.result().returncode, 0, j.result().stderr)
        s = self.state
        self.assertEqual(sorted(int(w["id"][1:]) for w in s["workers"]), list(range(1, 12)))
        self.assertEqual([sum(w["owner"] == c for w in s["workers"]) for c in ("c1", "c2")], [6, 5])
        self.assertEqual([len(self.of(w)["events"]) for w in ("w1", "w2")], [6, 6])
        self.assertTrue(all(w["terminal"] for w in s["workers"]))


class Migration(Case):
    OLD = {"terminal": "tA", "tab": "tab-tA", "space": "s0", "session": "sesi", "folder": "/x", "agent": "claude", "created": 7, "trusted": True}

    def setUp(self):
        super().setUp()
        self.old = {"last": 9, "coordinator": self.OLD, "workers": [worker("w1", "t1"), worker("w2", "t2"), worker("w4", "t3", archived=3)]}
        self.save(self.old)

    def backups(self):
        folder = os.path.join(self.dir, "backup")
        return sorted(os.listdir(folder)) if os.path.isdir(folder) else []

    def test_all_go_to_the_first_and_nothing_else_changes(self):
        self.ok(None, "migrate")
        s = self.state
        self.assertEqual(s["coordinators"], [{"id": "c1", "name": "COORDINATOR", "icon": "crown", **self.OLD}])
        self.assertEqual(s["last"], 9)
        self.assertNotIn("coordinator", s)
        self.assertEqual([{k: v for k, v in w.items() if k != "owner"} for w in s["workers"]], self.old["workers"])
        self.assertEqual({w["owner"] for w in s["workers"]}, {"c1"})
        self.assertEqual(self.log(), [])

    def test_a_copy_is_kept_once(self):
        self.ok(None, "migrate")
        self.ok(None, "migrate")
        self.assertEqual(len(self.backups()), 1)
        with open(os.path.join(self.dir, "backup", self.backups()[0])) as f:
            self.assertEqual(json.load(f), self.old)

    def test_reading_writes_nothing(self):
        self.assertIn("w1", self.ok("tA", "list"))
        self.assertEqual(self.state, self.old)
        self.assertEqual(self.backups(), [])

    def test_the_commands_used_until_now(self):
        self.ok("t1", "set", "w1", "--status", "testing", "--next", "x")
        self.ok("t1", "progress", "w1", "x")
        self.ok("tA", "message", "w2", "x")
        self.ok("t2", "report", "w2", "x")
        self.ok("t2", "set", "w2", "--status", "complete")
        self.ok("tA", "show", "w2")
        self.assertEqual(self.ok(None, "coordinator"), "tA")
        self.assertEqual(self.start("tA").stdout.strip(), "w10")
        self.assertEqual(self.log()[1][1], "tA")

    def test_from_nothing_and_from_no_coordinator(self):
        self.save({"last": 1, "coordinator": None, "workers": [worker("w1", "t1")]})
        self.ok(None, "migrate")
        self.assertEqual((self.state["coordinators"][0]["terminal"], self.of("w1")["owner"]), (None, "c1"))
        os.remove(os.path.join(self.dir, "workers.json"))
        self.ok(None, "migrate")
        self.assertEqual(len(self.state["coordinators"]), 1)

    def test_no_worker_without_an_owner(self):
        s = {"last": 2, "lastCoordinator": 1, "former": [], "coordinators": [self.boss("c1", "A", "tA")], "workers": [worker("w1", "t1", owner="c9"), worker("w2", "t2")]}
        self.save(s)
        self.ok("t1", "progress", "w1", "x")
        self.assertEqual({w["owner"] for w in self.state["workers"]}, {"c1"})


def proto(*pairs):
    """A protobuf message of (number, int | str | bytes), as Antigravity writes them."""
    def varint(n):
        out = b""
        while True:
            n, low = n >> 7, n & 127
            out += bytes([low | (128 if n else 0)])
            if not n:
                return out
    out = b""
    for k, v in pairs:
        v = v.encode() if isinstance(v, str) else v
        out += varint(k << 3) + varint(v) if isinstance(v, int) else varint(k << 3 | 2) + varint(len(v)) + v
    return out


class Spending(Case):
    """Tokens of Antigravity and Codex, from made-up files of theirs."""
    def antigravity(self, name, folder, start, calls):
        where = os.path.join(self.home, ".gemini/antigravity-cli/conversations")
        os.makedirs(where, exist_ok=True)
        db = sqlite3.connect(os.path.join(where, name + ".db"))
        db.executescript("create table steps (idx integer, metadata blob, step_payload blob); create table gen_metadata (idx integer, data blob); create table trajectory_metadata_blob (data blob)")
        db.execute("insert into trajectory_metadata_blob values (?)", (proto((1, "file://" + folder)),))
        db.execute("insert into steps values (0, null, ?)", (start.encode(),))
        for i, (new, out, read, model, at) in enumerate(calls):
            db.execute("insert into steps values (?, ?, null)", (i + 200, proto((1, proto((1, at))))))
            use = proto((2, new), (3, out), *([(5, read)] if read else []))
            db.execute("insert into gen_metadata values (?, ?)", (i, proto((1, proto((4, use), (9, proto((10, proto((4, 512000))))), (19, model))), (2, bytes([(i + 200) & 127 | 128, (i + 200) >> 7])))))
        db.commit(); db.close()

    def codex(self, folder, start, model, calls):
        where = os.path.join(self.home, ".codex/sessions/2027/01/01")
        os.makedirs(where, exist_ok=True)
        rows, total = [("session_meta", {"cwd": folder}), ("response_item", {"text": start}), ("turn_context", {"model": model})], 0
        for new, read, out in calls:
            total += new + read + out
            info = {"total_token_usage": {"total_tokens": total}, "last_token_usage": {"input_tokens": new + read, "cached_input_tokens": read, "output_tokens": out}, "model_context_window": 272000}
            rows += [("event_msg", {"type": "token_count", "info": info})] * 2  # written twice, counted once
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with open(os.path.join(where, f"rollout-{len(os.listdir(where))}.jsonl"), "w") as f:
            f.writelines(json.dumps({"timestamp": now, "type": k, "payload": p}) + "\n" for k, p in rows)

    def figures(self, *workers):
        state = self.state
        state["workers"] = list(workers)
        self.save(state)
        r = self.run_as(None, "stats")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.all = json.loads(r.stdout)
        return {k: v["usage"] for k, v in self.all.items()}

    def repo(self, *times):
        where = os.path.join(self.home, "Projects/kode")
        os.makedirs(where)
        git = lambda *a, **env: subprocess.run(["git", "-C", where, "-c", "user.name=u", "-c", "user.email=u@x", *a], check=True, capture_output=True, env={**os.environ, **env})
        git("init", "-q")
        for i, at in enumerate(times):
            git("commit", "-q", "--allow-empty", "-m", f"k{i}", GIT_AUTHOR_DATE=f"@{int(at)} +0000", GIT_COMMITTER_DATE=f"@{int(at)} +0000")
        return where, git

    def claude(self, session, folder, *spans, command="git add -A && git commit -qm x"):
        where = os.path.join(self.home, ".claude/projects/p")
        os.makedirs(where, exist_ok=True)
        iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat()
        with open(os.path.join(where, session + ".jsonl"), "w") as f:
            for i, (a, b) in enumerate(spans):
                f.write(json.dumps({"timestamp": iso(a), "cwd": folder, "message": {"id": f"m{i}", "model": "claude-opus-5-6", "usage": {"input_tokens": 1_000_000, "output_tokens": 0}, "content": [{"type": "tool_use", "id": f"c{i}", "input": {"command": command}}]}}) + "\n")
                f.write(json.dumps({"timestamp": iso(b), "message": {"content": [{"type": "tool_result", "tool_use_id": f"c{i}", "content": ""}]}}) + "\n")

    def test_commits_by_session_and_day(self):
        now = time.time()
        # One commit of each session, one of the person between them, and one within both commands' time.
        where, git = self.repo(now - 400, now - 300, now - 200, now - 100)
        self.claude("s1", where, (now - 402, now - 398), (now - 130, now - 60))
        self.claude("s2", where, (now - 202, now - 198), (now - 102, now - 98))
        self.claude("s3", where, (now - 302, now - 298), command="git log")
        people = [worker(f"w{i}", "t7", folder=where, repo=where, session=f"s{i}", owner="c1") for i in (1, 2, 3)]
        self.figures(people[0], {**people[1], "archived": 5}, people[2])
        made = {k: sum(v["commits"].values()) for k, v in self.all.items()}
        self.assertEqual((made["w1"], made["w2"], made["w3"]), (1, 2, 0))
        day = datetime.date.fromtimestamp(now).isoformat()
        if datetime.date.fromtimestamp(now - 402).isoformat() == day:
            self.assertEqual(self.all["w2"]["commits"], {day: 2})
            self.assertAlmostEqual(self.all["w2"]["usage"]["days"][day]["cost"], 8)
        # Made again on another branch and the old one dropped: still one commit.
        git("commit", "-q", "--amend", "--allow-empty", "-m", "k3 lagi")
        self.figures(*people)
        self.assertEqual(sum(self.all["w2"]["commits"].values()), 2)

    def test_antigravity(self):
        now = int(time.time())
        brief = "python3 /a/workers.py --dir /b report w7 - < file"
        self.antigravity("a", "/p/toko", brief, [(1_000_000, 100_000, 0, "gemini-4-neon", now - 3 * 86400), (100_000, 10_000, 1_000_000, "gemini-4-neon", now)])
        self.antigravity("b", "/p/toko", "the person's own chat", [(9_000_000, 0, 0, "gemini-4-neon", now)])
        self.antigravity("c", "/p/toko-lain", brief, [(9_000_000, 0, 0, "gemini-4-neon", now)])
        self.antigravity("d", "/p/toko", brief.replace("w7", "w70"), [(9_000_000, 0, 0, "gemini-4-neon", now)])
        u = self.figures(worker("w7", "t7", agent="agy", folder="/p/toko", owner="c1"))["w7"]
        self.assertAlmostEqual(u["cost"], 4.5 + .3 + .15 + .15)
        self.assertAlmostEqual(u["today"], .6)
        self.assertEqual((u["calls"], u["context"], u["window"], u["priced"]), (2, 1_100_000, 512000, True))

    def test_codex(self):
        self.codex("/p/toko", "workers.py progress w7", "gpt-6.2-sol", [(100_000, 100_000, 10_000), (100_000, 200_000, 10_000)])
        u = self.figures(worker("w7", "t7", agent="codex", folder="/p/toko", owner="c1"))["w7"]
        self.assertEqual(u["calls"], 2)
        self.assertAlmostEqual(u["today"], (.2 + .01 + .1) + (.4 + .04 + .15))  # the second is a long one

    def test_unknown_model_and_none(self):
        self.codex("/p/toko", "workers.py progress w7", "gpt-9-baru", [(100, 0, 10)])
        all_ = self.figures(*(worker(i, "t7", agent=a, folder="/p/toko", owner="c1") for i, a in (("w7", "codex"), ("w8", "agy"), ("w9", "gemini"))))
        self.assertFalse(all_["w7"]["priced"])
        self.assertEqual((all_["w8"], all_["w9"]), (None, None))


class Life(Case):
    def test_add_and_open(self):
        self.assertEqual(self.ok(None, "coordinator-add", "--name", "Pemasaran", "--agent", "agy", "--icon", "leaf"), "c3")
        t = self.ok(None, "coordinator", "c3")
        self.assertEqual(self.ok(None, "coordinator", "c3"), t)
        opened = [x for x in self.log() if x[0] in ("tab.new", "space.new")]
        self.assertEqual(len(opened), 1)
        self.assertEqual((opened[0][0], opened[0][1]["space"], opened[0][1]["name"], opened[0][1]["argv"], opened[0][1]["focus"]), ("tab.new", "s0", "Pemasaran", ["agy", "-i"], False))
        self.assertIn("Pemasaran (c3)", opened[0][1]["task"])
        with open(os.path.join(self.dir, "guide-c3.md")) as f:
            self.assertNotRegex(f.read(), r"\{(ME|NAME|ID)\}")
        self.assertEqual(self.start(t, project=os.path.join(self.home, "Projects/kasir")).returncode, 0)
        self.assertEqual(self.of("w4")["owner"], "c3")

    def test_claude_gets_its_instructions_as_such(self):
        self.ok(None, "coordinator-add", "--name", "Riset", "--agent", "claude")
        self.ok(None, "coordinator", "c3")
        argv = self.log()[-1][1]["argv"]
        self.assertIn("Riset (c3)", argv[argv.index("--append-system-prompt") + 1])
        self.assertNotIn("task", self.log()[-1][1])

    def test_two_clicks_open_one(self):
        self.ok(None, "coordinator-add", "--name", "Riset", "--agent", "claude")
        with ThreadPoolExecutor(4) as pool:
            self.assertEqual(len({x for x in pool.map(lambda _: self.ok(None, "coordinator", "c3"), range(4))}), 1)

    def test_what_is_refused(self):
        self.no(None, "not installed", "coordinator-add", "--name", "G", "--agent", "gemini")
        self.no(None, "called gudang already", "coordinator-add", "--name", "gudang", "--agent", "claude")
        self.no(None, "a name is needed", "coordinator-add", "--name", "  ", "--agent", "claude")
        self.no(None, "longer than 40", "coordinator-edit", "c1", "--name", "x" * 41)

    def test_name_and_icon(self):
        self.ok(None, "coordinator-edit", "c1", "--name", "Utama", "--icon", "star")
        c = self.state["coordinators"][0]
        self.assertEqual((c["name"], c["icon"], c["terminal"], c["session"]), ("Utama", "star", "tA", "old"))
        self.assertEqual(self.log(), [["tab.rename", {"id": "tab-tA", "name": "Utama"}]])

    def test_another_provider_needs_a_yes_and_keeps_the_workers(self):
        self.no(None, "can't move to another provider", "coordinator-edit", "c1", "--agent", "codex")
        self.ok(None, "coordinator-edit", "c1", "--agent", "codex", "--fresh")
        c = self.state["coordinators"][0]
        self.assertEqual((c["id"], c["agent"], c["terminal"], c["session"]), ("c1", "codex", "n1", None))
        self.assertEqual([self.of(w)["owner"] for w in ("w1", "w3")], ["c1", "c1"])
        self.assertNotIn("terminal.kill", [x[0] for x in self.log()])
        self.no("tA", "was replaced", "archive", "w1")  # the old session, still open
        self.ok("n1", "message", "w1", "x")
        self.ok("t1", "decide", "w1", "?")
        self.assertEqual(self.log()[-1][1], "n1")

    def test_the_old_session_is_closed_only_when_asked(self):
        self.ok(None, "coordinator-edit", "c2", "--fresh", "--close-old")
        self.assertEqual([x[1] for x in self.log() if x[0] == "terminal.kill"], [{"terminal": "tB"}])

    def test_a_session_that_does_not_open_changes_nothing(self):
        self.change(broken=True)
        self.no(None, "was not opened", "coordinator-edit", "c1", "--agent", "codex", "--fresh")

    def test_delete(self):
        self.no(None, "still has 1 workers", "coordinator-delete", "c2")
        self.assertEqual(self.ok(None, "coordinator-move", "c2", "c1"), "w2")
        self.assertIn("moved these workers to you: w2", self.log()[-1][2])
        self.assertEqual(self.of("w2")["updated"], 5)
        self.ok(None, "coordinator-delete", "c2")
        self.assertEqual([c["id"] for c in self.state["coordinators"]], ["c1"])
        self.no("tB", "was replaced", "archive", "w2")
        self.no(None, "last coordinator", "coordinator-delete", "c1")
        self.assertEqual(self.ok(None, "coordinator-add", "--name", "Gudang", "--agent", "claude"), "c3")

    def test_archived_ones_count_too(self):
        self.ok(None, "assign", "w2", "c1")
        self.ok(None, "assign", "w3", "c2")
        self.no(None, "archived ones included", "coordinator-delete", "c2")

    def test_a_closed_tab_keeps_who_it_was(self):
        self.change(terminals={"tA": {"state": "exited"}})
        t = self.ok(None, "coordinator")
        self.assertNotEqual(t, "tA")
        self.assertEqual({w["owner"] for w in self.state["workers"] if w["id"] != "w2"}, {"c1"})
        self.ok(t, "message", "w1", "x")


if __name__ == "__main__":
    unittest.main(verbosity=1)
