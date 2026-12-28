#!/usr/bin/env python3
"""The Herdr inbox: things waiting for the person. Used by the inbox panel and by agents.

  inbox.py add "title" [--kind todo|reply|review|decide] [--note text] [--from name] [--folder path]
  inbox.py status i3 "what is happening now" [--from name]
  inbox.py done i3 | reopen i3 | list [--all]

Kept in ~/.config/herdr-app/inbox/inbox.json; every change happens under a lock, so agents and
the panel can write at the same time. `open` beside it holds the number of open items.
"""
import argparse, fcntl, json, os, sys, tempfile, time

KINDS = ("todo", "reply", "review", "decide")
HISTORY = 100


def fail(text):
    sys.exit(f"inbox: {text}")


def replace(path, text):
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def text(value, name, most):
    value = str(value or "").strip()
    if len(value) > most:
        fail(f"{name} is longer than {most} characters")
    return value


def change(state, op):
    """Applies one change and returns the id it was about."""
    now, kind = int(time.time() * 1000), op.get("op")
    by = text(op.get("from"), "from", 80) or "saya"
    if kind == "add":
        title = " ".join(text(op.get("title"), "title", 500).split())
        if not title:
            fail("a title is needed")
        if op.get("kind", "todo") not in KINDS:
            fail(f"kind is one of {', '.join(KINDS)}")
        state["last"] += 1
        item = {"id": f"i{state['last']}", "kind": op.get("kind", "todo"), "title": title, "note": text(op.get("note"), "note", 20000),
                "from": by, "folder": op.get("folder") or None, "created": now, "updated": now, "done": None, "status": None, "sent": None,
                "history": [{"at": now, "text": f"dicatat oleh {by}"}]}
        state["items"].append(item)
        return item["id"]
    item = next((i for i in state["items"] if i["id"] == op.get("id")), None)
    if not item:
        fail(f"there is no item {op.get('id')}")
    if kind == "delete":
        state["items"].remove(item)
        return item["id"]
    if kind == "edit":
        title = " ".join(text(op.get("title"), "title", 500).split())
        if not title:
            fail("a title is needed")
        if op.get("kind") not in KINDS:
            fail(f"kind is one of {', '.join(KINDS)}")
        item.update(title=title, note=text(op.get("note"), "note", 20000), kind=op["kind"], folder=op.get("folder") or None)
        line = "diubah"
    elif kind == "status":
        line = " ".join(text(op.get("text"), "status", 2000).split())
        if not line:
            fail("a status text is needed")
        item["status"] = {"text": line, "at": now, "by": by}
        line = f"{by}: {line}"
    elif kind == "sent":
        item["sent"] = {"to": op["to"], "terminal": op.get("terminal"), "at": now}
        item["status"] = {"text": f"Dikirim ke {op['to']}", "at": now, "by": "saya"}
        line = f"dikirim ke {op['to']}: {' '.join(str(op.get('text', '')).split())[:300]}"
    elif kind == "done":
        item["done"], line = now, f"selesai ({by})"
    elif kind == "reopen":
        item["done"], line = None, f"dibuka lagi ({by})"
    else:
        fail(f"unknown change {kind}")
    item["updated"] = now
    item["history"] = ([{"at": now, "text": line}] + item["history"])[:HISTORY]
    return item["id"]


def main():
    p = argparse.ArgumentParser(prog="inbox.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dir", default=os.path.join(os.environ.get("HERDR_APP_HOME") or os.path.expanduser("~/.config/herdr-app"), "inbox"), help=argparse.SUPPRESS)
    s = p.add_subparsers(dest="op", required=True)
    a = s.add_parser("add")
    a.add_argument("title")
    a.add_argument("--kind", default="todo", choices=KINDS)
    a.add_argument("--note", default="")
    a.add_argument("--from", default="agent")
    a.add_argument("--folder", default=os.getcwd())
    a = s.add_parser("status")
    a.add_argument("id")
    a.add_argument("text")
    a.add_argument("--from", default="worker")
    for name in ("done", "reopen"):
        a = s.add_parser(name)
        a.add_argument("id")
        a.add_argument("--from", default="worker")
    s.add_parser("list").add_argument("--all", action="store_true")
    s.add_parser("apply", help="the panel's own: one change as JSON").add_argument("json")
    args = vars(p.parse_args())
    folder, op = args.pop("dir"), args["op"]
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, "inbox.json")
    # The lock is beside the folder's data but outside what a rename replaces.
    with open(os.path.join(folder, ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            with open(path, encoding="utf-8") as f:
                state = json.load(f)
        except FileNotFoundError:
            state = {"last": 0, "items": []}
        except ValueError as e:
            fail(f"{path} is not valid JSON ({e}); nothing was changed")
        if op == "list":
            for i in state["items"]:
                if args["all"] or not i["done"]:
                    print(f"{i['id']}\t{i['kind']}\t{'done' if i['done'] else 'open'}\t{i['title']}")
            return
        change_ = json.loads(args["json"]) if op == "apply" else args
        done = None if change_.get("op") == "read" else change(state, change_)
        if done:
            replace(path, json.dumps(state, ensure_ascii=False, indent=1))
            replace(os.path.join(folder, "open"), str(sum(not i["done"] for i in state["items"])))
    print(json.dumps({"id": done, "items": state["items"]}, ensure_ascii=False) if op == "apply" else done)


main()
