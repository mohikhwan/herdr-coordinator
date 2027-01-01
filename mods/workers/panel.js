// The side panel's Worker tab. A coordinator: the greeting, the figures, every coordinator, what waits, its workers, GitHub and usage.
// Any other worker: Ringkas, Detail and Riwayat. A box at the bottom writes to whoever is shown.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, TextareaState, Textarea, TextView } from "gpui-base";
import { run, exec, layout, window, notify, focused, settings, checking } from "herdr";
import { cache, roster, tally, share, opened, choose, selected, isBoss, figures, tracker, say, span, stamp, count, money, tilde, node, phaseOf, happened, groupName, PHASES } from "./data.js";
import { badge, number, phase, decision, project, icon, crest, owner, pulse, chip, primary, tool, meter, CHROME, WORDS, agentName } from "./parts.js";
import { visit, edit, startCoordinator } from "./side.js";
import * as overview from "./overview.js";
import * as ask from "./ask.js";
import { openSpend, openTeam } from "./modals.js";
import { greeting, refresh as refreshSky } from "./greeting.js";
import * as busy from "./busy.js";
import { tr, mark, retell, lang, called } from "./i18n.js";

const TABS = [["short", mark("Ringkas")], ["detail", mark("Detail")], ["history", mark("Riwayat")]];
const TAGS = { added: ["ADDED", "dim"], worker: [mark("BURUH"), "accent"], set: ["SET", "ansi4"], progress: ["PROGRESS", "ansi3"], report: ["REPORT", "ansi2"], decision: ["DECISION", "blocked"], answer: [mark("JAWABAN"), "ansi6"], message: [mark("PESAN"), "ansi5"], archived: [mark("ARSIP"), "dim"] };
const FRESH = 90000;

export const onScreen = () => {
  const root = layout(), panel = node(root, "panel");
  return window()?.visible !== false && !(panel && (panel.hidden || node(panel, "panel-body")?.active !== "worker"));
};

export function setup(view, cx) {
  view.tab = "short";
  view.folds = { report: false, progress: true };
  view.replies = new Map(); // the own answer being written to each question
  fields(view);
  view.more = new Set(); // the cards shown in full; a new request has a key of its own, so it starts short
  view.sure = null; // the lasting permission that waits for a second click
  if (!checking()) cx.timer.every(2000, (cx) => watch(view, cx));
}

// The boxes to write in. A field keeps the hint it was made with, so another language makes them
// anew, with what was typed.
function fields(view) {
  const had = view.text?.value() ?? "";
  view.spoken = lang();
  const text = view.text = TextareaState.new({ placeholder: tr("Tulis pesan…  (⌘↩ kirim)"), rows: 2 });
  text.set_auto_grow(2, 8);
  text.set_value(had);
  text.on("change", (_e, cx) => { cache.drafts.set(view.shown, text.value()); view.problem = ""; cx.notify(); });
  text.on("submit", (e, cx) => { if (e?.secondary) send(view, cx); });
  for (const [key, old] of view.replies) if (old) view.replies.set(key, field(view, key, old.value()));
}
function field(view, key, value = "") {
  const state = InputState.new({ placeholder: tr("Tulis jawaban sendiri…  (↩ kirim)") });
  state.set_value(value);
  state.on("change", (_e, cx) => cx.notify());
  state.on("submit", (_e, cx) => { const w = roster().workers.find((w) => key === `${w.id}:${w.decision?.at}`); if (w) respond(view, w, state.value(), cx); });
  return state;
}

// Agents that wait for a permission.
const stuck = ({ bosses, workers, others }) => [...workers, ...others, ...bosses].filter((w) => w.live && w.state === "blocked");

// Keeps the prompts current while they are on the screen.
function watch(view, cx) {
  if (view.watching || !isBoss(opened()) || !onScreen()) return;
  const all = stuck(roster()).map((w) => w.terminal);
  if (!all.length && !ask.asked.size) return;
  view.watching = true;
  cx.spawn(async (cx) => {
    try { if (await ask.refresh(all)) cx.notify(); } finally { view.watching = false; }
  });
}

// One tracker command from a button, with its failure shown above the box.
function act(view, cx, args, done, at = null) {
  if (view.busy) return;
  view.busy = true;
  view.problem = "";
  view.problemAt = at;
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
  act(view, cx, w?.decision?.kind === "question" ? ["answer", id, "--asked", String(w.decision.at), "--", text] : ["message", id, "--", text], () => { cache.drafts.delete(id); if (view.shown === id) view.text.set_value(""); });
}

const section = (t, title, ...kids) => v_flex().flex_none().w_full().gap(7).child(div().pb(4).border_b(1).border_color(t.border).text_size(11).font_semibold().text_color(t.muted).child(title.toUpperCase())).children(kids);
const card = (t, title, ...kids) => v_flex().flex_1().min_w(0).p(10).gap(4).rounded(8).border_1().border_color(t.border).bg(t.surface).child(div().text_size(10).font_semibold().text_color(t.dim).child(title.toUpperCase())).children(kids);
const big = (text) => div().truncate().text_size(18).font_semibold().child(text);
const width = () => node(layout(), "panel")?.size?.px ?? 368;
const small = (t, text, color = "dim") => div().truncate().text_size(11).text_color(t[color]).child(text);
// One of the four figures: its own color, a glow of it in the corner and its picture (both from art/make.py),
// and the number first. The colors are the pictures', laid thinly over the theme's own, so the texts keep the
// theme's contrast. The four look like one set: on one line, and as heavy as each other to the eye. The robot is small on
// its slab, so its picture is a third wider. `most` is the longest of the four numbers; in a narrow panel all pictures
// and numbers get smaller together, then the pictures go.
const HUES = { workers: "#5b8def", cost: "#e5a93c", issue: "#ea6a5a", review: "#43b581" };
const PLATE = { icon: { w: 48, h: 48, slab: 38.1, side: 4.95, foot: 1 }, crew: { w: 60, h: 56, slab: 52.4, side: 3.8, foot: 1.1 } }; // where the slab is in each kind of picture
function figure(t, art, title, number, more, open, tip, crew, most = [...number].length) {
  const hue = HUES[art], inside = (width() - 32) / 2 - 22, large = inside - most * 12.5 >= 36, room = inside - most * (large ? 12.5 : 10.5), plain = room >= 24 ? Math.min(37, Math.floor(room)) : 0;
  const p = PLATE[crew ? "crew" : "icon"], slab = crew ? Math.min(plain * 1.35, inside - [...number].length * (large ? 12.5 : 10.5)) : plain, k = slab / p.slab;
  return v_flex().id(`wp-c-${art}`).relative().flex_1().min_w(0).overflow_hidden().rounded(8).border_1().border_color(`${hue}55`).bg(t.surface)
    .when(Boolean(tip), (el) => el.tooltip(tip)).when(Boolean(open), (el) => el.cursor_pointer().hover((s) => s.border_color(hue).bg(t.hover)).on_click(open))
    .child(image(`mods/workers/art/glow-${art}.svg`).absolute().right(0).top(0).w(220).h(110))
    .when(slab > 0, (el) => el.child(div().absolute().right(9 - p.side * k).top(74 - (p.h - p.foot) * k).child(crew ? busy.robot(t, crew, p.w * k) : image(`mods/workers/art/${art}.svg`).w(p.w * k).h(p.h * k))))
    .child(v_flex().w_full().p(10).gap(4)
      .child(div().truncate().text_size(10).font_semibold().text_color(t.muted).child(title.toUpperCase()))
      .child(h_flex().h(42).items_center().child(div().truncate().text_size(large ? 23 : 19).font_bold().child(number))).children(more));
}
const facts = (t, list) => v_flex().w_full().gap(5).children(list.map(([name, value]) => h_flex().gap(10).items_start().text_size(12).child(div().w(104).flex_none().text_color(t.dim).child(name)).child(div().flex_1().min_w(0).child(value ?? "–"))));

const several = () => (cache.state?.coordinators ?? []).length > 1;
const waits = (t, id, w, tag, at, cut) => v_flex().id(id).flex_none().w_full().px(10).py(8).gap(6).rounded(8).border_1().border_color(t.blocked).bg(t.surface)
  .child(h_flex().gap(5).items_center().child(tag).children(number(t, w)).when(Boolean(w.of) && several(), (el) => el.child(owner(t, w.of, `${id}-of`, width() >= 350))).child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(at ? tr("{0} · {1} lalu", w.name, span(Date.now() - at)) : w.name))
    .when(Boolean(cut), (el) => el.child(cutMark(t))));
const wrong = (view, t, id) => (el) => el.when(view.problemAt === id && Boolean(view.problem), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(retell(view.problem))));

// --- short cards ---

// About two lines of the panel as wide as it is now; `each`: the width of a letter.
const room = (each) => Math.max(50, Math.min(220, 2 * Math.floor((width() - 60) / each)));
const flat = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const bare = (text) => String(text ?? "").replace(/\s+/g, "");
// A text on one or two lines, and whether something of it is left out.
function brief(text, most) {
  const all = [...flat(text)];
  return all.length > most ? { text: `${all.slice(0, most - 1).join("").trimEnd()}…`, cut: true } : { text: all.join(""), cut: /…$/.test(flat(text)) };
}
const plain = (msg) => flat(msg).replace(/^approve\s+/i, "");
// What a request is about, short. The agent's own line about it names the command first, but only
// counts when it is what the screen says; else the screen's text.
function gist(seen) {
  const a = seen.ask, own = plain(seen.msg), said = bare(own.replace(/^[\w -]+:\s/, "")).replace(/…$/, "");
  if (!said || !bare(a.body.join("")).includes(said)) return brief(`${flat(a.title)}: ${flat(a.body.join(" "))}`, room(7));
  // Nothing may follow it on the screen without being said: the line has to be the last of the request, whole.
  const short = brief(own, room(7)), all = a.body.some((_, i) => bare(a.body.slice(i).join("")) === said);
  return { text: short.text, cut: short.cut || !all };
}
const cutMark = (t) => div().flex_none().text_size(10.5).text_color(t.working).child(tr("terpotong"));
const unfold = (view, t, id, key, open) => chip(t, id, open ? tr("Ringkaskan") : tr("Detail"), (_e, cx) => { if (open) view.more.delete(key); else view.more.add(key); cx.notify(); }, { on: open });

// Where the person writes an answer of their own; one for each question.
function reply(view, w, cx) {
  const key = `${w.id}:${w.decision.at}`;
  // A field can't be made while drawing: it comes right after.
  if (!view.replies.has(key)) {
    view.replies.set(key, null);
    cx.timer.after(0, (cx) => {
      view.replies.set(key, field(view, key));
      cx.notify();
    });
  }
  return view.replies.get(key);
}
function respond(view, w, text, cx) {
  if (text.trim()) act(view, cx, ["answer", w.id, "--asked", String(w.decision.at), "--", text.trim()], () => view.replies.delete(`${w.id}:${w.decision.at}`), `q-${w.id}`);
}

// `cx` is given in COORDINATOR's view: the card is short there, with a box for an answer of one's own.
// A worker's own view shows all of it and has its box at the bottom.
const MOST = 4, WIDE = 44;
function question(view, t, w, cx) {
  const d = w.decision, key = `q-${w.id}-${d.at}`, text = brief(d.text, room(6.4)), long = text.cut || d.options.length > MOST || d.options.some((o) => brief(o, WIDE).cut);
  const open = !cx || view.more.has(key), own = Boolean(cx) && d.kind === "question", writing = own && (!d.options.length || view.more.has(`${key}-own`)), state = writing ? reply(view, w, cx) : null;
  const options = open ? d.options : d.options.slice(0, MOST), left = d.options.length - options.length;
  return wrong(view, t, `q-${w.id}`)(waits(t, `wp-q-${w.id}`, w, decision(t), d.at, !open && text.cut)
    .child(div().text_size(12.5).child(open ? d.text : text.text))
    .when(left > 0, (el) => el.child(div().text_size(10.5).text_color(t.working).child(tr("{0} opsi lagi di Detail", left))))
    .child(h_flex().flex_wrap().gap(5)
      .children(options.map((o, i) => chip(t, `wp-o-${w.id}-${d.at}-${i}`, open ? o : brief(o, WIDE).text, (_e, cx) => respond(view, w, o, cx), { tip: open ? tr("Kirim jawaban ini ke buruh") : o, wrap: true })))
      .when(own && d.options.length > 0, (el) => el.child(chip(t, `wp-own-${w.id}`, tr("Tulis jawaban"), (_e, cx) => { const k = `${key}-own`; if (view.more.has(k)) view.more.delete(k); else view.more.add(k); cx.notify(); }, { on: writing })))
      .when(Boolean(cx) && long, (el) => el.child(unfold(view, t, `wp-qm-${w.id}`, key, open)))
      .child(chip(t, `wp-go-${w.id}`, w.live ? tr("Buka buruh") : tr("Terminal sudah ditutup"), () => visit(w, true))))
    .when(Boolean(state), (el) => el.child(h_flex().gap(6).items_center().child(Input.new(state).h(28).flex_1().min_w(0).px(9).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground))
      .child(primary(t, `wp-re-${w.id}`, tr("Jawab"), Boolean(state.value().trim()) && !view.busy, (_e, cx) => respond(view, w, state.value(), cx))))));
}

// --- a permission ---

const SAID = {
  early: mark("Permintaan ini baru saja muncul. Baca dulu, lalu klik lagi."),
  changed: mark("Tidak ada yang dikirim: permintaannya sudah berubah atau tidak terbaca pasti. Buka buruh untuk menjawabnya di sana."),
  still: mark("Jawaban terkirim, tetapi permintaannya masih tampil. Buka buruh untuk memeriksanya."),
};

// Only ever called from a click on one of the buttons below.
function decide(view, w, seen, option, cx) {
  if (view.busy) return;
  view.busy = true;
  view.problem = "";
  view.problemAt = `p-${w.terminal}`;
  view.sure = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const got = await ask.answer(cx, w.terminal, seen, option);
      if (got === "sent") notify({ title: option.kind === "no" ? tr("Izin untuk {0} ditolak", w.name) : tr("Izin untuk {0} diberikan", w.name), body: seen.ask.title, level: option.kind === "no" ? "info" : "success" });
      else view.problem = SAID[got];
      if (got !== "early") await ask.refresh(stuck(roster()).map((x) => x.terminal));
    } catch (e) { view.problem = say(e); }
    view.busy = false;
    cx.notify();
  });
}

// Short: what is asked in two lines and the choices for this one time. "Detail" shows all of it, and
// only there the choices that also count for later requests.
function permit(view, t, w) {
  const seen = ask.asked.get(w.terminal), a = seen?.ask, whole = Boolean(a?.whole), key = `${w.terminal}-${seen?.since}`, idle = !view.busy;
  const mono = settings().font_family, lasting = whole ? a.options.filter((o) => o.kind === "standing") : [], open = whole && !a.trust && view.more.has(`p-${key}`);
  const why = !seen ? tr("Membaca permintaannya…") : seen.kind === "question" ? tr("Agen ini mengajukan pertanyaan. Jawab di terminalnya.") : a ? tr("Tidak terlihat utuh. Baca dan jawab di terminalnya.") : tr("Bentuknya tidak dikenal. Jawab di terminalnya.");
  const short = a?.trust ? { text: a.body.join("\n"), cut: false } : whole ? gist(seen) : brief(plain(seen?.msg), room(7)), visitIt = chip(t, `wp-pg-${w.terminal}`, tr("Buka buruh"), () => visit(w, true));
  return wrong(view, t, `p-${w.terminal}`)(waits(t, `wp-p-${key}`, w, badge(tr("Izin"), t.blocked, t.background), seen?.since, !open && short.cut)
    .when(Boolean(a?.trust), (el) => el.child(div().text_size(12.5).font_medium().child(tr("Percaya folder ini?"))))
    .when(!open && Boolean(short.text), (el) => el.child(div().w_full().text_size(11.5).font_family(mono).child(short.text)))
    .when(Boolean(a?.trust), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(tr("Agen boleh membaca, mengubah, dan menjalankan file di folder ini. Kalau ditolak, agennya keluar."))))
    .when(open, (el) => el.child(div().text_size(12.5).font_medium().child(a.title))
      .child(v_flex().id(`wp-pb-${key}`).w_full().max_h(240).overflow_y_scrollbar().p(9).rounded(6).border_1().border_color(t.border).bg(t.background).font_family(mono).text_size(11.5).children(a.body.map((l) => div().w_full().flex_none().min_h(15).child(l || " "))))
      .child(div().text_size(12).text_color(t.muted).child(a.question)))
    .when(whole, (el) => el.child(h_flex().flex_wrap().gap(5)
      .children(a.options.filter((o) => o.kind === "once").map((o) => primary(t, `wp-p-${key}-${o.n}`, a.trust ? tr("Percayai folder") : tr("Izinkan sekali"), idle, (_e, cx) => decide(view, w, seen, o, cx), o.text).h(24).px(10).text_size(11.5)))
      .children(a.options.filter((o) => o.kind === "no").map((o) => chip(t, `wp-p-${key}-${o.n}`, tr("Tolak"), (_e, cx) => decide(view, w, seen, o, cx), { tip: o.text })))
      .when(!a?.trust, (el) => el.child(unfold(view, t, `wp-pm-${w.terminal}`, `p-${key}`, open))).child(visitIt)))
    .when(open && lasting.length > 0, (el) => el.child(v_flex().w_full().pt(7).gap(5).border_t(1).border_color(t.border)
      .child(div().text_size(11).text_color(t.working).child(tr("Berlaku juga untuk permintaan berikutnya:")))
      .children(lasting.map((o) => { const sure = view.sure === `${key}-${o.n}`; return h_flex().id(`wp-p-${key}-${o.n}`).w_full().px(9).py(5).rounded(6).border_1().border_color(sure ? t.blocked : t.working).cursor_pointer().hover((s) => s.bg(t.hover)).text_size(11.5).text_color(sure ? t.blocked : t.muted)
        .on_click((_e, cx) => { if (sure) return decide(view, w, seen, o, cx); view.sure = `${key}-${o.n}`; cx.notify(); })
        .child(div().w_full().child(sure ? tr("Klik lagi untuk mengizinkan seterusnya: {0}", o.text) : o.text)); }))))
    .when(!whole, (el) => el.child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted).child(why)).child(visitIt))));
}

// --- a coordinator ---

// Every coordinator, right under the figures. A click shows that one here; the arrow goes to its terminal.
function crew(view, t, all, now) {
  const row = (c) => {
    const { mine, active, waits } = share(c, all.workers), on = c.id === now.id, state = view.starting === c.id ? tr("Membuka…") : tr(WORDS[c.state] ?? c.state);
    return h_flex().id(`wp-b-${c.id}`).flex_none().w_full().px(9).py(7).gap(9).items_center().rounded(8).border_1().border_color(on && several() ? t.accent : t.border).bg(on && several() ? t.selected : t.surface).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => choose(c.id))
      .child(crest(t, c, 18))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().gap(6).items_center().child(div().min_w(0).truncate().text_size(12.5).font_semibold().child(c.name)).child(pulse(t, c.state)))
        .child(h_flex().gap(5).items_center().child(icon(t, { ...c, program: null }, 11)).child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(`${agentName(c)} · ${state}`))))
      .child(v_flex().flex_none().items_end().gap(2).child(div().text_size(11.5).text_color(t.muted).child(tr("{0}/{1} buruh", active, mine.length)))
        .when(waits > 0, (el) => el.child(badge(tr("{0} menunggu Anda", waits), t.blocked))))
      .child(h_flex().flex_none().child(tool(t, `wp-be-${c.id}`, CHROME("square-pen"), tr("Atur {0}", c.name), (_e, cx) => { cx.stop_propagation(); edit(c); }))
        .child(tool(t, `wp-bt-${c.id}`, CHROME("terminal"), c.live ? tr("Buka terminal {0}", c.name) : tr("Mulai {0}", c.name), (_e, cx) => { cx.stop_propagation(); if (c.live) visit(c); else cx.spawn((cx) => startCoordinator(view, cx, c)); }, view.starting === c.id)));
  };
  return v_flex().flex_none().w_full().gap(6)
    .child(h_flex().h(22).items_center().child(div().flex_1().text_size(11).font_semibold().text_color(t.muted).child(tr("MANDOR"))).child(tool(t, "wp-b-new", CHROME("plus"), tr("Tambah mandor"), () => edit(null))))
    .children(all.bosses.map(row));
}

function coordinator(view, t, all, cx, now) {
  const { workers } = all, { mine } = share(now, workers), asks = workers.filter((w) => w.decision), blocked = stuck(all), g = overview.cache.github;
  const today = Object.values(cache.stats ?? {}).reduce((sum, s) => sum + (s.usage?.today ?? 0), 0);
  const { active, open } = tally(all), pair = (a, b) => h_flex().flex_none().w_full().gap(8).items_stretch().child(a).child(b), note = (text) => small(t, text, "muted");
  const numbers = [`${active} / ${open}`, cache.stats ? `≈${money(today)}` : "…", g ? String(g.assigned.issueCount) : "…", g ? String(g.asked.issueCount) : "…"], most = Math.max(...numbers.map((n) => [...n].length));
  return [
    greeting(view, t),
    pair(figure(t, "workers", tr("Buruh"), numbers[0], [note(tr("aktif / terbuka")), meter(t, open ? (active / open) * 100 : 0, HUES.workers)], openTeam, tr("Buruh yang sedang bekerja, dari semua buruh yang tab-nya terbuka. MANDOR tidak dihitung."), busy.scene(active, cx), most),
      figure(t, "cost", tr("Biaya hari ini"), numbers[1], [note(tr("Estimasi harga API"))], openSpend, tr("Klik untuk rincian per sesi"), null, most)),
    pair(figure(t, "issue", tr("Issue"), numbers[2], [note(g ? tr("{0} buatan Anda", g.created.issueCount) : "")], () => run("mod.open", { name: "github-issues" }), null, null, most),
      figure(t, "review", tr("PR perlu review"), numbers[3], [note(g ? tr("{0} buatan Anda", g.mine.issueCount) : "")], () => run("mod.open", { name: "github-prs" }), null, null, most)),
    crew(view, t, all, now),
    ...blocked.map((w) => permit(view, t, w)),
    ...asks.map((w) => question(view, t, w, cx)),
    section(t, several() ? tr("Buruh {0}", now.name) : tr("Buruh yang ditugaskan"), ...(mine.length ? [...mine].sort((a, b) => Boolean(b.decision) - Boolean(a.decision) || b.updated - a.updated).map((w) => v_flex().id(`wp-w-${w.id}`).w_full().px(8).py(6).gap(4).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => visit(w, true))
      .child(h_flex().gap(7).items_center().child(icon(t, w, 14)).child(div().min_w(0).max_w(130).truncate().text_size(12.5).font_medium().child(w.name)).children(number(t, w)).child(phase(t, w)).when(Boolean(w.decision), (el) => el.child(decision(t))).child(div().flex_1()).when(width() >= 350, (el) => el.child(project(t, w))).child(pulse(t, w.state)))
      .child(h_flex().gap(6).items_center().child(small(t, w.title, "muted").flex_1().min_w(0)).when(!w.there, (el) => el.child(badge(tr("Tab tertutup"), t.dim)))).when(Boolean(w.next), (el) => el.child(small(t, `→ ${w.next}`)))) : [div().text_size(12).text_color(t.dim).child(tr("Belum ada. Tulis tugasnya di bawah, sebutkan project dan agent-nya."))])),
    ...overview.sections(view, t),
  ];
}

// --- one worker ---

const lines = (w, kinds, most) => w.events.filter((e) => !kinds || kinds.includes(e.kind)).slice(0, most);
const timeline = (t, list) => list.map((e) => { const [tag, color] = TAGS[e.kind] ?? [e.kind, "dim"]; return h_flex().gap(8).items_start().text_size(12).child(div().w(66).flex_none().text_size(11).text_color(t.dim).child(stamp(e.at))).child(h_flex().w(66).flex_none().child(badge(tr(tag), t[color]))).child(div().flex_1().min_w(0).text_color(t.muted).child(happened(e))); });
const report = (t, w, id) => w.report ? div().w_full().text_size(12.5).child(TextView.markdown(`${id}-${w.id}-${w.report.at}`, w.report.text).raw_html(false).selectable(true)) : div().text_size(12).text_color(t.dim).child(tr("Belum ada laporan."));

function short(view, t, w, s) {
  const at = PHASES.findIndex(([id]) => id === w.status), u = s?.usage, g = s?.git, folds = view.folds;
  const fold = (id, title, note, ...kids) => v_flex().flex_none().w_full().gap(8).child(h_flex().id(`wp-f-${id}`).h(26).gap(7).items_center().cursor_pointer().on_click((_e, cx) => { folds[id] = !folds[id]; cx.notify(); }).child(svg(CHROME(folds[id] ? "chevron-down" : "chevron-right")).size(11).flex_none().text_color(t.dim)).child(div().flex_1().text_size(12.5).font_medium().child(title)).child(div().text_size(11).text_color(t.dim).child(note))).when(folds[id], (el) => el.children(kids));
  const progress = lines(w, ["progress"], 5);
  return [
    v_flex().flex_none().w_full().p(12).gap(9).rounded(9).border_1().border_color(t.border).bg(t.surface)
      .child(h_flex().gap(8).items_center().child(icon(t, w, 18)).child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(w.name)).child(pulse(t, w.state)).child(div().flex_none().text_size(11).text_color(t.dim).child(`${tr(WORDS[w.state] ?? w.state)}${w.live?.since ? ` ${span(Date.now() - w.live.since)}` : ""}`)))
      .child(div().text_size(13).child(w.title))
      .child(h_flex().gap(3).children(PHASES.slice(1).map(([id, label, color], i) => v_flex().id(`wp-ph-${id}`).flex_1().min_w(0).gap(4).cursor_pointer().tooltip(tr("Pindahkan ke {0}", label)).on_click((_e, cx) => { if (w.status !== id) act(view, cx, ["set", w.id, "--status", id]); })
        .child(div().h(5).rounded(2).bg(i + 1 <= at ? t[color] : t.raised)).child(div().truncate().text_size(9.5).text_color(i + 1 === at ? t.foreground : t.dim).child(label)))))
      .child(h_flex().gap(4).children(number(t, w)).child(phase(t, w)).child(project(t, w)).when(w.state === "blocked", (el) => el.child(badge(tr("Izin"), t.blocked)))),
    ...(w.decision ? [question(view, t, w)] : []),
    section(t, tr("Langkah berikutnya"), div().text_size(13).child(w.next || "–")),
    h_flex().flex_none().flex_wrap().gap(5)
      .child(w.live ? chip(t, "wp-term", "Terminal", () => visit(w), { path: CHROME("terminal") }) : w.agent === "claude" ? chip(t, "wp-resume", tr("Lanjutkan sesi"), (_e, cx) => act(view, cx, ["resume", w.id]), { path: CHROME("terminal") }) : badge(tr("Terputus"), t.dim))
      .child(chip(t, "wp-folder", "Folder", () => exec("open", [w.folder]).catch((e) => notify({ title: tr("Folder tidak terbuka"), body: say(e), level: "error" })), { path: CHROME("folder"), tip: tilde(w.folder) }))
      .child(chip(t, "wp-copy", tr("Salin path"), (_e, cx) => { cx.write_to_clipboard(w.folder); notify({ title: tr("Path disalin"), body: tilde(w.folder) }); }))
      .child(chip(t, "wp-archive", view.dropping === w.id ? tr("Yakin arsipkan?") : tr("Arsipkan"), (_e, cx) => { if (view.dropping === w.id) { view.dropping = null; act(view, cx, ["archive", w.id], () => choose(w.of.id)); } else { view.dropping = w.id; cx.notify(); } }, { color: view.dropping === w.id ? t.blocked : undefined, tip: tr("Lepas dari board; tab-nya tetap terbuka") }))
      .when(several(), (el) => el.child(chip(t, "wp-move", tr("Mandor: {0}", w.of.name), (_e, cx) => { view.moving = view.moving === w.id ? null : w.id; cx.notify(); }, { on: view.moving === w.id, path: `mods/workers/icons/${w.of.icon}.svg`, tip: tr("Pindahkan buruh ini ke mandor lain") }))),
    ...(several() && view.moving === w.id ? [h_flex().flex_none().flex_wrap().gap(5).items_center().child(small(t, tr("Pindahkan ke:"))).children(roster().bosses.filter((c) => c.id !== w.of.id).map((c) => chip(t, `wp-mv-${c.id}`, c.name, (_e, cx) => act(view, cx, ["assign", w.id, c.id], () => { view.moving = null; choose(w.id); }), { path: `mods/workers/icons/${c.icon}.svg` })))] : []),
    h_flex().flex_none().w_full().gap(8).items_stretch()
      .child(card(t, tr("Biaya"), big(u?.priced ? `≈${money(u.cost)}` : "–"), small(t, u ? tr("hari ini {0}", money(u.today)) : w.agent === "gemini" ? tr("tidak tersedia") : tr("belum ada data"))))
      .child(card(t, tr("Konteks"), big(u?.window ? `${((u.context / u.window) * 100).toFixed(1)}%` : "–"), meter(t, u?.window ? (u.context / u.window) * 100 : 0), small(t, u?.window ? `${count(u.context)} / ${count(u.window)}` : ""))),
    h_flex().flex_none().w_full().gap(8).items_stretch()
      .child(card(t, "Git", div().truncate().text_size(13).font_medium().child(g?.branch ?? tr("bukan repo")), small(t, g ? tr("{0} file berubah · {1}", g.changed, g.upstream ? `↑${g.ahead ?? 0} ↓${g.behind ?? 0}` : tr("belum ada upstream")) : "")))
      .child(card(t, tr("Aktivitas"), div().truncate().text_size(13).font_medium().child(tr("{0} lalu", span(Date.now() - w.updated))), small(t, tr("{0} catatan", w.events.length)))),
    fold("report", tr("Laporan terakhir"), w.report ? stamp(w.report.at) : tr("belum ada"), report(t, w, "wp-rs")),
    fold("progress", tr("Progres terbaru"), String(w.events.filter((e) => e.kind === "progress").length), ...(progress.length ? timeline(t, progress) : [div().text_size(12).text_color(t.dim).child(tr("Belum ada."))])),
  ];
}

function detail(t, w, s) {
  const u = s?.usage, g = s?.git;
  return [
    section(t, tr("01 Token & biaya"), u ? facts(t, [[tr("Biaya"), u.priced ? tr("≈{0} (harga API)", money(u.cost)) : tr("harga model tidak dikenal")], [tr("Hari ini"), `≈${money(u.today)}`], [tr("Panggilan"), `${u.calls} · ${u.model ?? ""}`], ["Output", count(u.output)], [tr("Cache dibaca"), count(u.read)], [tr("Cache ditulis"), count(u.write)], [tr("Input baru"), count(u.input)], [tr("Konteks"), u.window ? `${count(u.context)} / ${count(u.window)}` : null]])
      : div().text_size(12).text_color(t.dim).child(w.agent !== "gemini" ? tr("Belum ada data sesi.") : tr("{0} tidak menyediakan data token di sini.", agentName(w)))),
    section(t, "02 Git", g ? facts(t, [["Branch", `${g.branch}@${g.commit}`], ["Commit", g.over === null ? null : tr("{0} di atas {1}", g.over, g.base)], ["Push", g.upstream ? `${g.upstream} · ↑${g.ahead ?? 0} ↓${g.behind ?? 0}` : tr("belum ada upstream")], [tr("Berubah"), tr("{0} file", g.changed)], [tr("Commit terakhir"), g.last ? `${g.last} (${g.lastAt ? stamp(g.lastAt) : ""})` : null]]) : div().text_size(12).text_color(t.dim).child(tr("Folder ini bukan repo Git."))),
    section(t, "03 Info", facts(t, [["Project", w.project], [tr("Mandor"), w.of.name], [tr("Grup"), groupName(w.group)], ["Agent", agentName(w)], ["Effort", u?.effort], ["Terminal", `${w.terminal ?? "–"} · ${w.live ? `${called(w.live.space_name)} / ${called(w.live.tab_name)}` : tr("tidak berjalan")}`], ["Folder", tilde(w.folder)], ["Tracker", w.id], [tr("Dibuat"), stamp(w.created)], [tr("Update"), stamp(w.updated)]])),
    section(t, tr("04 Brief buruh"), div().w_full().text_size(12.5).child(TextView.markdown(`wp-b-${w.id}`, w.brief).raw_html(false).selectable(true))),
  ];
}

export function panel(view, t, cx) {
  const all = roster(), id = opened(), w = all.workers.find((w) => w.id === id) ?? null, now = all.bosses.find((c) => c.id === (w ? w.of.id : selected())) ?? all.bosses[0], shown = w ? w.id : now.id;
  // Follows the person into a worker's terminal, whichever way they got there.
  const at = focused()?.terminal, there = [...all.bosses, ...all.workers].find((w) => w.live && w.terminal === at)?.id;
  if (at !== view.at) { view.at = at; if (there && there !== shown) cx.timer.after(0, () => choose(there)); }
  if (view.spoken !== lang()) { view.spoken = lang(); cx.timer.after(0, (cx) => { fields(view); cx.notify(); }); }
  if (shown !== view.shown) { view.shown = shown; view.problem = ""; view.problemAt = view.sure = null; view.dropping = null; cx.timer.after(0, (cx) => { view.text.set_value(cache.drafts.get(shown) ?? ""); cx.notify(); }); }
  if (onScreen()) {
    if (cache.asking !== view && cache.state && (cache.asking || Date.now() - cache.statsAt > FRESH)) cx.timer.after(0, (cx) => cx.spawn((cx) => figures(view, cx)));
    if (!w) { overview.refresh(view, cx); refreshSky(cx); busy.askCalm(cx); }
    if (!w && stuck(all).some((x) => !ask.asked.has(x.terminal))) watch(view, cx);
  }
  const s = cache.stats?.[shown], live = w ? w.live : now.live, asked = w?.decision?.kind === "question";
  const body = !w ? coordinator(view, t, all, cx, now) : view.tab === "detail" ? detail(t, w, s) : view.tab === "history" ? [section(t, tr("01 Laporan terakhir"), report(t, w, "wp-rh")), section(t, `02 Timeline · ${w.events.length}`, ...timeline(t, lines(w, null, 200)))] : short(view, t, w, s);
  return v_flex().id("wp").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12.5)
    .child(h_flex().h(34).flex_none().pl(14).pr(8).gap(6).items_center().border_b(1).border_color(t.border)
      .when(Boolean(w), (el) => el.child(tool(t, "wp-back", CHROME("chevron-left"), tr("Ke {0}", now.name), () => choose(now.id))))
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(w ? w.name : now.name))
      .when(Boolean(w), (el) => el.children(TABS.map(([id, label]) => h_flex().id(`wp-t-${id}`).h(22).px(7).flex_none().items_center().rounded(6).cursor_pointer().text_size(11.5).text_color(view.tab === id ? t.foreground : t.muted).when(view.tab === id, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { view.tab = id; cx.notify(); }).child(tr(label)))))
      .when(!w && Boolean(now.live), (el) => el.child(tool(t, "wp-boss", CHROME("terminal"), tr("Buka terminal {0}", now.name), () => visit(now))))
      .child(tool(t, "wp-refresh", "mods/workers/refresh.svg", tr("Hitung ulang biaya, Git, dan GitHub"), (_e, cx) => { cx.spawn((cx) => figures(view, cx)); if (!w) overview.load(view, cx); cx.notify(); }, cache.asking === view || view.loading)))
    .child(v_flex().id(`wp-body-${shown}-${view.tab}`).flex_1().min_h(0).overflow_y_scrollbar().px(12).py(12).gap(13).children(body).when(Boolean(cache.error), (el) => el.child(div().text_size(12).text_color(t.blocked).child(retell(cache.error)))))
    .when(Boolean(live), (el) => el.child(v_flex().flex_none().px(12).py(10).gap(7).border_t(1).border_color(t.border)
      .child(Textarea.new(view.text).w_full().px(10).py(7).rounded(8).border_1().border_color(asked ? t.blocked : t.input).bg(t.surface).text_size(12.5).text_color(t.foreground))
      .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).text_size(11).text_color(view.problem && !view.problemAt ? t.blocked : t.dim).child((!view.problemAt && retell(view.problem)) || (asked ? tr("Terkirim sebagai putusan Anda") : tr("Ke {0}", w ? w.name : now.name))))
        .child(primary(t, "wp-send", view.busy ? tr("Mengirim…") : asked ? tr("Jawab") : tr("Kirim"), Boolean(view.text.value().trim()) && !view.busy, (_e, cx) => send(view, cx), "⌘↩")))));
}
