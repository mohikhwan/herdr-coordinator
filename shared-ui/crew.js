// Which coordinator a running agent is, or belongs to, for the lists of agents to send something to.
// Edit shared-ui/crew.js, then run shared-ui/sync.py: each mod has its own copy.
//
// mods/workers publishes it (shared state `workers.crew`, by terminal) while there is more than one
// coordinator; with one, a list stays as it was. The person may send to anyone.
import { shared } from "herdr";
import { tr, called } from "./i18n.js";

export function crewed(list) {
  const crew = shared("workers.crew");
  if (!crew) return list;
  const out = list.map((w) => {
    const c = crew[w.id];
    if (!c) return w;
    return c.boss ? { ...w, boss: c.boss, name: c.name, hint: tr("mandor") } : { ...w, hint: [c.id, tr("milik {0}", called(c.owner)), w.hint].filter(Boolean).join(" · ") };
  });
  // Of the coordinators, the one selected in the Worker panel comes first; the rest stays in its place.
  const now = shared("workers.coordinator"), line = out.filter((w) => w.boss).sort((a, b) => (b.boss === now) - (a.boss === now));
  return out.map((w) => (w.boss ? line.shift() : w));
}
