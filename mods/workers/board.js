// The Kanban: two boards. One of the workers, a column for each phase, and one of the Inbox (inbox-board.js).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, shared, setShared } from "herdr";
import { cache, roster, span, groupName, PHASES } from "./data.js";
import { icon, number, owner, pulse, CHROME, waiting, WORDS } from "./parts.js";
import * as ui from "./modal.js";
import { visit } from "./side.js";
import { stages, filters, open as waitingItems } from "./inbox-board.js";
import { tr } from "./i18n.js";

const TAB = "workers.board"; // in shared state: the tab shown last, "inbox" or "workers"

export function board(view, t) {
  const inbox = shared(TAB) === "inbox", things = waitingItems();
  const { bosses, workers } = roster(), several = bosses.length > 1, whose = several && bosses.some((c) => c.id === view.whose) ? view.whose : null, asks = workers.filter((w) => w.decision).length;
  const groups = [...new Set(workers.map((w) => w.project))].sort(), only = groups.includes(view.only) ? view.only : null;
  const list = workers.filter((w) => (!only || w.project === only) && (!whose || w.of.id === whose));
  const close = () => closeOverlay(props()?.overlay ?? "workers");
  const card = (w) => v_flex().id(`wb-${w.id}`).flex_none().w_full().px(10).py(9).gap(6).rounded(8).border_1().border_color(w.decision ? t.blocked : t.border).bg(t.surface).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click(() => { close(); visit(w, true); })
    .child(h_flex().gap(7).items_center().child(icon(t, w)).child(ui.name(t, w.name).flex_1().min_w(0).truncate()).when(several, (el) => el.child(owner(t, w.of, `wb-o-${w.id}`, false))).children(number(t, w)).child(pulse(t, w.state)))
    .child(div().text_size(12.5).text_color(t.muted).child(w.title))
    .child(ui.wrap([ui.pill(t, w.project ?? groupName(w.group), t[w.group?.color] ?? t.accent), ...(w.decision ? [ui.pill(t, "Decision", t.blocked, t.blocked)] : []),
      ...(w.state === "blocked" ? [ui.pill(t, tr("Izin"), null, t.blocked)] : []), ...(!w.live ? [ui.pill(t, tr("Terputus"))] : [])]))
    .when(Boolean(w.decision || w.next), (el) => el.child(div().text_size(11.5).text_color(w.decision ? t.blocked : t.dim).child(w.decision ? `? ${w.decision.text}` : `→ ${w.next}`)))
    .child(ui.under(t, tr("{0} · update {1} lalu", tr(WORDS[w.state] ?? w.state), span(Date.now() - w.updated))));
  const column = ([id, label, color]) => {
    const mine = list.filter((w) => w.status === id).sort((a, b) => Boolean(b.decision) - Boolean(a.decision) || b.updated - a.updated);
    return v_flex().flex_1().min_w(0).h_full().min_h(0).rounded(8).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().flex_none().h(36).px(12).gap(8).items_center().child(div().size(8).flex_none().rounded(4).bg(t[color])).child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.muted).child(tr(label))).child(div().text_size(11.5).text_color(t.dim).child(String(mine.length))))
      .child(v_flex().id(`wb-col-${id}`).flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(8).gap(8).children(mine.map(card)));
  };
  const known = cache.state !== null;
  return ui.root(t)
    .child(ui.header(t, { title: "Kanban", sub: inbox ? (things ? tr("{0} hal menunggu ditanggapi", things) : things === 0 ? tr("Tidak ada yang menunggu") : "") : tr("{0} buruh · {1} butuh putusan · {2} menunggu izin", workers.length, asks, waiting()), subColor: !inbox && (asks || waiting()) ? t.blocked : t.muted,
      line: inbox ? tr("Seret kartu ke kolom lain untuk mengubah statusnya · klik kartu untuk membukanya di Inbox · Esc tutup") : cache.error || tr("Klik kartu untuk membuka buruh · Esc tutup"), error: !inbox && Boolean(cache.error),
      side: [...[["inbox", "Inbox", things, "mods/inbox/inbox.svg"], ["workers", tr("Buruh"), known ? workers.length : null, "mods/workers/worker.svg"]].map(([id, label, count, icon]) => ui.chip(t, `wb-t-${id}`, label, inbox === (id === "inbox"), () => setShared(TAB, id), { icon, count: count ?? undefined })),
        ui.corner([ui.icon(t, "wb-close", CHROME("x"), tr("Tutup (Esc)"), close)])] }))
    .when(!inbox && (several || groups.length > 1), (el) => el.child(ui.filters(t)
      .when(several, (el) => el.child(ui.wrap([null, ...bosses].map((c) => ui.chip(t, `wb-c-${c?.id}`, c?.name ?? tr("Semua mandor"), whose === (c?.id ?? null), () => { view.whose = c?.id ?? null; }, { max: 220, ...(c ? { icon: `mods/workers/icons/${c.icon}.svg` } : {}) }))))).when(groups.length > 1, (el) => el.child(ui.wrap([null, ...groups].map((g) => ui.chip(t, `wb-p-${g}`, g ?? tr("Semua project"), only === g, () => { view.only = g; })))))))
    .when(inbox, (el) => el.children([filters(view, t)].filter(Boolean)).child(stages(view, t, close)))
    .when(!inbox && (!known || !workers.length), (el) => el.child(div().flex_none().px(12).pt(12).child(known ? ui.none(t, tr("Belum ada buruh.")) : ui.loading(t, tr("Membuka papan…")))))
    .when(!inbox, (el) => el.child(h_flex().flex_1().min_h(0).items_stretch().p(12).gap(10).children(PHASES.map(column))));
}
