// The Kanban board: one column for each phase.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, closeOverlay, props } from "herdr";
import { cache, roster, span, PHASES } from "./data.js";
import { icon, pulse, CHROME, waiting, WORDS } from "./parts.js";
import * as ui from "./modal.js";
import { visit } from "./side.js";

export function board(view, t) {
  const { boss, workers } = roster(), asks = workers.filter((w) => w.decision).length;
  const groups = [...new Set(workers.map((w) => w.project))].sort(), only = groups.includes(view.only) ? view.only : null;
  const list = workers.filter((w) => !only || w.project === only);
  const close = () => closeOverlay(props()?.overlay ?? "workers");
  const card = (w) => v_flex().id(`wb-${w.id}`).flex_none().w_full().px(10).py(9).gap(6).rounded(8).border_1().border_color(w.decision ? t.blocked : t.border).bg(t.surface).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click(() => { close(); visit(w, true); })
    .child(h_flex().gap(7).items_center().child(icon(t, w)).child(ui.name(t, w.name).flex_1().min_w(0).truncate()).child(ui.aside(t).child(w.id)).child(pulse(t, w.state)))
    .child(div().text_size(12.5).text_color(t.muted).child(w.title))
    .child(ui.wrap([ui.pill(t, w.project ?? w.group.name, t[w.group?.color] ?? t.accent), ...(w.decision ? [ui.pill(t, "Decision", t.blocked, t.blocked)] : []),
      ...(w.state === "blocked" ? [ui.pill(t, "Izin", null, t.blocked)] : []), ...(!w.live ? [ui.pill(t, "Terputus")] : [])]))
    .when(Boolean(w.decision || w.next), (el) => el.child(div().text_size(11.5).text_color(w.decision ? t.blocked : t.dim).child(w.decision ? `? ${w.decision.text}` : `→ ${w.next}`)))
    .child(ui.under(t, `${WORDS[w.state] ?? w.state} · update ${span(Date.now() - w.updated)} lalu`));
  const column = ([id, label, color]) => {
    const mine = list.filter((w) => w.status === id).sort((a, b) => Boolean(b.decision) - Boolean(a.decision) || b.updated - a.updated);
    return v_flex().flex_1().min_w(0).h_full().min_h(0).rounded(8).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().flex_none().h(36).px(12).gap(8).items_center().child(div().size(8).flex_none().rounded(4).bg(t[color])).child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.muted).child(label)).child(div().text_size(11.5).text_color(t.dim).child(String(mine.length))))
      .child(v_flex().id(`wb-col-${id}`).flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(8).gap(8).children(mine.map(card)));
  };
  const known = cache.state !== null;
  return ui.root(t)
    .child(ui.header(t, { title: "Kanban", sub: `${workers.length} worker · ${asks} butuh putusan · ${waiting()} menunggu izin`, subColor: asks || waiting() ? t.blocked : t.muted,
      line: cache.error || "Klik kartu untuk membuka worker · Esc tutup", error: Boolean(cache.error),
      side: [ui.button(t, "wb-boss", "COORDINATOR", () => { close(); visit(boss, true); }, { icon: "mods/workers/coordinator.svg", tip: boss.live ? "Buka COORDINATOR" : "Belum berjalan" }),
        ui.button(t, "wb-new", "+ Tugaskan", () => { close(); openOverlay({ mod: "workers", kind: "dialog", width: 700, height: 620, props: { role: "new" } }); }, { look: "main" }),
        ui.corner([ui.icon(t, "wb-close", CHROME("x"), "Tutup (Esc)", close)])] }))
    .when(groups.length > 1, (el) => el.child(ui.filters(t).child(ui.wrap([null, ...groups].map((g) => ui.chip(t, `wb-p-${g}`, g ?? "Semua project", only === g, () => { view.only = g; }))))))
    .when(!known || !workers.length, (el) => el.child(div().flex_none().px(12).pt(12).child(known ? ui.none(t, "Belum ada worker.") : ui.loading(t, "Membuka papan…"))))
    .child(h_flex().flex_1().min_h(0).items_stretch().p(12).gap(10).children(PHASES.map(column)));
}
