#!/usr/bin/env python3
"""Copies what the mods share into each one that uses it (a mod can't import another's files), and
checks that every text is there in Indonesian and in English.

  sync.py          copy, then check
  sync.py --check  only say what differs or is missing (exits 1 when something is)
"""
import ast
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODS = HERE.parent / "mods"
DIALOGS = ("inbox", "workers", "jira", "slack", "sentry", "github-issues", "github-prs")
SPEAK = DIALOGS + ("claude-usage", "codex-usage", "google-ai-quota", "language", "toolbar-settings", "clock")
USES = {
    "modal.js": DIALOGS,
    "inbox-item.js": ("jira", "slack", "sentry", "github-issues"),
    "filter.js": ("inbox", "jira", "sentry", "github-issues", "github-prs"),
    "inbox-words.js": ("inbox", "workers"),
    "crew.js": ("inbox", "jira", "sentry", "github-issues", "github-prs"),
    "i18n.js": SPEAK,
    "en-shared.js": SPEAK,
}
# Scripts whose messages the mods show: "id" writes them in Indonesian (a key), "en" in English (a translation).
SCRIPTS = {"jira": ("jira.py", "id"), "slack": ("slack.py", "id"), "sentry": ("sentry.py", "id"), "inbox": ("inbox.py", "en"), "workers": ("workers.py", "en")}
# Only ever answers a wrong command of an agent or a mod, never something the person did.
INTERNAL = re.compile(r"^(kind is one of|color is one of|stage is one of|unknown change|give --status|no answer$)|looks like")

CALL = re.compile(r'\b(?:tr|mark)\("((?:[^"\\]|\\.)*)"')
BARE = re.compile(r"\b(?:tr|mark)\(\s*['`]")
HOLE = re.compile(r"\{(\d)(?::[^|}]*\|[^}]*)?\}")


def words(path):
    text = path.read_text(encoding="utf-8")
    return json.loads(text[text.index("export default ") + 15:text.rindex(";")])


def calls(path):
    text = path.read_text(encoding="utf-8")
    if BARE.search(text):
        yield None
    for m in CALL.finditer(text):
        yield json.loads(f'"{m[1]}"')


def messages(path):
    """The texts a script fails with, with {0} where it fills something in."""
    def texts(n):
        if isinstance(n, ast.JoinedStr):
            i = iter(range(10))
            yield "".join(v.value if isinstance(v, ast.Constant) else "{%d}" % next(i) for v in n.values)
        elif isinstance(n, ast.Constant):
            if isinstance(n.value, str) and " " in n.value.strip():
                yield n.value
        else:
            for child in ast.iter_child_nodes(n):
                yield from texts(child)

    for n in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        name = getattr(n.func, "id", "") if isinstance(n, ast.Call) else ""
        if name in ("fail", "Problem"):
            for a in n.args:
                yield from texts(a)
        elif name == "answer_of":  # what went wrong, then the program's own words
            yield from (f"{text}: {{0}}" for text in texts(n.args[1]))
        elif isinstance(n, ast.Dict):
            for k, v in zip(n.keys, n.values):
                if getattr(k, "value", None) == "error":
                    yield from texts(v)


def check():
    wrong, common, said = [], words(HERE / "en-shared.js"), set()
    for mod in SPEAK:
        folder = MODS / mod
        if not folder.is_dir():
            continue
        own, used = words(folder / "en.js"), set()
        for file in sorted(folder.glob("*.js")):
            if file.name in ("i18n.js", "en.js", "en-shared.js"):
                continue
            for key in calls(file):
                if key is None:
                    wrong.append(f"{mod}/{file.name}: tr() or mark() without a plain text in double quotes")
                    continue
                used.add(key)
                if key not in own and key not in common:
                    wrong.append(f"{mod}/{file.name}: has no English yet: {key}")
        said |= used
        told = set()
        if mod in SCRIPTS:
            script, language = SCRIPTS[mod]
            blank, all_ = (lambda s: HOLE.sub("{}", s)), {**common, **own}
            known = {blank(k): k for k in all_} if language == "id" else {blank(v): k for k, v in all_.items()}
            for text in messages(folder / script):
                if INTERNAL.search(text) or not re.search(r"[A-Za-z]{3}", HOLE.sub("", text)):
                    continue
                if blank(text) in known:
                    told.add(known[blank(text)])
                else:
                    wrong.append(f"{mod}/{script}: has no translation yet: {text}")
            source = (folder / script).read_text(encoding="utf-8")
            told |= {k for k in own if (k if language == "id" else own[k]) in source}
        said |= told
        for key in own:
            if key not in used | told:
                wrong.append(f"{mod}/en.js: no longer used: {key}")
    said |= {"Mandor"}  # called() in i18n.js: the space of the coordinator
    wrong += [f"en-shared.js: no longer used: {key}" for key in common if key not in said]
    for name, texts in [("en-shared.js", common)] + [(f"{m}/en.js", words(MODS / m / "en.js")) for m in SPEAK if (MODS / m).is_dir()]:
        for key, text in texts.items():
            if not text.strip() or set(HOLE.findall(key)) != set(HOLE.findall(text)):
                wrong.append(f"{name}: empty, or its {{0}} blanks differ: {key}")
    return wrong


only = "--check" in sys.argv
pairs = [(HERE / name, MODS / mod / name) for name, mods in USES.items() for mod in mods if (MODS / mod).is_dir()]
differ = [(a, b) for a, b in pairs if not b.exists() or a.read_bytes() != b.read_bytes()]
for a, b in differ:
    print(("differs: " if only else "copied: ") + str(b.relative_to(HERE.parent)))
    if not only:
        b.write_bytes(a.read_bytes())
missing = check()
print("\n".join(missing) or "Every text is there in Indonesian and in English.")
sys.exit(1 if missing or (only and differ) else 0)
