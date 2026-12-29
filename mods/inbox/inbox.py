#!/usr/bin/env python3
"""The Herdr inbox: things waiting for the person. Used by the inbox panel and by agents.

  inbox.py add "title" [--kind todo|reply|review|decide] [--note text] [--from name] [--folder path]
  inbox.py status i3 "what is happening now" [--from name]
  inbox.py done i3 | reopen i3 | list [--all]

Kept in ~/.config/herdr-app/inbox/inbox.json; every change happens under a lock, so agents and
the panel can write at the same time. `open` beside it holds the number of open items.

The person makes labels in the panel and puts them on items: `labels` has their ids, names and
colors, an item the ids of its own. How far an item is (`stage`: todo, doing, waiting, done) is the
person's to set, in the panel; handing it to an agent makes it doing. It is apart from its kind and
from the status line agents write. `done` holds when it was finished and always agrees with it. What happened is kept as a code (`ev`), never as a sentence, so
the panel can say it in either language; older entries still have their sentence (`text`).
"""
import argparse, fcntl, json, os, sys, tempfile, time

KINDS = ("todo", "reply", "review", "decide")
STAGES = ("todo", "doing", "waiting", "done")
HISTORY = 100
# Colors by name: the panel draws each in the theme's own shade of it.
COLORS = ("red", "yellow", "green", "cyan", "blue", "purple", "gray")
LABELS = 60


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


def label_change(state, op):
    """Makes, changes or deletes a label, or puts one on an item. An item's own dates stay as they are."""
    kind, labels = op["op"], state.setdefault("labels", [])
    label = next((l for l in labels if l["id"] == op.get("label")), None)
    if kind != "label-add" and not label:
        fail(f"there is no label {op.get('label')}")
    if kind in ("label-add", "label-edit"):
        name = " ".join(text(op.get("name"), "name", 40).split())
        if not name:
            fail("a name is needed")
        if op.get("color") not in COLORS:
            fail(f"color is one of {', '.join(COLORS)}")
        if any(l is not label and l["name"].casefold() == name.casefold() for l in labels):
            fail(f"there is already a label {name}")
        if not label:
            if len(labels) >= LABELS:
                fail(f"there can be {LABELS} labels")
            state["lastLabel"] = state.get("lastLabel", 0) + 1
            label = {"id": f"l{state['lastLabel']}"}
            labels.append(label)
        label.update(name=name, color=op["color"])
        # One made at an item is put on it in the same change.
        item = next((i for i in state["items"] if i["id"] == op.get("item")), None)
        if item and label["id"] not in item.get("labels", []):
            item["labels"] = item.get("labels", []) + [label["id"]]
    elif kind == "label-delete":
        labels.remove(label)
        for i in state["items"]:
            if label["id"] in i.get("labels", []):
                i["labels"].remove(label["id"])
    else:
        item = next((i for i in state["items"] if i["id"] == op.get("id")), None)
        if not item:
            fail(f"there is no item {op.get('id')}")
        has = [x for x in item.get("labels", []) if x != label["id"]]
        item["labels"] = has + [label["id"]] if op.get("on") else has
    return label["id"]


def chosen(state, op):
    """The labels an item is saved with: the known ones, each once."""
    known = [l["id"] for l in state.get("labels", [])]
    return [x for x in known if x in (op.get("labels") or [])]


def staged(item):
    """How far an item is. Older ones have no stage, and `done` is what counts."""
    now = item.get("stage")
    return "done" if item.get("done") else now if now in STAGES[:-1] else "todo"


def change(state, op):
    """Applies one change and returns the id it was about."""
    now, kind = int(time.time() * 1000), op.get("op")
    if kind in ("label-add", "label-edit", "label-delete", "tag"):
        return label_change(state, op)
    by = text(op.get("from"), "from", 80) or "me"
    if kind == "add":
        title = " ".join(text(op.get("title"), "title", 500).split())
        if not title:
            fail("a title is needed")
        if op.get("kind", "todo") not in KINDS:
            fail(f"kind is one of {', '.join(KINDS)}")
        state["last"] += 1
        item = {"id": f"i{state['last']}", "kind": op.get("kind", "todo"), "title": title, "note": text(op.get("note"), "note", 20000),
                "from": by, "folder": op.get("folder") or None, "created": now, "updated": now, "done": None, "stage": "todo", "status": None, "sent": None,
                "labels": chosen(state, op), "history": [{"at": now, "ev": "added", "by": by}]}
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
        if "labels" in op:
            item["labels"] = chosen(state, op)
        event = {"ev": "edited"}
    elif kind == "status":
        line = " ".join(text(op.get("text"), "status", 2000).split())
        if not line:
            fail("a status text is needed")
        item["status"] = {"text": line, "at": now, "by": by}
        event = {"ev": "status", "by": by, "text": line}
    elif kind == "sent":
        item["sent"] = {"to": op["to"], "terminal": op.get("terminal"), "at": now}
        item["status"] = {"ev": "sent", "to": op["to"], "text": "", "at": now, "by": "me"}
        item["done"], item["stage"] = None, "doing"
        event = {"ev": "sent", "to": op["to"], "text": " ".join(str(op.get("text", "")).split())[:300]}
    elif kind == "done":
        item["done"], item["stage"], event = now, "done", {"ev": "done", "by": by}
    elif kind == "reopen":
        # One that is open already keeps how far it is.
        item["stage"] = "todo" if item["done"] else staged(item)
        item["done"], event = None, {"ev": "reopened", "by": by}
    elif kind == "stage":
        to = op.get("to")
        if to not in STAGES:
            fail(f"stage is one of {', '.join(STAGES)}")
        if to == staged(item):
            return item["id"]
        item["done"], item["stage"], event = now if to == "done" else None, to, {"ev": "stage", "to": to, "by": by}
    else:
        fail(f"unknown change {kind}")
    # How far it is doesn't count as news: the list, newest first, stays put while the person sorts it.
    if kind != "stage":
        item["updated"] = now
    item["history"] = ([{"at": now, **event}] + item["history"])[:HISTORY]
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
        for i in state["items"]:
            i["stage"] = staged(i)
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
    print(json.dumps({"id": done, "items": state["items"], "labels": state.get("labels", [])}, ensure_ascii=False) if op == "apply" else done)


main()
