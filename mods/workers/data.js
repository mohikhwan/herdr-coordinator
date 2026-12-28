// What every view here reads: the tracker's file (workers.py writes it) joined with Herdr's live
// agents. `cache` outlives a copy, so a view opened again starts with the last known state.
import { agents, exec, home, appHome, readTextFile, watchFolder, run, shared, setShared, spaces, layout } from "herdr";

export const DIR = `${appHome()}/workers`;
const SCRIPT = `${appHome()}/mods/workers/workers.py`;
export const cache = { state: null, error: "", stats: null, statsAt: 0, drafts: new Map(), form: null };
export const COORDINATOR = "coordinator";

// Each phase: its id, its word on a badge, its theme color.
export const PHASES = [["idle", "Idle", "dim"], ["research", "Research", "ansi4"], ["developing", "Developing", "ansi3"], ["testing", "Testing", "ansi5"], ["audit", "Audit", "ansi6"], ["complete", "Complete", "ansi2"]];
export const phaseOf = (id) => PHASES.find(([p]) => p === id) ?? PHASES[0];
export const AGENTS = { claude: "Claude Code", gemini: "Gemini CLI", codex: "Codex", agy: "Antigravity" };

export const oneLine = (s) => (s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
export const say = (e) => oneLine(String(e?.message ?? e)).replace(/^Error: /, "");
export const tilde = (path) => (path === home() || path?.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path ?? "");
export function span(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  return m < 1 ? "<1m" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}j` : `${Math.floor(m / 1440)}h`;
}
const two = (n) => String(n).padStart(2, "0");
export function stamp(ms) {
  const d = new Date(ms), day = d.toDateString() === new Date().toDateString() ? "" : `${two(d.getDate())}/${two(d.getMonth() + 1)} `;
  return `${day}${two(d.getHours())}:${two(d.getMinutes())}`;
}
export const count = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)} jt` : n >= 1000 ? `${(n / 1000).toFixed(1)} rb` : String(n ?? 0));
export const money = (n) => `$${n.toFixed(2)}`;
export const node = (n, id) => (n?.id === id ? n : (n?.children ?? []).reduce((hit, c) => hit ?? node(c, id), null));

// Runs one tracker command. Throws with its own words when it fails.
export async function tracker(...args) {
  const r = await exec("python3", [SCRIPT, ...args], { timeout: 330000 });
  if (r.code !== 0) throw new Error((r.stderr.trim().split("\n").pop() || "workers.py gagal").replace(/^workers: /, ""));
  return r.stdout.trim();
}

// Reads the tracker's file, then again whenever it changes. Runs as long as the view does.
export async function follow(view, cx, changed) {
  await exec("mkdir", ["-p", DIR]).catch(() => null);
  for (;;) {
    try {
      cache.state = JSON.parse((await readTextFile(`${DIR}/workers.json`)) ?? '{"workers":[]}');
      cache.error = "";
    } catch (e) { cache.state ??= { workers: [] }; cache.error = say(e); }
    changed?.();
    cx.notify();
    try { await watchFolder(DIR); } catch { await cx.sleep(10000); }
  }
}

// Cost, tokens and Git of every worker. Reads whole transcripts, so only now and then.
// `asking` names the view that asks: one closed meanwhile never clears it.
export async function figures(view, cx) {
  if (cache.asking === view) return;
  cache.asking = view;
  cache.statsAt = Date.now();
  try { cache.stats = JSON.parse(await tracker("stats")); } catch (e) { cache.error = say(e); }
  if (cache.asking === view) cache.asking = null;
  cx.notify();
}

// The space a project's work is grouped by: the person's folder in the spaces list, else the
// folder under ~/Projects. With the color its space was given there.
function grouper() {
  const root = shared("space.folders")?.root ?? [], colors = shared("space.colors") ?? {}, names = new Map(spaces().map((s) => [s.id, s.name]));
  return (space, path) => {
    const f = root.find((e) => e?.spaces?.includes(space)), under = path?.startsWith(`${home()}/Projects/`) ? path.slice(home().length + 10).split("/")[0] : null;
    const color = colors[space] ?? f?.spaces.map((s) => colors[s]).find(Boolean) ?? null;
    return { name: f?.name ?? under ?? names.get(space) ?? "lainnya", color };
  };
}

// Every tracked worker, the coordinator, and the agents nobody tracks, each with its live agent.
export function roster() {
  const live = new Map(agents().map((a) => [a.address, a])), group = grouper(), marks = shared("agents.unread") ?? {};
  const status = (a) => (!a ? "gone" : a.status === "idle" && marks[a.address] ? "done" : a.status);
  const all = (cache.state?.workers ?? []).filter((w) => !w.archived).map((w) => {
    const a = live.get(w.terminal) ?? null;
    return { ...w, key: w.id, live: a, state: status(a), program: a?.program ?? null, group: group(a?.space ?? w.space, w.repo) };
  });
  const c = cache.state?.coordinator, ca = live.get(c?.terminal) ?? null;
  const boss = { key: COORDINATOR, name: "COORDINATOR", agent: "claude", ...c, id: COORDINATOR, live: ca, state: status(ca), program: ca?.program ?? null };
  const known = new Set([...all.map((w) => w.terminal), c?.terminal]);
  const others = [...live.values()].filter((a) => !known.has(a.address)).map((a) => ({
    key: a.address, id: null, terminal: a.address, live: a, state: status(a), program: a.program, group: group(a.space, null), since: a.since, pinned: a.pinned,
    name: a.pane_name || a.space_name, title: oneLine(a.title).replace(/^[^\p{L}\p{N}]+/u, ""),
  }));
  return { boss, workers: all, others };
}

// The worker whose detail the side panel shows; the coordinator until one is opened.
export const opened = () => shared("workers.open") ?? COORDINATOR;
export function choose(id) { if (opened() !== id) setShared("workers.open", id); }
export function panel(show = true) {
  if (!node(layout(), "worker")) return;
  run("layout.select", { stack: "panel-body", child: "worker" });
  if (show) run("layout.show", { id: "panel" });
}
