// The sidebar: the coordinators, always in sight, a line, then every worker and every other agent under its project group.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, shared, setShared, setAgentOrder, openOverlay, layout, focused, panes, notify } from "herdr";
import { scene } from "./busy.js";
import { cache, roster, tally, share, tint, span, node, said, groupName, choose, panel, tracker, say } from "./data.js";
import { badge, number, phase, decision, icon, crest, owner, pulse, tool, CHROME, waiting, agentName, WORDS } from "./parts.js";
import { tr, retell } from "./i18n.js";

const MOD = "workers";
const folds = () => { try { return JSON.parse(localStorage.getItem("folds") ?? "{}"); } catch { return {}; } };

// Tells the person when a worker starts waiting for a decision, once for each question.
export function announce(view) {
  const asked = (cache.state?.workers ?? []).filter((w) => w.decision && !w.archived);
  if (view.told) for (const w of asked) if (!view.told.has(`${w.id}:${w.decision.at}`))
    notify({ title: tr("{0} butuh keputusan Anda", w.name), body: said(w).decision.text, level: "warning", action: { name: "agent.focus", args: { terminal: w.terminal } } });
  view.told = new Set(asked.map((w) => `${w.id}:${w.decision.at}`));
}

export async function startCoordinator(view, cx, c) {
  if (view.starting) return;
  view.starting = c.id;
  cx.notify();
  try {
    const terminal = await tracker("coordinator", c.id);
    run("pane.focus", { terminal }); // not an agent yet: it has just started
    choose(c.id);
    reveal();
  } catch (e) { notify({ title: tr("{0} tidak terbuka", c.name), body: say(e), level: "error" }); }
  view.starting = null;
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
  if (w.id && (show || !w.live || w.boss)) reveal();
}

// The form of a coordinator; without one, for a new one.
export const edit = (c) => openOverlay({ mod: MOD, kind: "dialog", width: 560, height: c ? 600 : 420, props: { role: "boss", id: c?.id ?? null } });

// Who belongs to whom, for the "Kirim ke buruh" lists of the other mods (shared-ui/crew.js).
function publish(view, bosses, workers) {
  const crew = bosses.length < 2 ? null : Object.fromEntries([...bosses.map((c) => [c.terminal, { boss: c.id, name: c.name }]), ...workers.map((w) => [w.terminal, { id: w.id, owner: w.of.name }])].filter(([at]) => at));
  const text = JSON.stringify(crew);
  if (text === view.crew) return;
  view.crew = text;
  if (text !== JSON.stringify(shared("workers.crew") ?? null)) setShared("workers.crew", crew);
}

// The one agent whose tab is open: of the terminal with the keyboard, else (it is in a shell or a file beside
// it) the first one with a pane in the tab. Only its card looks chosen; none does in a tab without an agent.
function opened(all) {
  const at = focused(), has = (terminal) => Boolean(terminal) && all.some((w) => w.live && w.terminal === terminal);
  return has(at?.terminal) ? at.terminal : at?.tab ? panes().find((p) => p.tab === at.tab && has(p.terminal))?.terminal ?? null : null;
}
// The chosen card: a line around it and a wash, both in the accent color. The others are plain, and the pointer only makes one lighter.
const chosen = (t, on) => (el) => (on ? el.border_1().border_color(t.accent).bg(`${t.accent.slice(0, 7)}2e`) : el.border_1().border_color(`${t.surface.slice(0, 7)}00`).bg(t.surface).hover((s) => s.bg(t.hover)));

export function side(view, t, cx) {
  const asked = shared("workers.reveal");
  if (asked && asked !== view.revealed && Date.now() - asked < 2000) cx.timer.after(500, () => panel());
  view.revealed = asked;
  const { bosses, workers, others } = roster(), hide = shared("names.hidden") === true, here = opened([...bosses, ...workers, ...others]), several = bosses.length > 1;
  const wide = node(layout(), "sidebar")?.size?.px ?? 999, rail = wide < 160;
  cx.timer.after(0, () => publish(view, bosses, workers));
  scene(tally({ bosses, workers }).active, cx); // the robot's session goes on while the panel is closed
  // A finished worker whose terminal is closed is on the board, not here.
  const cards = [...workers.filter((w) => w.live || w.status !== "complete"), ...others];
  const groups = new Map();
  for (const w of cards) { if (!groups.has(w.group.name)) groups.set(w.group.name, { ...w.group, cards: [] }); groups.get(w.group.name).cards.push(w); }
  const rank = (w) => (w.pinned ? -1 : w.decision || w.state === "blocked" ? 0 : w.id ? 1 : 2);
  for (const g of groups.values()) g.cards.sort((a, b) => rank(a) - rank(b) || (b.live?.seq ?? 0) - (a.live?.seq ?? 0));
  const list = [...groups.values()], order = [...bosses, ...list.flatMap((g) => g.cards)].filter((w) => w.live).map((w) => w.terminal);
  if (String(order) !== view.order) { view.order = String(order); setAgentOrder(order); }
  const asks = workers.filter((w) => w.decision).length, folded = folds(), save = (f) => localStorage.setItem("folds", JSON.stringify(f));

  const menu = (w) => (_e, cx) => { cx.stop_propagation(); if (w.live) openOverlay({ mod: "mark-agents-unread", kind: "popup", width: 210, height: 120, props: { menu: { address: w.terminal } } }); };
  const hidden = (c) => (hide ? `${tr("MANDOR")} ${c.id.slice(1)}` : c.name), start = (c) => (_e, cx) => (c.live ? visit(c) : cx.spawn((cx) => startCoordinator(view, cx, c)));
  const cell = (w, click, tip, picture, asks = false) => h_flex().id(`wk-r-${w.key}`).relative().size(30).flex_none().items_center().justify_center().rounded(7).cursor_pointer()
    .map((el) => (here === w.terminal && w.live ? el.border_1().border_color(t.accent).bg(`${t.accent.slice(0, 7)}2e`) : el.hover((s) => s.bg(t.hover)))).tooltip(tip).on_click(click).child(picture)
    .when(asks || Boolean(w.decision) || w.state === "blocked", (el) => el.child(div().absolute().top(3).right(3).size(7).rounded(4).bg(t.blocked)));
  const line = () => div().flex_none().h(1).bg(t.border);
  if (rail) return v_flex().id("wk-rail").size_full().min_h(0).items_center().pt(6).gap(4)
    .child(v_flex().id("wk-rail-top").flex_none().max_h(168).overflow_y_scroll().gap(4).children(bosses.map((c) => cell(c, start(c), hidden(c), crest(t, c), share(c, workers).waits > 0))))
    .child(line().w(26))
    .child(v_flex().id("wk-rail-list").flex_1().min_h(0).w_full().items_center().overflow_y_scroll().pb(6).gap(4)
      .children(list.flatMap((g) => g.cards).map((w) => cell(w, () => visit(w), `${hide ? agentName(w) ?? "Agent" : w.name}${several && w.of ? ` · ${hidden(w.of)}` : ""}`, icon(t, w)))));

  // A coordinator: two lines, or one when there are many, so the workers keep their room.
  const flat = bosses.length > 3;
  const chief = (c) => {
    const { mine, active, waits } = share(c, workers), on = Boolean(c.live) && here === c.terminal;
    const count = div().flex_none().text_size(10.5).text_color(t.dim).tooltip(tr("Buruh aktif dari semua buruhnya")).id(`wk-n-${c.id}`).child(`${active}/${mine.length}`);
    const word = view.starting === c.id ? tr("Membuka…") : c.live ? tr(WORDS[c.state] ?? c.state) : tr("Klik untuk memulai");
    return h_flex().id(`wk-c-${c.id}`).flex_none().w_full().items_stretch().rounded(7).overflow_hidden().cursor_pointer().map(chosen(t, on)).tooltip(`${hidden(c)} · ${agentName(c)} · ${word}`)
      .on_click(start(c)).on_mouse_down("right", menu(c))
      .child(div().w(on ? 3 : 2).flex_none().bg(waits ? t.blocked : on ? t.accent : `${t[tint(c.id)].slice(0, 7)}66`))
      .child(v_flex().flex_1().min_w(0).px(8).py(flat ? 5 : 6).gap(3)
        .child(h_flex().gap(7).items_center().child(crest(t, c)).child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(c.live ? t.foreground : t.muted).child(hidden(c)))
          .when(waits > 0, (el) => el.child(badge(String(waits), t.blocked, t.background))).when(flat, (el) => el.child(count)).child(pulse(t, c.state)))
        .when(!flat, (el) => el.child(h_flex().gap(6).items_center().child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(`${agentName(c)} · ${word}`)).child(count))));
  };

  // Whose worker it is. A narrow card has no room for it beside the badges: next to the title, without the name.
  const mark = (w) => owner(t, { ...w.of, name: hidden(w.of) }, `wk-o-${w.id}`, wide >= 250);
  const card = (w) => {
    const on = Boolean(w.live) && here === w.terminal, gone = w.id && !w.live;
    const name = hide ? (w.id ?? agentName(w)) : w.name;
    const under = hide ? agentName(w) : w.title || agentName(w);
    const since = w.live?.since ?? w.updated;
    // Too narrow for a third badge beside the phase: it goes on a line of its own, and the project gives way.
    const tight = wide < 220 && Boolean(w.id) && Boolean(w.decision || w.state === "blocked" || gone);
    return h_flex().id(`wk-c-${w.key}`).flex_none().w_full().items_stretch().rounded(7).overflow_hidden().cursor_pointer()
      .map(chosen(t, on))
      .on_click(() => visit(w)).on_mouse_down("right", menu(w))
      .child(div().w(on ? 3 : 2).flex_none().bg(on ? t.accent : w.decision || w.state === "blocked" ? t.blocked : `${t.chrome.slice(0, 7)}00`))
      .child(v_flex().flex_1().min_w(0).px(8).py(6).gap(4)
        .child(h_flex().gap(7).items_center().child(icon(t, w))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(gone ? t.muted : t.foreground).child(name))
          .when(Boolean(since) && (w.live || gone), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(span(Date.now() - since))))
          .child(pulse(t, w.state)))
        .child(h_flex().gap(6).items_center().child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(under)).when(several && Boolean(w.of) && wide < 250, (el) => el.child(mark(w))))
        .child(h_flex().gap(4).items_center().overflow_hidden().when(tight, (el) => el.flex_wrap())
          .children(number(t, w))
          .when(Boolean(w.id), (el) => el.child(phase(t, w)))
          .when(!w.id, (el) => el.child(badge({ working: tr("Bekerja"), blocked: tr("Izin"), done: tr("Selesai"), idle: tr("Nganggur") }[w.state] ?? w.state, { working: t.working, blocked: t.blocked, done: t.ansi2 }[w.state] ?? t.dim)))
          .when(Boolean(w.decision), (el) => el.child(decision(t)))
          .when(Boolean(w.id) && w.state === "blocked", (el) => el.child(badge(tr("Izin"), t.blocked)))
          .when(Boolean(gone), (el) => el.child(badge(tr("Terputus"), t.dim)))
          .when(Boolean(w.id) && !hide && !tight, (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(10).text_color(t.dim).child(w.project)))
          .when(several && Boolean(w.of) && wide >= 250, (el) => el.when(hide, (el) => el.child(div().flex_1())).child(mark(w))))
        .when(Boolean(w.id) && !hide && Boolean(w.decision || w.next), (el) => el.child(div().truncate().text_size(11).text_color(w.decision ? t.blocked : t.dim).child(w.decision ? `? ${w.decision.text}` : `→ ${w.next}`))));
  };

  const every = list.length > 0 && list.every((g) => folded[g.name]);
  return v_flex().id("wk-side").size_full().min_h(0).text_color(t.foreground)
    .child(h_flex().h(28).flex_none().pl(12).pr(6).gap(3).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.muted).child(tr("MANDOR"))).when(several, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(String(bosses.length))))
      .child(tool(t, "wk-boss-new", CHROME("plus"), tr("Tambah mandor"), () => edit(null))))
    // Many scroll by themselves, with half a row showing that there is more.
    .child(v_flex().id("wk-bosses").flex_none().px(6).gap(4).when(bosses.length > 5, (el) => el.h(186).overflow_y_scrollbar()).children(bosses.map(chief)))
    .child(line().mx(6).mt(9).mb(3))
    .child(h_flex().h(28).flex_none().pl(12).pr(6).gap(3).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).font_semibold().text_color(t.muted).child(tr("BURUH")))
      .child(div().flex_none().text_size(9.5).text_color(waiting() ? t.blocked : t.dim).child(tr("IZIN {0}", waiting()))).child(div().flex_none().text_size(10).text_color(t.dim).child("·"))
      .child(div().flex_none().text_size(9.5).text_color(asks ? t.blocked : t.dim).child(tr("PUTUSAN {0}", asks)))
      .child(tool(t, "wk-fold", CHROME(every ? "chevron-right" : "chevron-down"), every ? tr("Buka semua grup") : tr("Lipat semua grup"), (_e, cx) => { save(Object.fromEntries(list.map((g) => [g.name, !every]))); cx.notify(); }))
      .child(tool(t, "wk-new", CHROME("plus"), tr("Tugaskan buruh baru"), () => openOverlay({ mod: MOD, kind: "dialog", width: 700, height: 620, props: { role: "new" } }))))
    .child(v_flex().id("wk-list").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(10).gap(4)
      .when(Boolean(cache.error), (el) => el.child(div().px(8).text_size(11).text_color(t.blocked).child(retell(cache.error))))
      .children(list.flatMap((g) => {
        const shut = Boolean(folded[g.name]), asks = g.cards.some((w) => w.decision || w.state === "blocked"), color = t[g.color] ?? t.accent;
        return [h_flex().id(`wk-g-${g.name}`).flex_none().h(24).mt(4).px(4).gap(6).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { save({ ...folds(), [g.name]: !shut }); cx.notify(); })
          .child(svg(CHROME(shut ? "chevron-right" : "chevron-down")).size(11).flex_none().text_color(t.dim)).child(div().size(8).flex_none().rounded(4).bg(color))
          .child(h_flex().min_w(0).h(17).px(6).items_center().rounded(4).bg(`${color.slice(0, 7)}26`).child(div().min_w(0).truncate().text_size(11).font_semibold().text_color(color).child(groupName(g)))).child(div().flex_1())
          .when(shut && asks, (el) => el.child(div().size(7).rounded(4).bg(t.blocked))).child(div().flex_none().text_size(11).text_color(t.dim).child(String(g.cards.length))),
        ...(shut ? [] : g.cards.map(card))];
      }))
      .when(!cards.length, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(tr("Belum ada buruh. Minta MANDOR membagi tugas, atau tekan +.")))));
}
