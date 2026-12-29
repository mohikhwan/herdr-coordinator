// Which of the top-right buttons show (drawn by mods/tabs-names), and whether with their names.
// Opened from Settings > Look ("Top-right buttons: Customize…", which tabs-names answers), a right-click on
// that row, or the palette. Settings itself has only that row: eleven more made its page so slow
// to draw that Herdr stopped it.
//
// Kept in shared state: `toolbar.off` (the codes of the buttons that are off) and `toolbar.icons` (true: no names).
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, layout, props, setShared, shared, theme } from "herdr";
import { tr, mark } from "./i18n.js";

const BUTTONS = [["inbox", "Inbox", "inbox/inbox"], ["kanban", "Kanban", "workers/kanban"], ["slack", "Slack", "slack/slack"], ["jira", "Jira", "jira/jira"],
  ["sentry", "Sentry", "sentry/sentry"], ["issues", "Issues", "github-issues/issue"], ["prs", "PR", "github-prs/pr"], ["changes", "Changes", "changes/changes"],
  ["files", "Files", "files/file"], ["search", "Search", "workspace-chrome/search"], ["worker", mark("Buruh"), "workers/worker"]];
const ALL = BUTTONS.map(([id]) => id);

export default class ToolbarSettings extends View {
  init(_props, cx) {
    this.at = -1;
    this.keys = cx.focus_handle();
    this.keys.focus();
  }

  off() { return (shared("toolbar.off") ?? []).filter((id) => ALL.includes(id)); }

  flip(at) {
    if (at < 0) return setShared("toolbar.icons", shared("toolbar.icons") !== true);
    const off = this.off(), id = ALL[at];
    setShared("toolbar.off", off.includes(id) ? off.filter((x) => x !== id) : [...off, id]);
  }

  row(t, at, name, note, path, on) {
    return h_flex().id(`tb-${at}`).flex_none().h(note ? 46 : 32).px(10).gap(10).items_center().rounded(7).cursor_pointer().border_1().border_color(this.at === at && this.keyed ? t.accent : "#00000000")
      .hover((s) => s.bg(t.hover)).role("switch").accessibility_label(name).on_click((_e, cx) => { this.at = at; this.keyed = false; this.flip(at); cx.notify(); })
      .child(svg(`mods/${path}.svg`).size(14).flex_none().text_color(on ? t.foreground : t.dim))
      .child(v_flex().flex_1().min_w(0).gap(1).child(div().truncate().text_size(13).text_color(on ? t.foreground : t.muted).child(name))
        .when(Boolean(note), (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(note))))
      .child(h_flex().w(32).h(18).p(2).flex_none().items_center().rounded(9).bg(on ? t.accent : t.input).when(on, (el) => el.justify_end())
        .child(div().size(14).rounded(7).bg(on ? t.accent_foreground : t.foreground)));
  }

  render() {
    const t = theme(), off = this.off(), fits = Boolean(layout()?.options?.toolbar_buttons);
    const small = (id, text, action) => h_flex().id(id).h(26).px(10).items_center().rounded(6).border_1().border_color(t.border).text_size(12).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { action(); cx.notify(); }).child(text);
    const box = v_flex().size_full().min_h(0).p(14).gap(8).bg(t.surface).text_color(t.foreground).track_focus(this.keys)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "down" || e.key === "up") { this.keyed = true; this.at = Math.max(-1, Math.min(ALL.length - 1, this.at + (e.key === "down" ? 1 : -1))); }
        else if ((e.key === "space" || e.key === "enter") && fits) { this.keyed = true; this.flip(this.at); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().flex_none().items_center().child(div().flex_1().min_w(0).truncate().text_size(16).font_semibold().child(tr("Tombol kanan atas")))
        .child(h_flex().id("tb-close").size(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover)).on_click(() => closeOverlay(props().overlay)).child(svg("mods/pane/close.svg").size(13))));
    if (!fits) return box.child(div().text_size(12.5).text_color(t.muted).child(tr("Layout ini tidak punya setelan tombol kanan atas. Pakai layout Herdr Coordinator.")));
    return box
      .child(div().flex_none().text_size(11.5).text_color(t.muted).child(tr("Tombol yang mati hilang dari baris. Data dan koneksinya tetap ada.")))
      .child(v_flex().id("tb-list").flex_1().min_h(0).overflow_y_scrollbar()
        .child(this.row(t, -1, tr("Nama tombol"), tr("Mati: hanya ikon, namanya muncul saat ditunjuk"), "workspace-chrome/layers", shared("toolbar.icons") !== true))
        .child(div().flex_none().h(1).my(6).bg(t.border))
        .children(BUTTONS.map(([id, name, path], i) => this.row(t, i, id === "worker" ? tr(name) : name, null, path, !off.includes(id)))))
      .child(h_flex().flex_none().gap(6).child(small("tb-all", tr("Nyalakan semua"), () => setShared("toolbar.off", []))).child(small("tb-none", tr("Matikan semua"), () => setShared("toolbar.off", ALL))));
  }
}
