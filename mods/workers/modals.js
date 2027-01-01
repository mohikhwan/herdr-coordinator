// The two windows behind the figures of COORDINATOR's view: what was spent, by session ("spend"), and the
// workers that are open ("team"). Both have the look of the google-ai-quota dialog: a header with the
// time of the figures, cards, and a footer.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, settings, shared, setShared } from "herdr";
import { cache, roster, tally, figures, span, stamp, count, money, AGENTS } from "./data.js";
import { badge, number, phase, decision, icon, crest, pulse, chip, tool, meter, CHROME, WORDS } from "./parts.js";
import { visit } from "./side.js";
import { tr, mark, retell, called } from "./i18n.js";

const open = (role, width, height) => () => openOverlay({ mod: "workers", kind: "dialog", width, height, props: { role } });
export const openSpend = open("spend", 760, 680), openTeam = open("team", 640, 640);
const shut = () => closeOverlay(props().overlay);
const mono = () => settings()?.font_family || "Geist Mono";

export function setup(view, cx) {
  view.focus = cx.focus_handle();
  view.focus.focus();
  if (!cache.stats || Date.now() - cache.statsAt > 60_000) recount(view, cx);
}

// Another view may be counting already: then its figures are waited for, not asked for again.
function recount(view, cx) {
  cx.spawn(async (cx) => {
    if (!cache.asking) { cx.notify(); return figures(view, cx); }
    while (cache.asking) await cx.sleep(300);
    cx.notify();
  });
}

// --- the frame ---

const card = (t, ...kids) => v_flex().flex_none().w_full().p(12).gap(9).rounded(8).bg(t.surface).border_1().border_color(t.border).children(kids);
const line = (t) => div().w_full().h(1).flex_none().bg(t.border);
const tag = (t, text) => div().px(6).py(1.5).flex_none().rounded(4).bg(t.raised).font_family(mono()).text_size(10.5).text_color(t.muted).child(text);

function strip(t, cells) {
  const row = h_flex().flex_none().w_full().p(12).gap(12).rounded(8).bg(t.surface).border_1().border_color(t.border);
  cells.forEach(([label, value, sub, color], i) => {
    if (i) row.child(div().w(1).h_full().bg(t.border));
    row.child(v_flex().flex_1().min_w(0).gap(3).child(div().truncate().text_size(10.5).text_color(t.dim).child(label))
      .child(div().truncate().font_family(mono()).text_size(14.5).font_semibold().text_color(color ?? t.foreground).child(value))
      .child(div().truncate().text_size(11).text_color(t.muted).child(sub)));
  });
  return row;
}

function frame(view, t, { id, picture, title, mark: word, body, foot }) {
  const busy = Boolean(cache.asking), again = (_e, cx) => { if (!cache.asking) recount(view, cx); };
  return v_flex().id(`wm-${id}`).size_full().min_h(0).bg(t.popover).text_color(t.foreground).text_size(12.5).track_focus(view.focus)
    .on_key_down((e, cx) => { if (e.keystroke === "escape") { cx.stop_propagation(); shut(); } else if (e.keystroke === "r") { cx.stop_propagation(); again(e, cx); } })
    .child(h_flex().h(48).flex_none().px(18).gap(10).items_center().border_b(1).border_color(t.border)
      .child(image(`mods/workers/art/${picture}.svg`).size(22).flex_none()).child(div().text_size(14.5).font_semibold().child(title)).child(tag(t, word)).child(div().flex_1())
      .child(div().text_size(11).text_color(t.muted).child(busy ? tr("Memperbarui…") : cache.stats ? tr("Diperbarui {0}", stamp(cache.statsAt)) : ""))
      .child(tool(t, "wm-refresh", "mods/workers/refresh.svg", tr("Perbarui (R)"), again, busy)).child(tool(t, "wm-close", CHROME("x"), tr("Tutup (Esc)"), shut)))
    .child(v_flex().id(`wm-body-${id}`).flex_1().min_h(0).w_full().overflow_y_scrollbar().p(16).gap(12)
      .when(Boolean(cache.error), (el) => el.child(div().text_size(12).text_color(t.blocked).child(retell(cache.error)))).children(body))
    .child(h_flex().h(32).flex_none().px(16).gap(10).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(foot)));
}
const empty = (t, text, spin) => v_flex().w_full().py(40).gap(10).items_center().when(Boolean(spin), (el) => el.child(svg(CHROME("spinner")).size(20).text_color(t.accent).spin(900))).child(div().text_size(13).text_color(t.muted).child(text));

// --- what was spent ---

const PERIODS = [["day", mark("Hari ini")], ["week", mark("Minggu ini")], ["month", mark("Bulan ini")]];
const PROVIDERS = [["agy", "Antigravity", "#4c8df6"], ["claude", "Claude", "#d97757"], ["codex", "Codex", "#8b7cf6"]];
const COLUMNS = [["tokens", mark("Token"), 92], ["cost", mark("Estimasi biaya"), 104], ["commits", mark("Commit"), 74]];
const KEY = "workers.spend"; // the person's choice: { period, sort, up }

const two = (n) => String(n).padStart(2, "0"), dayOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
// The first day of a period. A week begins on Monday, as spend.py counts it too.
function begins(period, now = new Date()) {
  return dayOf(period === "day" ? now : period === "week" ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)) : new Date(now.getFullYear(), now.getMonth(), 1));
}

// Every session with something in the period, as workers.py counted it by day.
function sessions(period) {
  const from = begins(period), all = [...(cache.state?.coordinators ?? []).map((c) => ({ ...c, name: called(c.name), boss: true })), ...(cache.state?.workers ?? [])];
  return all.map((w) => {
    const s = cache.stats?.[w.id], sum = { calls: 0, input: 0, output: 0, read: 0, write: 0, cost: 0, priced: true, commits: 0 };
    for (const [day, d] of Object.entries(s?.usage?.days ?? {})) if (day >= from) { for (const k of ["calls", "input", "output", "read", "write", "cost"]) sum[k] += d[k]; if (!d.priced) sum.priced = false; }
    for (const [day, n] of Object.entries(s?.commits ?? {})) if (day >= from) sum.commits += n;
    return { w, ...sum, tokens: sum.input + sum.output + sum.read + sum.write };
  }).filter((x) => x.calls || x.commits);
}
const sumOf = (list, key) => list.reduce((n, x) => n + x[key], 0);
const price = (x) => (x.priced ? `≈${money(x.cost)}` : x.cost ? `>${money(x.cost)}` : "?");
const priceAll = (list) => price({ cost: sumOf(list, "cost"), priced: list.every((x) => x.priced) });
const parts = (x) => [tr("Input baru: {0}", count(x.input)), tr("Output: {0}", count(x.output)), tr("Cache dibaca: {0}", count(x.read)), tr("Cache ditulis: {0}", count(x.write)), tr("Panggilan: {0}", x.calls)].join("\n");

function provider(t, [id, name, color], list, whole) {
  const mine = list.filter((x) => x.w.agent === id), cost = sumOf(mine, "cost"), share = whole ? (cost / whole) * 100 : 0;
  const fact = (label, value) => h_flex().w_full().gap(6).text_size(11).child(div().flex_1().text_color(t.dim).child(label)).child(div().font_family(mono()).text_color(t.muted).child(value));
  return v_flex().flex_1().min_w(0).p(12).gap(7).rounded(8).bg(t.surface).border_1().border_color(t.border)
    .child(h_flex().gap(7).items_center().child(icon(t, { agent: id }, 15)).child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().child(name)).child(div().font_family(mono()).text_size(11).text_color(t.dim).child(`${Math.round(share)}%`)))
    .child(div().truncate().font_family(mono()).text_size(17).font_semibold().child(mine.length ? priceAll(mine) : "–")).child(meter(t, share, color))
    .child(fact(tr("Token"), count(sumOf(mine, "tokens")))).child(fact(tr("Commit"), String(sumOf(mine, "commits")))).child(fact(tr("Sesi"), String(mine.length)));
}

export function spend(view, t) {
  const pick = { period: "day", sort: "cost", up: false, ...shared(KEY) }, set = (more) => (_e, cx) => { setShared(KEY, { ...pick, ...more }); cx.notify(); };
  const list = sessions(pick.period).sort((a, b) => (pick.up ? 1 : -1) * (a[pick.sort] - b[pick.sort]) || b.cost - a.cost), whole = sumOf(list, "cost"), made = sumOf(list, "commits");
  const head = h_flex().w_full().gap(10).items_center().child(div().flex_1().min_w(0).text_size(10.5).text_color(t.dim).child(tr("Sesi & project")))
    .children(COLUMNS.map(([id, label, wide]) => { const on = pick.sort === id; return h_flex().id(`wm-s-${id}`).w(wide).h(20).gap(3).flex_none().items_center().justify_end().rounded(4).cursor_pointer().text_size(10.5).text_color(on ? t.foreground : t.dim).hover((s) => s.text_color(t.foreground)).tooltip(tr("Urutkan menurut {0}", tr(label)))
      .on_click(set({ sort: id, up: on ? !pick.up : false })).when(on, (el) => el.child(div().flex_none().text_color(t.accent).child(pick.up ? "↑" : "↓"))).child(tr(label)); }));
  const cell = (wide, text, on) => div().w(wide).flex_none().flex().justify_end().font_family(mono()).text_size(12).text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_semibold()).child(text);
  const row = (x) => h_flex().id(`wm-r-${x.w.id}`).w_full().gap(10).items_center().tooltip(parts(x))
    .child(h_flex().flex_1().min_w(0).gap(9).items_center().child(icon(t, { agent: x.w.agent }, 16))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center().child(div().min_w(0).truncate().text_size(12.5).font_medium().child(x.w.name)).children(number(t, x.w)).when(Boolean(x.w.boss), (el) => el.child(badge(tr("Mandor"), t.accent))).when(Boolean(x.w.archived), (el) => el.child(badge(tr("Arsip"), t.dim))))
        .child(div().truncate().text_size(11).text_color(t.dim).child(x.w.boss ? AGENTS[x.w.agent] ?? x.w.agent : [x.w.project, x.w.title].filter((s) => s && s !== x.w.name).join(" · ")))))
    .child(cell(COLUMNS[0][2], count(x.tokens), pick.sort === "tokens")).child(cell(COLUMNS[1][2], price(x), pick.sort === "cost")).child(cell(COLUMNS[2][2], String(x.commits), pick.sort === "commits"));
  const body = !cache.stats ? [empty(t, tr("Menghitung token dan commit…"), true)] : [
    h_flex().flex_none().w_full().gap(6).children(PERIODS.map(([id, label]) => chip(t, `wm-p-${id}`, tr(label), set({ period: id }), { on: pick.period === id }))),
    strip(t, [[tr("Estimasi biaya"), list.length ? priceAll(list) : "≈$0.00", tr("harga API")], [tr("Token"), count(sumOf(list, "tokens")), tr("termasuk cache")], [tr("Commit"), String(made), made ? tr("≈{0} per commit", money(whole / made)) : tr("belum ada")], [tr("Sesi"), String(list.length), tr("{0} project", new Set(list.filter((x) => x.w.project).map((x) => x.w.project)).size)]]),
    h_flex().flex_none().w_full().gap(10).items_stretch().children(PROVIDERS.map((p) => provider(t, p, list, whole))),
    list.length ? card(t, head, line(t), ...list.slice(0, 60).map(row)) : card(t, empty(t, tr("Belum ada sesi yang dipakai pada periode ini."))),
  ];
  return frame(view, t, { id: "spend", picture: "cost", title: tr("Biaya & hasil kerja"), mark: tr("per sesi"), body, foot: tr("Estimasi harga API dari token di komputer ini, bukan tagihan langganan.") });
}

// --- the open workers ---

const ORDER = ["blocked", "working", "done", "idle", "gone"];
export function team(view, t) {
  const all = roster(), { active, open } = tally(all), list = all.workers.filter((w) => w.there && !all.bosses.some((c) => c.terminal === w.terminal)), shutNow = all.workers.length - list.length;
  const waits = list.filter((w) => w.decision || w.state === "blocked").length, today = begins("day");
  const rank = (w) => (w.decision ? -1 : ORDER.indexOf(w.state));
  const row = (w) => {
    const s = cache.stats?.[w.id], u = s?.usage, spentNow = u?.days?.[today]?.cost ?? 0, color = { working: t.working, blocked: t.blocked, done: t.done ?? t.ansi2 }[w.state] ?? t.muted;
    const facts = [u?.window ? tr("konteks {0}%", Math.round((u.context / u.window) * 100)) : null, u ? tr("hari ini {0}", money(spentNow)) : null, w.project, s?.git?.branch].filter(Boolean).join(" · ");
    return v_flex().id(`wm-w-${w.id}`).flex_none().w_full().p(12).gap(6).rounded(8).bg(t.surface).border_1().border_color(w.decision || w.state === "blocked" ? t.blocked : t.border).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tr("Buka buruh")).on_click(() => { shut(); visit(w, true); })
      .child(h_flex().w_full().gap(7).items_center().child(icon(t, w, 16)).child(div().min_w(0).truncate().text_size(13).font_semibold().child(w.name)).children(number(t, w)).child(phase(t, w)).when(Boolean(w.decision), (el) => el.child(decision(t))).child(div().flex_1())
        .child(div().flex_none().text_size(11).text_color(color).child(`${tr(WORDS[w.state] ?? w.state)}${w.live?.since ? ` ${span(Date.now() - w.live.since)}` : ""}`)).child(pulse(t, w.state)))
      .when(Boolean(w.title) && w.title !== w.name, (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(w.title)))
      .when(Boolean(w.next), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(`→ ${w.next}`)))
      .child(line(t))
      .child(h_flex().w_full().gap(6).items_center().text_size(11).text_color(t.dim).child(div().flex_1().min_w(0).truncate().child(facts)).child(crest(t, w.of, 11)).child(div().flex_none().child(w.of.name)));
  };
  const body = !cache.state ? [empty(t, tr("Memuat…"), true)] : [
    strip(t, [[tr("Terbuka"), String(open), tr("tab buruh")], [tr("Bekerja"), String(active), tr("sedang berjalan"), active ? t.working : undefined], [tr("Menunggu Anda"), String(waits), tr("izin atau putusan"), waits ? t.blocked : undefined], [tr("Nganggur"), String(list.filter((w) => !w.decision && ["idle", "done"].includes(w.state)).length), tr("siap diberi tugas")]]),
    ...(list.length ? list.sort((a, b) => rank(a) - rank(b) || b.updated - a.updated).map(row) : [card(t, empty(t, tr("Tidak ada buruh yang terbuka.")))]),
  ];
  return frame(view, t, { id: "team", picture: "workers", title: tr("Buruh"), mark: tr("{0} terbuka", open), body, foot: shutNow ? tr("{0} buruh lain di papan: tab-nya sudah ditutup.", shutNow) : tr("Klik satu buruh untuk membukanya.") });
}
