// The language of the person's own mods, in the footer: a flag and ID or EN, which opens the two
// choices above it. A choice counts at once everywhere (shared state `ui.lang`, which lasts over
// restarts); see shared-ui/i18n.js.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, nextCommand, openOverlay, props, settings, theme } from "herdr";
import { tr, lang, setLang } from "./i18n.js";

const MOD = "language", LANGUAGES = [["id", "Indonesia"], ["en", "English"]];
const WIDTH = 164, ROW = 30, HEIGHT = LANGUAGES.length * ROW + 10, GAP = 4;
const flag = (id) => image(`mods/${MOD}/${id}.svg`).w(18).h(12).flex_none();
const menu = { id: null, closed: 0 };

// Above the button, their right edges in line. A press reports the button's place in window pixels,
// which zoom has already scaled; the menu's own size has yet to be.
function spot(button) {
  const zoom = settings().zoom ?? 1;
  return { x: Math.max(GAP, button.x + button.width - WIDTH * zoom), y: Math.max(GAP, button.y - (HEIGHT + GAP) * zoom) };
}
function open(button) {
  menu.id = openOverlay({ mod: MOD, kind: "popup", width: WIDTH, height: HEIGHT, at: button ? spot(button) : "pointer", props: { menu: true } });
}

export default class Language extends View {
  init(_props, cx) {
    this.menu = props()?.menu === true;
    if (checking() || this.menu) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "toggle") setLang(lang() === "en" ? "id" : "en");
        cx.notify();
      }
    });
  }

  close() { if (this.menu) { menu.id = null; menu.closed = Date.now(); } }

  choices(t) {
    const now = lang();
    return v_flex().size_full().p(5).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .children(LANGUAGES.map(([id, name]) => h_flex().id(`language-${id}`).h(ROW).flex_none().px(8).gap(8).items_center().rounded(5).cursor_pointer()
        .when(id === now, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click(() => { setLang(id); closeOverlay(props().overlay); })
        .child(flag(id)).child(div().w(20).flex_none().text_size(11).font_semibold().child(id.toUpperCase())).child(div().flex_1().min_w(0).truncate().child(name))
        .when(id === now, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(12).flex_none().text_color(t.accent)))));
  }

  render() {
    const t = theme(), now = lang();
    if (this.menu) return this.choices(t);
    const tip = tr("Bahasa: {0} · klik untuk memilih", LANGUAGES.find(([id]) => id === now)[1]);
    return h_flex().size_full().bg(t.chrome).px(3).items_center()
      .child(h_flex().id("language").h(22).w_full().px(6).gap(5).items_center().justify_center().rounded(5).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip(tip).role("button").accessibility_label(tip)
        // The press that closes the open menu is this same click: it doesn't open it again.
        .on_mouse_down("left", (e) => { this.at = e.bounds ?? null; this.shut = Boolean(menu.id) || Date.now() - menu.closed < 200; })
        .on_click(() => { if (this.shut) { if (menu.id) closeOverlay(menu.id); } else open(this.at); this.shut = false; })
        .child(flag(now)).child(div().text_size(11).font_semibold().text_color(t.foreground).child(now.toUpperCase()))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(10).flex_none().text_color(t.muted)));
  }
}
