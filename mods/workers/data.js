// What every view here reads: the tracker's file (workers.py writes it) joined with Herdr's live
// agents. `cache` outlives a copy, so a view opened again starts with the last known state.
import { agents, terminals, exec, home, appHome, readTextFile, watchFolder, run, shared, setShared, spaces, layout } from "herdr";
import { mark, tr, retell, short, called } from "./i18n.js";

export const DIR = `${appHome()}/workers`;
const SCRIPT = `${appHome()}/mods/workers/workers.py`;
export const cache = { state: null, error: "", stats: null, statsAt: 0, drafts: new Map(), form: null };
export const ICONS = ["crown", "star", "flag", "bolt", "compass", "anchor", "rocket", "leaf", "flame", "diamond", "shield", "target"];
// Each coordinator's color, by its number: of the theme, so it fits light and dark.
const TINTS = ["accent", "ansi5", "ansi3", "ansi6", "ansi2", "ansi1", "ansi4"];
export const tint = (id) => TINTS[(Number(String(id).slice(1)) - 1 + TINTS.length) % TINTS.length] ?? TINTS[0];
export const isBoss = (id) => /^c\d+$/.test(id ?? "");

// The coordinators; workers.py makes the list with its next change when the file is still of the time of one.
const coordinators = () => cache.state?.coordinators ?? [{ name: "COORDINATOR", icon: "crown", agent: "claude", ...cache.state?.coordinator, id: "c1" }];
// The one the person looks at, for whatever needs one: the message box, a new worker, the list.
export function selected() {
  const all = coordinators(), id = shared("workers.coordinator");
  return all.some((c) => c.id === id) ? id : all[0].id;
}

// Each phase: its id, its word on a badge, its theme color.
export const PHASES = [["idle", mark("Nganggur"), "dim"], ["research", "Research", "ansi4"], ["developing", "Developing", "ansi3"], ["testing", "Testing", "ansi5"], ["audit", "Audit", "ansi6"], ["complete", "Complete", "ansi2"]];
export const phaseOf = (id) => PHASES.find(([p]) => p === id) ?? PHASES[0];
export const AGENTS = { claude: "Claude Code", gemini: "Gemini CLI", codex: "Codex", agy: "Antigravity" };

export const oneLine = (s) => (s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
export const say = (e) => oneLine(String(e?.message ?? e)).replace(/^Error: /, "");
export const tilde = (path) => (path === home() || path?.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path ?? "");
export const span = short;
const two = (n) => String(n).padStart(2, "0");
export function stamp(ms) {
  const d = new Date(ms), day = d.toDateString() === new Date().toDateString() ? "" : `${two(d.getDate())}/${two(d.getMonth() + 1)} `;
  return `${day}${two(d.getHours())}:${two(d.getMinutes())}`;
}
export const count = (n) => (n >= 1e6 ? tr("{0} jt", (n / 1e6).toFixed(2)) : n >= 1000 ? tr("{0} rb", (n / 1000).toFixed(1)) : String(n ?? 0));
export const money = (n) => `$${n.toFixed(2)}`;
export const node = (n, id) => (n?.id === id ? n : (n?.children ?? []).reduce((hit, c) => hit ?? node(c, id), null));

// Runs one tracker command. Throws with its own words when it fails.
export async function tracker(...args) {
  const r = await exec("python3", [SCRIPT, ...args], { timeout: 330000 });
  if (r.code !== 0) throw new Error((r.stderr.trim().split("\n").pop() || tr("workers.py gagal")).replace(/^workers: /, ""));
  return r.stdout.trim();
}

// The agents there are on this computer, as the person's shell finds them.
export async function installed() {
  const r = await exec("zsh", ["-lc", `for a in ${Object.keys(AGENTS).join(" ")}; do command -v $a >/dev/null && echo $a; done; true`]);
  return r.stdout.split("\n").filter((a) => AGENTS[a]);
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
    return { name: f?.name ?? under ?? names.get(space) ?? "", color };
  };
}

// What the app itself wrote about a worker, in words. It is kept as a code; an older entry has a sentence.
export const groupName = (g) => called(g.name) || tr("lainnya");
export function said(w) {
  const d = w.decision;
  return { ...w, next: w.auto === "brief" ? tr("Membaca brief") : w.next, decision: d?.kind === "trust" ? { ...d, text: tr("{0} belum pernah diizinkan bekerja di folder ini. Buka buruh, lalu jawab pertanyaannya di sana.", AGENTS[w.agent] ?? w.agent) } : d };
}
export function happened(e) {
  if (e.ev === "opened") return e.branch ? tr("{0} di {1}, {2}, branch {3}", AGENTS[e.agent] ?? e.agent, e.terminal, e.folder, e.branch) : tr("{0} di {1}, {2}", AGENTS[e.agent] ?? e.agent, e.terminal, e.folder);
  if (e.ev === "resumed") return tr("sesi dilanjutkan di {0}", e.terminal);
  if (e.ev === "moved") return tr("pindah dari {0} ke {1}", called(e.was), called(e.to));
  if (e.ev === "archived") return tr("dilepas dari board");
  return e.kind === "worker" || e.kind === "archived" ? retell(e.text) : e.text;
}

// Every tracked worker, the coordinators, and the agents nobody tracks, each with its live agent.
export function roster() {
  const live = new Map(agents().map((a) => [a.address, a])), there = new Set(terminals().map((x) => x.address)), group = grouper(), marks = shared("agents.unread") ?? {};
  const status = (a) => (!a ? "gone" : a.status === "idle" && marks[a.address] ? "done" : a.status);
  const bosses = coordinators().map((c) => {
    const a = live.get(c.terminal) ?? null;
    return { ...c, key: c.id, boss: true, name: called(c.name), live: a, state: status(a), program: a?.program ?? null };
  });
  const all = (cache.state?.workers ?? []).filter((w) => !w.archived).map((w) => {
    const a = live.get(w.terminal) ?? null;
    const worker = said(w);
    // The tracker's note that a folder isn't trusted yet: once the agent asks for it itself, that prompt says it (with its buttons), and once it works it was answered.
    if (worker.decision?.kind === "trust" && a && status(a) !== "idle") worker.decision = null;
    return { ...worker, of: bosses.find((c) => c.id === w.owner) ?? bosses[0], key: w.id, live: a, there: Boolean(a) || there.has(w.terminal), state: status(a), program: a?.program ?? null, group: group(a?.space ?? w.space, w.repo) };
  });
  const known = new Set([...all, ...bosses].map((w) => w.terminal));
  const others = [...live.values()].filter((a) => !known.has(a.address)).map((a) => ({
    key: a.address, id: null, terminal: a.address, live: a, state: status(a), program: a.program, group: group(a.space, null), since: a.since, pinned: a.pinned,
    name: called(a.pane_name || a.space_name), title: oneLine(a.title).replace(/^[^\p{L}\p{N}]+/u, ""),
  }));
  return { bosses, workers: all, others };
}

// The workers' figure: at work now, out of those whose terminal is still there. Only what is on the board
// and not archived counts, and never a coordinator, also not when it works.
export function tally({ bosses, workers }) {
  const open = workers.filter((w) => w.there && !bosses.some((c) => c.terminal === w.terminal));
  return { active: open.filter((w) => w.state === "working").length, open: open.length };
}

// One coordinator's: its workers on the board, those at work, and what waits for the person (its own question too).
export function share(c, workers) {
  const mine = workers.filter((w) => w.of.id === c.id);
  return { mine, active: mine.filter((w) => w.state === "working").length, waits: mine.filter((w) => w.decision || w.state === "blocked").length + (c.state === "blocked" ? 1 : 0) };
}

// The worker or coordinator the side panel shows; until one is opened the coordinator selected.
export function opened() {
  const id = shared("workers.open");
  return !id || id === "coordinator" || (isBoss(id) && !coordinators().some((c) => c.id === id)) ? selected() : id;
}
export function choose(id) {
  const of = isBoss(id) ? id : cache.state?.workers.find((w) => w.id === id)?.owner;
  if (of && shared("workers.coordinator") !== of) setShared("workers.coordinator", of);
  if (opened() !== id) setShared("workers.open", id);
}
export function panel(show = true) {
  if (!node(layout(), "worker")) return;
  run("layout.select", { stack: "panel-body", child: "worker" });
  if (show) run("layout.show", { id: "panel" });
}
