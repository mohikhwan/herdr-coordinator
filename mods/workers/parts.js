// Pieces the sidebar, the board and the panel draw alike.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents } from "herdr";
import { phaseOf, AGENTS } from "./data.js";

export const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
export const SPINNER = CHROME("spinner");
const ICONS = { claude: "icons/claude.svg", codex: "icons/codex.svg", gemini: "icons/gemini.svg", agy: "icons/antigravity.svg" };

export const badge = (text, color, solid) => div().flex_none().h(16).px(5).rounded(4).flex().items_center().text_size(9.5).font_semibold()
  .bg(solid ? color : `${color.slice(0, 7)}26`).text_color(solid ?? color).child(text.toUpperCase());
export const phase = (t, w) => badge(phaseOf(w.status)[1], t[phaseOf(w.status)[2]]);
export const decision = (t) => badge("Decision", t.blocked, t.background);
export const project = (t, w, name = w.project ?? w.group.name) => h_flex().min_w(0).h(16).px(5).gap(4).items_center().rounded(4).bg(t.raised).text_size(10).text_color(t.muted)
  .child(div().size(5).flex_none().rounded(3).bg(t[w.group?.color] ?? t.accent)).child(div().min_w(0).truncate().child(name));

export function icon(t, w, size = 15) {
  const p = w.program, path = p?.icon ?? ICONS[w.agent];
  if (!path) return div().size(size).flex_none().rounded(4).bg(t.raised);
  return (p ? p.tint : w.agent === "gemini") ? svg(path).size(size).flex_none().text_color(t.foreground) : image(path).size(size).flex_none();
}

// How the agent itself is: a spinner while it works, else a dot.
export function pulse(t, state) {
  if (state === "working") return svg(SPINNER).size(11).flex_none().text_color(t.working).spin(900);
  const color = { blocked: t.blocked, done: t.done ?? t.ansi2, idle: t.dim }[state];
  return div().size(7).flex_none().rounded(4).when(Boolean(color), (el) => el.bg(color)).when(!color, (el) => el.border_1().border_color(t.dim));
}
export const WORDS = { working: "bekerja", blocked: "menunggu izin", done: "selesai", idle: "diam", gone: "tidak berjalan" };
export const agentName = (w) => w.program?.name ?? AGENTS[w.agent] ?? w.agent;

export const chip = (t, id, label, click, { on, color, tip, path } = {}) => h_flex().id(id).h(24).px(9).gap(5).flex_none().items_center().rounded(6).border_1().border_color(on ? t.accent : t.border).cursor_pointer()
  .text_size(11.5).text_color(color ?? (on ? t.foreground : t.muted)).when(Boolean(on), (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).when(Boolean(tip), (el) => el.tooltip(tip)).on_click(click)
  .when(Boolean(path), (el) => el.child(svg(path).size(12).flex_none())).child(label);
export const primary = (t, id, label, ready, click, tip) => h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(7).text_size(12).font_medium().bg(ready ? t.accent : t.raised).text_color(ready ? t.accent_foreground : t.dim)
  .when(ready, (el) => el.cursor_pointer().on_click(click)).when(Boolean(tip), (el) => el.tooltip(tip)).child(label);
export const tool = (t, id, path, tip, click, spin) => h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover)).tooltip(tip).accessibility_label(tip).on_click(click)
  .child(spin ? svg(SPINNER).size(13).spin(900) : svg(path).size(13));
export const meter = (t, pct, color = t.accent) => div().w_full().h(4).rounded(2).bg(t.raised).child(div().h_full().rounded(2).bg(color).w(`${Math.max(0, Math.min(100, pct))}%`));
export const waiting = () => agents().filter((a) => a.status === "blocked").length;
export const stack = (...kids) => v_flex().flex_none().w_full().children(kids);
