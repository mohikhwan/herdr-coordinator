// The filters over the list of Inbox, Sentry, Jira, Issues and PR: the same order, sizes and behavior in each.
// Edit shared-ui/filter.js, then run shared-ui/sync.py: each mod has its own copy.
//
// From top to bottom: the views, the search field, the lists to pick from, then chips for how things stand and
// the one that clears it all. Only what is in them is the mod's own. A list floats over the rest, so nothing
// moves while it is open; it stays open while several are picked, and closes with Esc or a press elsewhere.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Popup } from "gpui-base";
import * as ui from "./modal.js";
import { tr } from "./i18n.js";

const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const click = (action) => (_e, cx) => { action(cx); cx.notify(); };
const LINES = 60; // drawn at most: each is built again on every draw

// Call it once, from init, after `view.handle` is there. Every open list has a field to search it; `hints` has another
// placeholder for a list by its id: one is given to a field only once.
export function setup(view, hints = {}) {
  view.filter = { open: null, finds: {}, draft: null, first: new Set(), shut: null, picks: {}, get find() { return this.finds[this.open] ?? this.finds[""]; } };
  for (const [id, hint] of [["", tr("Cari di daftar ini…")], ...Object.entries(hints)]) fieldOf(view, view.filter.finds[id] = InputState.new({ placeholder: hint }));
}

function fieldOf(view, find) {
  find.on("change", (_e, cx) => cx.notify());
  find.on("focus", (_e, cx) => { view.field = "find"; cx.notify(); });
  find.on("blur", (_e, cx) => { if (view.field === "find") view.field = null; cx.notify(); });
  // Enter looks further where the mod can, else it takes the first line that fits.
  find.on("submit", (_e, cx) => {
    const f = view.filter, p = f.picks[f.open];
    if (p?.ask) p.ask(find.value().trim(), cx);
    else if (p && find.value().trim()) { const o = lines(f, p)[0]; if (o) take(view, p, o.id, cx); }
    cx.notify();
  });
}

export const opened = (view) => Boolean(view.filter?.open);

// Closes the list that is open. What was picked in one that waits (`late`) counts from now.
export function close(view, cx) {
  const f = view.filter, p = f.picks[f.open], draft = f.draft;
  if (!f.open) return;
  Object.assign(f, { open: null, draft: null });
  view.handle.focus();
  if (p && draft && (draft.length !== p.chosen.length || draft.some((id) => !p.chosen.includes(id)))) p.set(draft, cx);
}

export function open(view, p, cx) {
  const f = view.filter;
  close(view, cx);
  Object.assign(f, { open: p.id, first: new Set(p.chosen), draft: p.late ? [...p.chosen] : null, shut: null });
  f.picks[p.id] = p;
  f.find.set_value("");
  if (searched(p)) f.find.focus();
  p.opened?.(cx);
}

const searched = (p) => !p.one || Boolean(p.ask);
const chosen = (f, p) => (f.open === p.id && f.draft) || p.chosen;

function take(view, p, id, cx) {
  const f = view.filter, now = chosen(f, p);
  if (p.one) { close(view, cx); p.set([id], cx); return; }
  const next = id === null ? [] : now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
  if (p.late) f.draft = next; else p.set(next, cx);
}

// The lines of a list: those picked when it was opened come first, so a line never moves under the pointer.
function lines(f, p) {
  const words = f.find.value().trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = [...p.options, ...p.chosen.filter((id) => !p.options.some((o) => o.id === id)).map((id) => ({ id, label: p.name?.(id) ?? id }))];
  const hit = words.length && searched(p) ? all.filter((o) => { const text = `${o.label} ${o.text ?? o.note ?? ""}`.toLowerCase(); return words.every((w) => text.includes(w)); }) : all;
  return p.one ? hit : [...hit.filter((o) => f.first.has(o.id)), ...hit.filter((o) => !f.first.has(o.id))];
}

const label = (p, id) => p.options.find((o) => o.id === id)?.label ?? p.name?.(id) ?? id;
// "All projects", "web, api" or "3 projects".
const summary = (p, ids) => (!ids.length ? p.all : ids.length < 3 ? ids.map((id) => label(p, id)).join(", ") : p.many(ids.length));

// One list to pick from: { id, all, many(n), options: [{ id, label, note, text, count, dot, edit(cx), editTip }], chosen: [id], set(ids, cx) }, and
// `one`: a single choice, which always has one; `late`: `set` waits until the list closes, for what asks a server;
// `ask(words, cx)`: Enter searches further; `opened(cx)`; `name(id)`: of one picked that isn't among the options;
// `busy`, `error`, `note`, `empty`: shown in the list; `add`: { label, action } under it; `tip`, `icon`.
function pick(view, t, p) {
  const f = view.filter, on = f.open === p.id, ids = chosen(f, p);
  f.picks[p.id] = p;
  const names = ids.map((id) => label(p, id)).join(", ");
  const field = ui.select(t, `flt-${p.id}`, summary(p, ids), on || (!p.one && ids.length > 0), (cx) => {
    // The press that closed it was on this very button.
    if (f.shut?.id === p.id && Date.now() - f.shut.at < 600) { f.shut = null; return; }
    if (on) close(view, cx); else open(view, p, cx);
  }, { set: p.one, tip: [p.tip, !p.one && ids.length ? names : ""].filter(Boolean).join(": ") || undefined, before: p.icon ? [svg(p.icon).size(12).flex_none()] : [] }).w_full();
  return Popup.new(`flt-p-${p.id}`, field).anchor("top_left").flex_1().min_w(130).when(on, (el) => el.content(sheet(view, t, p, ids)));
}

const box = (t, on) => h_flex().size(15).flex_none().items_center().justify_center().rounded(4).border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
  .when(on, (el) => el.child(svg(CHROME("check")).size(10).text_color(t.accent_foreground)));

function sheet(view, t, p, ids) {
  const f = view.filter, found = lines(f, p), part = found.slice(0, LINES), typed = f.find.value().trim();
  const note = (text, color = t.dim) => div().flex_none().px(8).py(6).text_size(11.5).text_color(color).child(text);
  const line = (o, on) => ui.line(t, `flt-o-${p.id}-${o.id ?? ""}`, p.one && on, (cx) => take(view, p, o.id, cx)).when(!p.one, (el) => el.child(box(t, on)))
    .when(Boolean(o.dot), (el) => el.child(div().size(7).rounded(4).flex_none().bg(o.dot))).child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(o.label))
    .when(Boolean(o.note), (el) => el.child(div().flex_none().max_w(120).truncate().text_size(11).text_color(t.dim).child(o.note)))
    .when(o.count !== undefined, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(o.count))))
    .when(Boolean(o.edit), (el) => el.child(h_flex().id(`flt-e-${o.id}`).size(20).flex_none().items_center().justify_center().rounded(5).text_color(t.dim).hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip(o.editTip).accessibility_label(o.editTip)
      .on_click((_e, cx) => { cx.stop_propagation(); close(view, cx); o.edit(cx); cx.notify(); }).child(svg(CHROME("square-pen")).size(12))));
  return v_flex().id(`flt-s-${p.id}`).w(p.one && !p.ask ? 230 : 300).mt(4).p(5).gap(5).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_lg().text_color(t.foreground)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_down_out((_e, cx) => { f.shut = { id: f.open, at: Date.now() }; close(view, cx); cx.notify(); })
    .when(searched(p), (el) => el.child(div().flex_none().child(ui.search(t, f.find, view.field === "find"))))
    .child(v_flex().id(`flt-l-${p.id}`).flex_none().max_h(290).overflow_y_scrollbar()
      .when(!p.one && !typed, (el) => el.child(line({ id: null, label: p.all }, !ids.length)))
      .children(part.map((o) => line(o, ids.includes(o.id))))
      .when(Boolean(p.busy), (el) => el.child(div().flex_none().p(8).child(ui.loading(t, tr("Mengambil…")))))
      .when(Boolean(p.error) && !p.busy, (el) => el.child(note(p.error, t.blocked)))
      .when(!p.busy && !p.error && !found.length, (el) => el.child(note(typed ? tr("Tidak ada yang cocok.") : p.empty ?? tr("Tidak ada pilihan."))))
      .when(found.length > LINES, (el) => el.child(note(tr("{0} lagi tidak ditampilkan. Ketik namanya.", found.length - LINES)))))
    .when(Boolean(p.note) && !p.busy, (el) => el.child(note(p.note)))
    .when((!p.one && ids.length > 0) || Boolean(p.add), (el) => el.child(h_flex().flex_none().pt(5).px(3).gap(6).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(ids.length && !p.one ? tr("{0} dipilih", ids.length) : ""))
      .when(!p.one && ids.length > 0, (el) => el.child(ui.chip(t, `flt-c-${p.id}`, tr("Hapus pilihan"), false, (cx) => take(view, p, null, cx))))
      .when(Boolean(p.add), (el) => el.child(ui.chip(t, `flt-a-${p.id}`, p.add?.label, false, (cx) => { close(view, cx); p.add.action(cx); }, { icon: CHROME("plus"), color: t.accent })))));
}

// All of it. `views` and `chips`: [{ id, label, on, action, count, dot, icon, tip, max }]; `states`: chips of which one is
// always on (open or closed), before the others; `clear(cx)`: there while something narrows the list (`dirty`).
export function bar(view, t, { views, search, picks, states = [], chips = [], dirty, clear }) {
  const one = (c) => ui.chip(t, `flt-${c.id}`, c.label, c.on, c.action, c);
  return ui.filters(t)
    .child(ui.wrap(views.map(one)))
    .child(ui.search(t, search, view.field === "search"))
    .child(h_flex().w_full().flex_wrap().gap(5).children(picks.map((p) => pick(view, t, p))))
    .when(states.length + chips.length > 0 || Boolean(dirty), (el) => el.child(h_flex().w_full().flex_wrap().gap(5).items_center().children(states.map(one))
      .when(states.length > 0 && chips.length > 0, (el) => el.child(div().w(1).h(14).mx(2).flex_none().bg(t.border)))
      .children(chips.map(one))
      .when(Boolean(dirty), (el) => el.child(ui.chip(t, "flt-clear", tr("Hapus filter"), false, (cx) => { close(view, cx); clear(cx); }, { icon: CHROME("x"), color: t.accent, tip: tr("Hapus pencarian dan semua filter") })))));
}

// What passes every test, and how many each choice would leave: `rows` are tested by `tests` ({ name: row => bool })
// and counted by `facets` ({ name: row => the choice or choices it belongs to }). A facet's own test doesn't count
// for its numbers, so they say what a click on that choice shows. Kept for these rows until `key` changes.
const kept = new WeakMap();
export function keep(rows, key, make) {
  if (!kept.has(rows)) kept.set(rows, new Map());
  const all = kept.get(rows);
  if (!all.has(key)) { if (all.size > 40) all.clear(); all.set(key, make()); }
  return all.get(key);
}
export const sift = (rows, key, tests, facets = {}) => keep(rows, key, () => {
  const names = Object.keys(tests), out = { rows: [], counts: Object.fromEntries(Object.keys(facets).map((f) => [f, new Map()])) };
  for (const r of rows) {
    let failed = null, twice = false;
    for (const n of names) if (!tests[n](r)) { if (failed) { twice = true; break; } failed = n; }
    if (twice) continue;
    if (!failed) out.rows.push(r);
    for (const f in facets) if (!failed || failed === f) for (const v of [facets[f](r)].flat()) out.counts[f].set(v, (out.counts[f].get(v) ?? 0) + 1);
  }
  return out;
});

export const among = (ids, of) => (ids.length ? (r) => ids.includes(of(r)) : () => true);
export const worded = (words, of) => { const all = words.trim().toLowerCase().split(/\s+/).filter(Boolean); return (r) => !all.length || all.every((w) => of(r).includes(w)); };
// The choices there are in `rows`, the most common first, with the counts of the facet `id`.
export function choices(rows, id, of, counts, more = () => ({ label: String(id) })) {
  const all = keep(rows, `choices ${id}`, () => {
    const n = new Map();
    for (const r of rows) n.set(of(r), (n.get(of(r)) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).map(([v]) => v);
  });
  return all.map((v) => ({ id: v, count: counts?.get(v) ?? 0, ...more(v) }));
}
