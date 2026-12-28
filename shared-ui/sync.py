#!/usr/bin/env python3
"""Copies what the dashboards share into each mod that uses it; a mod can't import another's files.

  sync.py          copy
  sync.py --check  only say which copies differ (exits 1 when one does)
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
USES = {
    "modal.js": ("inbox", "workers", "jira", "github-issues", "github-prs"),
    "inbox-item.js": ("jira", "github-issues"),
}

differ = [(HERE / name, HERE.parent / "mods" / mod / name) for name, mods in USES.items() for mod in mods
          if (HERE.parent / "mods" / mod).is_dir()]
differ = [(a, b) for a, b in differ if not b.exists() or a.read_bytes() != b.read_bytes()]
for a, b in differ:
    print(("differs: " if "--check" in sys.argv else "copied: ") + str(b.relative_to(HERE.parent)))
    if "--check" not in sys.argv:
        b.write_bytes(a.read_bytes())
sys.exit(1 if differ and "--check" in sys.argv else 0)
