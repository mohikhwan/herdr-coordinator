// The sidebar: COORDINATOR on top, then every worker and every other agent under its project group.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, shared, setShared, setAgentOrder, openOverlay, layout, focused, notify } from "herdr";
import { cache, roster, span, node, choose, panel, tracker, say, COORDINATOR } from "./data.js";
import { badge, phase, decision, icon, pulse, tool, CHROME, waiting, agentName } from "./parts.js";

const MOD = "workers";
const folds = () => { try { return JSON.parse(localStorage.getItem("folds") ?? "{}"); } catch { return {}; } };

// Tells the person when a worker starts waiting for a decision, once for each question.
export function announce(view) {
  const asked = (cache.state?.workers ?? []).filter((w) => w.decision && !w.archived);
  if (view.told) for (const w of asked) if (!view.told.has(`${w.id}:${w.decision.at}`))
    notify({ title: `${w.name} butuh keputusan Anda`, body: w.decision.text, level: "warning", action: { name: "agent.focus", args: { terminal: w.terminal } } });
  view.told = new Set(asked.map((w) => `${w.id}:${w.decision.at}`));
}

export async function startCoordinator(view, cx) {
  if (view.starting) return;
  view.starting = true;
  cx.notify();
  try {
    const terminal = await tracker("coordinator");
    run("pane.focus", { terminal }); // not an agent yet: it has just started
    choose(COORDINATOR);
    reveal();
  } catch (e) { notify({ title: "COORDINATOR tidak terbuka", body: say(e), level: "error" }); }
  view.starting = false;
  cx.notify();
}

// Opens the side panel's Worker tab. Another space puts its own panel back when it is shown
// (tabs-names), so the sidebar, which outlives whoever asked, opens it once more after that.
function reveal() {
  panel();
  setShared("workers.reveal", Date.now());
}

// Goes to a worker's terminal and shows it in the side panel; one that is gone only has the panel.
export function visit(w, show) {
  if (w.id) choose(w.id);
  const marks = shared("agents.unread");
  if (marks?.[w.terminal]) { const { [w.terminal]: _, ...rest } = marks; setShared("agents.unread", rest); }
  if (w.live) run("agent.focus", { terminal: w.terminal });
  if (w.id && (show || !w.live || w.id === COORDINATOR)) reveal();
}

export function side(view, t, cx) {
  const asked = shared("workers.reveal");
  if (asked && asked !== view.revealed && Date.now() - asked < 2000) cx.timer.after(500, () => panel());
  view.revealed = asked;
  const { boss, workers, others } = roster(), hide = shared("names.hidden") === true, here = focused()?.terminal;
  const rail = (node(layout(), "sidebar")?.size?.px ?? 999) < 160;
  // A finished worker whose terminal is closed is on the board, not here.
  const cards = [...workers.filter((w) => w.live || w.status !== "complete"), ...others];
  const groups = new Map();
  for (const w of cards) { if (!groups.has(w.group.name)) groups.set(w.group.name, { ...w.group, cards: [] }); groups.get(w.group.name).cards.push(w); }
  const rank = (w) => (w.pinned ? -1 : w.decision || w.state === "blocked" ? 0 : w.id ? 1 : 2);
  for (const g of groups.values()) g.cards.sort((a, b) => rank(a) - rank(b) || (b.live?.seq ?? 0) - (a.live?.seq ?? 0));
  const list = [...groups.values()], order = [boss, ...list.flatMap((g) => g.cards)].filter((w) => w.live).map((w) => w.terminal);
  if (String(order) !== view.order) { view.order = String(order); setAgentOrder(order); }
  const asks = workers.filter((w) => w.decision).length, folded = folds(), save = (f) => localStorage.setItem("folds", JSON.stringify(f));

  const menu = (w) => (_e, cx) => { cx.stop_propagation(); if (w.live) openOverlay({ mod: "mark-agents-unread", kind: "popup", width: 210, height: 120, props: { menu: { address: w.terminal } } }); };
  if (rail) return v_flex().id("wk-rail").size_full().min_h(0).overflow_y_scroll().items_center().py(6).gap(4)
    .children([boss, ...list.flatMap((g) => g.cards)].map((w) => h_flex().id(`wk-r-${w.key}`).relative().size(30).flex_none().items_center().justify_center().rounded(7).cursor_pointer()
      .when(here === w.terminal && Boolean(w.live), (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).tooltip(hide ? agentName(w) ?? "Worker" : w.name)
      .on_click((_e, cx) => (w === boss && !w.live ? cx.spawn((cx) => startCoordinator(view, cx)) : visit(w))).child(w === boss ? svg("mods/workers/coordinator.svg").size(15).text_color(t.accent) : icon(t, w))
      .when(Boolean(w.decision) || w.state === "blocked", (el) => el.child(div().absolute().top(3).right(3).size(7).rounded(4).bg(t.blocked)))));

  const card = (w) => {
    const on = Boolean(w.live) && here === w.terminal, main = w === boss, gone = w.id && !w.live;
    const name = hide && !main ? (w.id ?? agentName(w)) : w.name;
    const under = main ? (w.live ? `${agentName(w)} · membagi tugas` : view.starting ? "Membuka…" : "Klik untuk memulai") : hide ? agentName(w) : w.title || agentName(w);
    const since = w.live?.since ?? w.updated;
    return h_flex().id(`wk-c-${w.key}`).flex_none().w_full().items_stretch().rounded(7).overflow_hidden().cursor_pointer()
      .bg(on ? t.selected : main ? t.raised : t.surface).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => (main && !w.live ? cx.spawn((cx) => startCoordinator(view, cx)) : visit(w))).on_mouse_down("right", menu(w))
      .child(div().w(2).flex_none().bg(on ? t.accent : w.decision || w.state === "blocked" ? t.blocked : `${t.chrome.slice(0, 7)}00`))
      .child(v_flex().flex_1().min_w(0).px(8).py(6).gap(4)
        .child(h_flex().gap(7).items_center().child(main ? svg("mods/workers/coordinator.svg").size(15).flex_none().text_color(t.accent) : icon(t, w))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(gone ? t.muted : t.foreground).child(name))
          .when(Boolean(since) && (w.live || gone), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(span(Date.now() - since))))
          .child(pulse(t, w.state)))
        .child(h_flex().gap(6).items_center().child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(under)))
        .when(!main, (el) => el.child(h_flex().gap(4).items_center().overflow_hidden()
          .when(Boolean(w.id), (el) => el.child(phase(t, w)))
          .when(!w.id, (el) => el.child(badge({ working: "Bekerja", blocked: "Izin", done: "Selesai", idle: "Idle" }[w.state] ?? w.state, { working: t.working, blocked: t.blocked, done: t.ansi2 }[w.state] ?? t.dim)))
          .when(Boolean(w.decision), (el) => el.child(decision(t)))
          .when(Boolean(w.id) && w.state === "blocked", (el) => el.child(badge("Izin", t.blocked)))
          .when(Boolean(gone), (el) => el.child(badge("Terputus", t.dim)))
          .when(Boolean(w.id), (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(10).text_color(t.dim).child(hide ? w.id : `${w.project} · ${w.id}`)))))
        .when(Boolean(w.id) && !main && !hide && Boolean(w.decision || w.next), (el) => el.child(div().truncate().text_size(11).text_color(w.decision ? t.blocked : t.dim).child(w.decision ? `? ${w.decision.text}` : `→ ${w.next}`))));
  };

  const every = list.length > 0 && list.every((g) => folded[g.name]);
  return v_flex().id("wk-side").size_full().min_h(0).text_color(t.foreground)
    .child(h_flex().h(28).flex_none().pl(12).pr(6).gap(3).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.muted).child("WORKER"))
      .child(div().flex_none().text_size(9.5).text_color(waiting() ? t.blocked : t.dim).child(`IZIN ${waiting()}`)).child(div().flex_none().text_size(10).text_color(t.dim).child("·"))
      .child(div().flex_none().text_size(9.5).text_color(asks ? t.blocked : t.dim).child(`PUTUSAN ${asks}`))
      .child(tool(t, "wk-fold", CHROME(every ? "chevron-right" : "chevron-down"), every ? "Buka semua grup" : "Lipat semua grup", (_e, cx) => { save(Object.fromEntries(list.map((g) => [g.name, !every]))); cx.notify(); }))
      .child(tool(t, "wk-new", CHROME("plus"), "Tugaskan worker baru", () => openOverlay({ mod: MOD, kind: "dialog", width: 700, height: 620, props: { role: "new" } }))))
    .child(v_flex().id("wk-list").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(10).gap(4)
      .child(card(boss))
      .when(Boolean(cache.error), (el) => el.child(div().px(8).text_size(11).text_color(t.blocked).child(cache.error)))
      .children(list.flatMap((g) => {
        const shut = Boolean(folded[g.name]), asks = g.cards.some((w) => w.decision || w.state === "blocked"), color = t[g.color] ?? t.accent;
        return [h_flex().id(`wk-g-${g.name}`).flex_none().h(24).mt(4).px(4).gap(6).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { save({ ...folds(), [g.name]: !shut }); cx.notify(); })
          .child(svg(CHROME(shut ? "chevron-right" : "chevron-down")).size(11).flex_none().text_color(t.dim)).child(div().size(8).flex_none().rounded(4).bg(color))
          .child(h_flex().min_w(0).h(17).px(6).items_center().rounded(4).bg(`${color.slice(0, 7)}26`).child(div().min_w(0).truncate().text_size(11).font_semibold().text_color(color).child(g.name))).child(div().flex_1())
          .when(shut && asks, (el) => el.child(div().size(7).rounded(4).bg(t.blocked))).child(div().flex_none().text_size(11).text_color(t.dim).child(String(g.cards.length))),
        ...(shut ? [] : g.cards.map(card))];
      }))
      .when(!cards.length, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child("Belum ada worker. Minta COORDINATOR membagi tugas, atau tekan +."))));
}
