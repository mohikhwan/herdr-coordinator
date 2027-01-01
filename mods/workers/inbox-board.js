// The Kanban board of the Inbox: one column for each status, the person's to change. A card is dragged to
// another column, or moved with the button on it; both go through inbox.py, as the Inbox's own buttons do.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, appHome, watchFolder, setShared, run, notify, home, settings, agents } from "herdr";
import { say, span } from "./data.js";
import * as ui from "./modal.js";
import { STAGES, stageOf, kindOf, shade, statusOf } from "./inbox-words.js";
import { tr, called } from "./i18n.js";

const DIR = `${appHome()}/inbox`, SCRIPT = `${appHome()}/mods/inbox/inbox.py`;
// Cards drawn in a column at first, and with each "show more": a finished list only grows.
const MANY = { done: 15 }, PAGE = 40;
const GAP = 10, PAD = 12; // between the columns, and around them
const cache = { items: null, labels: [], error: "" };

const NONE = "-"; // the items without a label, or without a project; no label's id and no folder is called so
// An item's project is its folder's name, as its card says and as a worker's is on the other board.
const projectOf = (item) => (item.folder && item.folder !== home() ? item.folder.split("/").filter(Boolean).pop() ?? null : null);

// Keeps view.stages: { drag, moving: where a card goes until inbox.py answers, failed: why one didn't, open, more,
// label and project: what is picked above the columns, or null for all }.
export function setup(view, cx) {
  view.stages = { drag: null, moving: new Map(), failed: null, open: null, more: {}, label: null, project: null, turn: 0, applied: 0, dropped: 0 };
  cx.spawn(async (cx) => {
    await apply(view, { op: "read" }, cx).catch((e) => { cache.error = say(e); });
    for (;;) {
      cx.notify();
      try { await watchFolder(DIR); } catch { await cx.sleep(5000); }
      await apply(view, { op: "read" }, cx).then(() => { cache.error = ""; }, (e) => { cache.error = say(e); });
    }
  });
}

export const open = () => (cache.items ? cache.items.filter((i) => !i.done).length : null);

async function apply(view, op) {
  const s = view.stages, turn = ++s.turn;
  const r = await exec("python3", [SCRIPT, "--dir", DIR, "apply", JSON.stringify(op)], { timeout: 15000 });
  if (r.code !== 0) throw new Error((r.stderr.trim().split("\n").pop() || tr("inbox.py gagal")).replace(/^inbox: /, ""));
  const out = JSON.parse(r.stdout);
  // An older read that ends late doesn't put back what a newer one replaced.
  if (turn > s.applied) { s.applied = turn; cache.items = out.items; cache.labels = out.labels ?? []; }
}

const at = (view, item) => view.stages.moving.get(item.id) ?? stageOf(item)[0];

// Moves a card at once, and back when it isn't saved.
export function move(view, item, to, cx) {
  const s = view.stages;
  s.open = null;
  if (s.moving.has(item.id) || stageOf(item)[0] === to) return;
  s.moving.set(item.id, to);
  s.failed = null;
  cx.spawn(async (cx) => {
    try { await apply(view, { op: "stage", id: item.id, to }); }
    catch (e) { s.failed = { id: item.id, text: tr("Tidak tersimpan: {0}", say(e)) }; notify({ title: tr("Status {0} tidak berubah", item.id), body: say(e), level: "error" }); }
    s.moving.delete(item.id);
    cx.notify();
  });
}

// --- dragging ---
// Positions come from the row of columns, in window pixels; a press becomes a drag after a few of them.

function under(e) {
  const z = settings().zoom || 1, w = e.bounds.width / z, h = e.bounds.height / z, x = e.local_position.x / z - PAD, y = e.local_position.y / z;
  const wide = (w - 2 * PAD - (STAGES.length - 1) * GAP) / STAGES.length, n = Math.floor(x / (wide + GAP));
  return { x: x + PAD, y, over: y >= 0 && y <= h && n >= 0 && n < STAGES.length && x - n * (wide + GAP) <= wide ? STAGES[n][0] : null };
}

export function press(view, item, e) {
  if (view.stages.moving.has(item.id)) return;
  const z = settings().zoom || 1;
  view.stages.drag = { id: item.id, x0: e.position.x, y0: e.position.y, live: false, over: null, dx: (e.local_position?.x ?? 0) / z, dy: (e.local_position?.y ?? 0) / z, wide: (e.bounds?.width ?? 260 * z) / z };
}

export function drag(view, e, cx) {
  const s = view.stages, d = s.drag;
  if (!d) return;
  // Let go outside the window, or gone from the list meanwhile.
  if (e.pressed_button !== "left" || !cache.items?.some((i) => i.id === d.id)) { s.drag = null; if (d.live) cx.notify(); return; }
  if (!d.live && Math.hypot(e.position.x - d.x0, e.position.y - d.y0) < 6) return;
  Object.assign(d, under(e), { live: true });
  s.open = null;
  cx.notify();
}

export function drop(view, e, cx) {
  const s = view.stages, d = s.drag;
  if (!d) return;
  s.drag = null;
  if (!d.live) return;
  s.dropped = Date.now(); // the click that ends a drag opens nothing
  const item = cache.items?.find((i) => i.id === d.id), { over } = e.bounds ? under(e) : d;
  if (item && over) move(view, item, over, cx);
  cx.notify();
}

// --- drawing ---

function card(view, t, item, close, floating) {
  const s = view.stages, id = floating ? "float" : item.id, now = at(view, item), [, word, icon, color] = STAGES.find(([x]) => x === now), busy = s.moving.has(item.id), dragged = !floating && s.drag?.live && s.drag.id === item.id;
  const labels = cache.labels.filter((l) => item.labels?.includes(l.id)), worker = item.sent && agents().find((a) => a.address === item.sent.terminal), failed = s.failed?.id === item.id ? s.failed.text : "";
  const from = item.from !== "me" && item.from !== "saya" && tr("dari {0}", called(item.from)), folder = projectOf(item);
  return v_flex().id(`ib-${id}`).flex_none().w_full().px(10).py(9).gap(6).rounded(8).border_1().border_color(failed ? t.blocked : floating ? t.accent : t.border).bg(t.surface).cursor_pointer().hover((x) => x.bg(t.hover)).when(Boolean(dragged || busy), (el) => el.opacity(0.45))
    .when(!floating, (el) => el.tooltip(tr("Klik untuk membuka di Inbox · seret untuk mengubah status")).on_mouse_down("left", (e) => press(view, item, e))
      .on_click(() => { if (s.drag?.live || Date.now() - s.dropped < 300) return; setShared("inbox.ask", item.id); close(); run("mod.open", { name: "inbox" }); }))
    .child(h_flex().gap(8).items_start().child(div().flex_1().min_w(0).child(ui.name(t, item.title.length > 160 ? `${item.title.slice(0, 160)}…` : item.title, now === "done")))
      .child(h_flex().id(`ib-s-${id}`).size(22).mr(-4).mt(-2).flex_none().items_center().justify_center().rounded(6).hover((x) => x.bg(t.raised)).tooltip(tr("Status: {0} · klik untuk mengubah", tr(word))).accessibility_label(tr(word))
        .on_click((_e, cx) => { cx.stop_propagation(); s.open = s.open === item.id ? null : item.id; cx.notify(); }).child(svg(icon).size(15).flex_none().text_color(t[color]))))
    .when(!floating && s.open === item.id, (el) => el.child(ui.wrap(STAGES.map(([to, name, path]) => ui.chip(t, `ib-s-${id}-${to}`, tr(name), now === to, (cx) => { cx.stop_propagation(); move(view, item, to, cx); }, { icon: path })))))
    .when(labels.length > 0, (el) => el.child(ui.wrap([...labels.slice(0, 3).map((l) => ui.pill(t, l.name, shade(t, l))), ...(labels.length > 3 ? [ui.flag(t, `+${labels.length - 3}`)] : [])])))
    .when(Boolean(item.status) && now !== "done", (el) => el.child(h_flex().gap(6).items_center().children(ui.dot(t, worker?.status)).child(div().min_w(0).truncate().text_size(11.5).text_color(t.accent).child(statusOf(item)))))
    .when(Boolean(failed), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(failed)))
    .child(ui.under(t, [item.id, tr(kindOf(item)[1]), from, folder, tr("{0} lalu", span(Date.now() - (item.done ?? item.updated)))].filter(Boolean).join(" · ")));
}

// The labels and projects in use, a row of each, as the workers' board has its coordinators and projects.
// A pick that no item has any more counts as none, without forgetting it.
function choices(view) {
  const all = cache.items ?? [], s = view.stages;
  const labels = cache.labels.filter((l) => all.some((i) => i.labels?.includes(l.id))), known = new Set(labels.map((l) => l.id)), bare = (i) => !i.labels?.some((id) => known.has(id));
  const projects = [...new Set(all.map(projectOf).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const offer = (ids, rest) => (ids.length ? [...ids, ...(rest ? [NONE] : [])] : []), ofLabel = offer([...known], all.some(bare)), ofProject = offer(projects, all.some((i) => !projectOf(i)));
  const label = ofLabel.includes(s.label) ? s.label : null, project = ofProject.includes(s.project) ? s.project : null;
  return { labels, ofLabel, ofProject, label, project, fits: (i) => (!label || (label === NONE ? bare(i) : i.labels?.includes(label))) && (!project || (projectOf(i) ?? NONE) === project) };
}

export function filters(view, t) {
  const s = view.stages, c = choices(view), chip = (id, text, on, action, o) => ui.chip(t, id, text, on, action, { max: 220, ...o });
  if (c.ofLabel.length < 2 && c.ofProject.length < 2) return null;
  return ui.filters(t)
    .when(c.ofLabel.length > 1, (el) => el.child(ui.wrap([null, ...c.ofLabel].map((id) => { const l = c.labels.find((x) => x.id === id);
      return chip(`ib-l-${id}`, l?.name ?? (id ? tr("Tanpa label") : tr("Semua label")), c.label === id, () => { s.label = id; }, l ? { dot: shade(t, l) } : {}); }))))
    .when(c.ofProject.length > 1, (el) => el.child(ui.wrap([null, ...c.ofProject].map((id) => chip(`ib-p-${id}`, id === NONE ? tr("Tanpa project") : id ?? tr("Semua project"), c.project === id, () => { s.project = id; })))));
}

export function stages(view, t, close) {
  const s = view.stages, d = s.drag?.live ? s.drag : null, dragged = d && cache.items?.find((i) => i.id === d.id);
  if (!cache.items) return div().flex_1().min_h(0).p(PAD).child(cache.error ? ui.wrong(t, cache.error) : ui.loading(t, tr("Membuka inbox…")));
  const { fits } = choices(view);
  const column = ([id, label, icon, color]) => {
    const mine = cache.items.filter((i) => at(view, i) === id && fits(i)).sort((a, b) => (b.done ?? b.updated) - (a.done ?? a.updated)), most = s.more[id] ?? MANY[id] ?? PAGE;
    const target = dragged && d.over === id && at(view, dragged) !== id;
    return v_flex().flex_1().min_w(0).h_full().min_h(0).rounded(8).border_1().border_color(target ? t.accent : t.border).bg(target ? t.selected : t.background)
      .child(h_flex().flex_none().h(36).px(12).gap(8).items_center().child(svg(icon).size(14).flex_none().text_color(t[color])).child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(target ? t.foreground : t.muted).child(target ? tr("Lepas di sini: {0}", tr(label)) : tr(label))).child(div().text_size(11.5).text_color(t.dim).child(String(mine.length))))
      .child(v_flex().id(`ib-col-${id}`).flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(8).gap(8).children(mine.slice(0, most).map((i) => card(view, t, i, close)))
        .when(!mine.length, (el) => el.child(div().flex_none().px(4).child(ui.none(t, tr("Tidak ada item.")))))
        .when(mine.length > most, (el) => el.child(h_flex().flex_none().child(ui.chip(t, `ib-more-${id}`, tr("Tampilkan lagi ({0})", mine.length - most), false, () => { s.more[id] = most + PAGE; })))));
  };
  return h_flex().id("ib-columns").relative().flex_1().min_h(0).items_stretch().p(PAD).gap(GAP).children(STAGES.map(column))
    .on_window_mouse_move((e, cx) => drag(view, e, cx)).on_window_mouse_up("left", (e, cx) => drop(view, e, cx))
    .when(Boolean(dragged), (el) => el.cursor_grabbing().child(div().absolute().left(d.x - d.dx).top(d.y - d.dy).w(d.wide).shadow_lg().rounded(8).opacity(0.95).child(card(view, t, dragged, close, true))));
}
