// The side panel's Worker tab. COORDINATOR: what waits, the workers handed out, GitHub and usage.
// Any other worker: Ringkas, Detail and Riwayat. A box at the bottom writes to whoever is shown.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea, TextView } from "gpui-base";
import { run, exec, layout, window, notify, focused } from "herdr";
import { cache, roster, opened, choose, figures, tracker, say, span, stamp, count, money, tilde, node, phaseOf, PHASES, COORDINATOR } from "./data.js";
import { badge, phase, decision, project, icon, pulse, chip, primary, tool, meter, CHROME, WORDS, agentName } from "./parts.js";
import { visit, startCoordinator } from "./side.js";
import * as overview from "./overview.js";

const TABS = [["short", "Ringkas"], ["detail", "Detail"], ["history", "Riwayat"]];
const TAGS = { added: ["ADDED", "dim"], worker: ["WORKER", "accent"], set: ["SET", "ansi4"], progress: ["PROGRESS", "ansi3"], report: ["REPORT", "ansi2"], decision: ["DECISION", "blocked"], answer: ["JAWABAN", "ansi6"], message: ["PESAN", "ansi5"], archived: ["ARSIP", "dim"] };
const FRESH = 90000;

export const onScreen = () => {
  const root = layout(), panel = node(root, "panel");
  return window()?.visible !== false && !(panel && (panel.hidden || node(panel, "panel-body")?.active !== "worker"));
};

export function setup(view, cx) {
  view.tab = "short";
  view.folds = { report: false, progress: true };
  view.text = TextareaState.new({ placeholder: "Tulis pesan…  (⌘↩ kirim)", rows: 2 });
  view.text.set_auto_grow(2, 8);
  view.text.on("change", (_e, cx) => { cache.drafts.set(view.shown, view.text.value()); view.problem = ""; cx.notify(); });
  view.text.on("submit", (e, cx) => { if (e?.secondary) send(view, cx); });
}

// One tracker command from a button, with its failure shown above the box.
function act(view, cx, args, done) {
  if (view.busy) return;
  view.busy = true;
  view.problem = "";
  cx.notify();
  cx.spawn(async (cx) => {
    try { await tracker(...args); done?.(); } catch (e) { view.problem = say(e); }
    view.busy = false;
    cx.notify();
  });
}

function send(view, cx) {
  const text = view.text.value().trim(), id = view.shown, w = roster().workers.find((w) => w.id === id);
  if (!text) return;
  act(view, cx, [w?.decision?.kind === "question" ? "answer" : "message", id, "--", text], () => { cache.drafts.delete(id); if (view.shown === id) view.text.set_value(""); });
}

const section = (t, title, ...kids) => v_flex().flex_none().w_full().gap(7).child(div().pb(4).border_b(1).border_color(t.border).text_size(11).font_semibold().text_color(t.muted).child(title.toUpperCase())).children(kids);
const card = (t, title, ...kids) => v_flex().flex_1().min_w(0).p(10).gap(4).rounded(8).border_1().border_color(t.border).bg(t.surface).child(div().text_size(10).font_semibold().text_color(t.dim).child(title.toUpperCase())).children(kids);
const big = (text) => div().truncate().text_size(18).font_semibold().child(text);
const small = (t, text, color = "dim") => div().truncate().text_size(11).text_color(t[color]).child(text);
const facts = (t, list) => v_flex().w_full().gap(5).children(list.map(([name, value]) => h_flex().gap(10).items_start().text_size(12).child(div().w(104).flex_none().text_color(t.dim).child(name)).child(div().flex_1().min_w(0).child(value ?? "–"))));

function question(view, t, w) {
  const d = w.decision;
  return v_flex().id(`wp-q-${w.id}`).flex_none().w_full().p(11).gap(8).rounded(8).border_1().border_color(t.blocked).bg(t.surface)
    .child(h_flex().gap(6).items_center().child(decision(t)).child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${w.name} · ${span(Date.now() - d.at)} lalu`)))
    .child(div().text_size(13).child(d.text))
    .child(h_flex().flex_wrap().gap(5)
      .children(d.options.map((o, i) => chip(t, `wp-o-${w.id}-${i}`, o, (_e, cx) => act(view, cx, ["answer", w.id, "--", o]), { tip: "Kirim jawaban ini ke worker" })))
      .child(chip(t, `wp-go-${w.id}`, w.live ? "Buka worker" : "Terminal sudah ditutup", () => visit(w, true))));
}

// --- COORDINATOR ---

function coordinator(view, t, { boss, workers }, cx) {
  const asks = workers.filter((w) => w.decision), blocked = workers.filter((w) => w.state === "blocked"), g = overview.cache.github, inbox = view.items ?? [];
  const n = asks.length + blocked.length + inbox.length, today = Object.values(cache.stats ?? {}).reduce((sum, s) => sum + (s.usage?.today ?? 0), 0), active = workers.filter((w) => w.status !== "complete").length;
  const repos = g ? Object.entries(g.assigned.nodes.reduce((m, i) => ({ ...m, [i.repository.name]: (m[i.repository.name] ?? 0) + 1 }), {})).map(([r, c]) => `${r} ${c}`).join(" · ") : "";
  return [
    v_flex().flex_none().w_full().p(12).gap(7).rounded(9).border_1().border_color(t.border).bg(t.surface)
      .child(div().text_size(15).font_semibold().child(n ? `${n} hal perlu Anda jawab` : "Tidak ada yang menunggu Anda"))
      .child(div().text_size(11.5).text_color(t.muted).child(`${asks.length} putusan · ${blocked.length} izin · ${inbox.length} di inbox`))
      .when(Boolean(repos), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`Issue untuk Anda: ${repos}`)))
      .child(h_flex().flex_wrap().gap(5).child(chip(t, "wp-inbox", `Inbox ${inbox.length}`, () => run("mod.open", { name: "inbox" }), { path: "mods/inbox/inbox.svg" })).child(chip(t, "wp-board", "Kanban", () => run("mod.open", { name: "workers" }), { path: "mods/workers/kanban.svg" }))
        .child(boss.live ? chip(t, "wp-boss", "Terminal", () => visit(boss), { path: CHROME("terminal") }) : primary(t, "wp-start", view.starting ? "Membuka…" : "Mulai COORDINATOR", !view.starting, (_e, cx) => cx.spawn((cx) => startCoordinator(view, cx))))),
    ...asks.map((w) => question(view, t, w)),
    h_flex().flex_none().w_full().gap(8).items_stretch()
      .child(card(t, "Worker", big(`${active} aktif`), h_flex().h(5).w_full().gap(2).children(PHASES.flatMap(([id, , color]) => { const c = workers.filter((w) => w.status === id).length; return c ? [div().h_full().flex_grow(c).flex_basis(0).rounded(2).bg(t[color])] : []; })), small(t, `${workers.length} di board`)))
      .child(card(t, "Biaya hari ini", big(cache.stats ? `≈${money(today)}` : "…"), small(t, "perkiraan harga API, Claude saja"))),
    h_flex().flex_none().w_full().gap(8).items_stretch()
      .child(card(t, "PR perlu review", big(g ? String(g.asked.issueCount) : "…"), small(t, g ? `${g.mine.issueCount} buatan Anda` : "")).id("wp-c-pr").cursor_pointer().on_click(() => run("mod.open", { name: "github-prs" })))
      .child(card(t, "Issue", big(g ? String(g.assigned.issueCount) : "…"), small(t, g ? `${g.created.issueCount} buatan Anda` : "")).id("wp-c-is").cursor_pointer().on_click(() => run("mod.open", { name: "github-issues" }))),
    section(t, "Worker yang ditugaskan", ...(workers.length ? [...workers].sort((a, b) => Boolean(b.decision) - Boolean(a.decision) || b.updated - a.updated).map((w) => v_flex().id(`wp-w-${w.id}`).w_full().px(8).py(6).gap(4).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => visit(w, true))
      .child(h_flex().gap(7).items_center().child(icon(t, w, 14)).child(div().flex_none().max_w(130).truncate().text_size(12.5).font_medium().child(w.name)).child(phase(t, w)).when(Boolean(w.decision), (el) => el.child(decision(t))).child(div().flex_1()).child(project(t, w)).child(pulse(t, w.state)))
      .child(small(t, w.title, "muted")).when(Boolean(w.next), (el) => el.child(small(t, `→ ${w.next}`)))) : [div().text_size(12).text_color(t.dim).child("Belum ada. Tulis tugasnya di bawah, sebutkan project dan agent-nya.")])),
    ...overview.sections(view, t),
  ];
}

// --- one worker ---

const lines = (w, kinds, most) => w.events.filter((e) => !kinds || kinds.includes(e.kind)).slice(0, most);
const timeline = (t, list) => list.map((e) => { const [tag, color] = TAGS[e.kind] ?? [e.kind, "dim"]; return h_flex().gap(8).items_start().text_size(12).child(div().w(66).flex_none().text_size(11).text_color(t.dim).child(stamp(e.at))).child(h_flex().w(66).flex_none().child(badge(tag, t[color]))).child(div().flex_1().min_w(0).text_color(t.muted).child(e.text)); });
const report = (t, w, id) => w.report ? div().w_full().text_size(12.5).child(TextView.markdown(`${id}-${w.id}-${w.report.at}`, w.report.text).raw_html(false).selectable(true)) : div().text_size(12).text_color(t.dim).child("Belum ada laporan.");

function short(view, t, w, s) {
  const at = PHASES.findIndex(([id]) => id === w.status), u = s?.usage, g = s?.git, folds = view.folds;
  const fold = (id, title, note, ...kids) => v_flex().flex_none().w_full().gap(8).child(h_flex().id(`wp-f-${id}`).h(26).gap(7).items_center().cursor_pointer().on_click((_e, cx) => { folds[id] = !folds[id]; cx.notify(); }).child(svg(CHROME(folds[id] ? "chevron-down" : "chevron-right")).size(11).flex_none().text_color(t.dim)).child(div().flex_1().text_size(12.5).font_medium().child(title)).child(div().text_size(11).text_color(t.dim).child(note))).when(folds[id], (el) => el.children(kids));
  const progress = lines(w, ["progress"], 5);
  return [
    v_flex().flex_none().w_full().p(12).gap(9).rounded(9).border_1().border_color(t.border).bg(t.surface)
      .child(h_flex().gap(8).items_center().child(icon(t, w, 18)).child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(w.name)).child(pulse(t, w.state)).child(div().flex_none().text_size(11).text_color(t.dim).child(`${WORDS[w.state] ?? w.state}${w.live?.since ? ` ${span(Date.now() - w.live.since)}` : ""}`)))
      .child(div().text_size(13).child(w.title))
      .child(h_flex().gap(3).children(PHASES.slice(1).map(([id, label, color], i) => v_flex().id(`wp-ph-${id}`).flex_1().min_w(0).gap(4).cursor_pointer().tooltip(`Pindahkan ke ${label}`).on_click((_e, cx) => { if (w.status !== id) act(view, cx, ["set", w.id, "--status", id]); })
        .child(div().h(5).rounded(2).bg(i + 1 <= at ? t[color] : t.raised)).child(div().truncate().text_size(9.5).text_color(i + 1 === at ? t.foreground : t.dim).child(label)))))
      .child(h_flex().gap(4).child(phase(t, w)).child(project(t, w)).when(w.state === "blocked", (el) => el.child(badge("Izin", t.blocked)))),
    ...(w.decision ? [question(view, t, w)] : []),
    section(t, "Langkah berikutnya", div().text_size(13).child(w.next || "–")),
    h_flex().flex_none().flex_wrap().gap(5)
      .child(w.live ? chip(t, "wp-term", "Terminal", () => visit(w), { path: CHROME("terminal") }) : w.agent === "claude" ? chip(t, "wp-resume", "Lanjutkan sesi", (_e, cx) => act(view, cx, ["resume", w.id]), { path: CHROME("terminal") }) : badge("Terputus", t.dim))
      .child(chip(t, "wp-folder", "Folder", () => exec("open", [w.folder]).catch((e) => notify({ title: "Folder tidak terbuka", body: say(e), level: "error" })), { path: CHROME("folder"), tip: tilde(w.folder) }))
      .child(chip(t, "wp-copy", "Salin path", (_e, cx) => { cx.write_to_clipboard(w.folder); notify({ title: "Path disalin", body: tilde(w.folder) }); }))
      .child(chip(t, "wp-archive", view.dropping === w.id ? "Yakin arsipkan?" : "Arsipkan", (_e, cx) => { if (view.dropping === w.id) { view.dropping = null; act(view, cx, ["archive", w.id], () => choose(COORDINATOR)); } else { view.dropping = w.id; cx.notify(); } }, { color: view.dropping === w.id ? t.blocked : undefined, tip: "Lepas dari board; tab-nya tetap terbuka" })),
    h_flex().flex_none().w_full().gap(8).items_stretch()
      .child(card(t, "Biaya", big(u?.priced ? `≈${money(u.cost)}` : "–"), small(t, u ? `hari ini ${money(u.today)}` : w.agent === "claude" ? "belum ada data" : "hanya untuk Claude")))
      .child(card(t, "Konteks", big(u ? `${((u.context / u.window) * 100).toFixed(1)}%` : "–"), meter(t, u ? (u.context / u.window) * 100 : 0), small(t, u ? `${count(u.context)} / ${count(u.window)}` : ""))),
    h_flex().flex_none().w_full().gap(8).items_stretch()
      .child(card(t, "Git", div().truncate().text_size(13).font_medium().child(g?.branch ?? "bukan repo"), small(t, g ? `${g.changed} file berubah · ${g.upstream ? `↑${g.ahead ?? 0} ↓${g.behind ?? 0}` : "belum ada upstream"}` : "")))
      .child(card(t, "Aktivitas", div().truncate().text_size(13).font_medium().child(`${span(Date.now() - w.updated)} lalu`), small(t, `${w.events.length} catatan`))),
    fold("report", "Laporan terakhir", w.report ? stamp(w.report.at) : "belum ada", report(t, w, "wp-rs")),
    fold("progress", "Progres terbaru", String(w.events.filter((e) => e.kind === "progress").length), ...(progress.length ? timeline(t, progress) : [div().text_size(12).text_color(t.dim).child("Belum ada.")])),
  ];
}

function detail(t, w, s) {
  const u = s?.usage, g = s?.git;
  return [
    section(t, "01 Token & biaya", u ? facts(t, [["Biaya", u.priced ? `≈${money(u.cost)} (harga API)` : "harga model tidak dikenal"], ["Hari ini", `≈${money(u.today)}`], ["Panggilan", `${u.calls} · ${u.model ?? ""}`], ["Output", count(u.output)], ["Cache dibaca", count(u.read)], ["Cache ditulis", count(u.write)], ["Input baru", count(u.input)], ["Konteks", `${count(u.context)} / ${count(u.window)}`]])
      : div().text_size(12).text_color(t.dim).child(w.agent === "claude" ? "Belum ada data sesi." : `${agentName(w)} tidak menyediakan data token di sini.`)),
    section(t, "02 Git", g ? facts(t, [["Branch", `${g.branch}@${g.commit}`], ["Commit", g.over === null ? null : `${g.over} di atas ${g.base}`], ["Push", g.upstream ? `${g.upstream} · ↑${g.ahead ?? 0} ↓${g.behind ?? 0}` : "belum ada upstream"], ["Berubah", `${g.changed} file`], ["Commit terakhir", g.last ? `${g.last} (${g.lastAt ? stamp(g.lastAt) : ""})` : null]]) : div().text_size(12).text_color(t.dim).child("Folder ini bukan repo Git.")),
    section(t, "03 Info", facts(t, [["Project", w.project], ["Grup", w.group.name], ["Agent", agentName(w)], ["Effort", u?.effort], ["Terminal", `${w.terminal ?? "–"} · ${w.live ? `${w.live.space_name} / ${w.live.tab_name}` : "tidak berjalan"}`], ["Folder", tilde(w.folder)], ["Tracker", w.id], ["Dibuat", stamp(w.created)], ["Update", stamp(w.updated)]])),
    section(t, "04 Brief worker", div().w_full().text_size(12.5).child(TextView.markdown(`wp-b-${w.id}`, w.brief).raw_html(false).selectable(true))),
  ];
}

export function panel(view, t, cx) {
  const all = roster(), id = opened(), w = all.workers.find((w) => w.id === id) ?? null, shown = w ? w.id : COORDINATOR;
  // Follows the person into a worker's terminal, whichever way they got there.
  const at = focused()?.terminal, there = [all.boss, ...all.workers].find((w) => w.live && w.terminal === at)?.id;
  if (at !== view.at) { view.at = at; if (there && there !== shown) cx.timer.after(0, () => choose(there)); }
  if (shown !== view.shown) { view.shown = shown; view.problem = ""; view.dropping = null; cx.timer.after(0, (cx) => { view.text.set_value(cache.drafts.get(shown) ?? ""); cx.notify(); }); }
  if (onScreen()) {
    if (cache.asking !== view && cache.state && (cache.asking || Date.now() - cache.statsAt > FRESH)) cx.timer.after(0, (cx) => cx.spawn((cx) => figures(view, cx)));
    if (!w) overview.refresh(view, cx);
  }
  const s = cache.stats?.[shown], live = w ? w.live : all.boss.live, asked = w?.decision?.kind === "question";
  const body = !w ? coordinator(view, t, all, cx) : view.tab === "detail" ? detail(t, w, s) : view.tab === "history" ? [section(t, "01 Laporan terakhir", report(t, w, "wp-rh")), section(t, `02 Timeline · ${w.events.length}`, ...timeline(t, lines(w, null, 200)))] : short(view, t, w, s);
  return v_flex().id("wp").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12.5)
    .child(h_flex().h(34).flex_none().pl(14).pr(8).gap(6).items_center().border_b(1).border_color(t.border)
      .when(Boolean(w), (el) => el.child(tool(t, "wp-back", CHROME("chevron-left"), "Ke COORDINATOR", () => choose(COORDINATOR))))
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(w ? w.name : "COORDINATOR"))
      .when(Boolean(w), (el) => el.children(TABS.map(([id, label]) => h_flex().id(`wp-t-${id}`).h(22).px(7).flex_none().items_center().rounded(6).cursor_pointer().text_size(11.5).text_color(view.tab === id ? t.foreground : t.muted).when(view.tab === id, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { view.tab = id; cx.notify(); }).child(label))))
      .child(tool(t, "wp-refresh", "mods/workers/refresh.svg", "Hitung ulang biaya, Git, dan GitHub", (_e, cx) => { cx.spawn((cx) => figures(view, cx)); if (!w) overview.load(view, cx); cx.notify(); }, cache.asking === view || view.loading)))
    .child(v_flex().id(`wp-body-${shown}-${view.tab}`).flex_1().min_h(0).overflow_y_scrollbar().px(12).py(12).gap(13).children(body).when(Boolean(cache.error), (el) => el.child(div().text_size(12).text_color(t.blocked).child(cache.error))))
    .when(Boolean(live), (el) => el.child(v_flex().flex_none().px(12).py(10).gap(7).border_t(1).border_color(t.border)
      .child(Textarea.new(view.text).w_full().px(10).py(7).rounded(8).border_1().border_color(asked ? t.blocked : t.input).bg(t.surface).text_size(12.5).text_color(t.foreground))
      .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).text_size(11).text_color(view.problem ? t.blocked : t.dim).child(view.problem || (asked ? "Terkirim sebagai putusan Anda" : `Ke ${w ? w.name : "COORDINATOR"}`)))
        .child(primary(t, "wp-send", view.busy ? "Mengirim…" : asked ? "Jawab" : "Kirim", Boolean(view.text.value().trim()) && !view.busy, (_e, cx) => send(view, cx), "⌘↩")))));
}
