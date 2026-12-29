// The look the dashboards share: Inbox, Kanban, Slack, Jira, Sentry, Issues and PR. Edit shared-ui/modal.js, then
// run shared-ui/sync.py: a mod can't import another mod's files, so each has its own copy.
//
// Every piece takes the theme first and only draws. Text sizes: 20 an item's title, 18 the
// dashboard's, 13 reading text, 12.5 rows and buttons, 11.5 chips and notes, 11 a row's second
// line, 10.5 labels. Radii: 8 boxes, 7 buttons and fields, 6 chips.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import { tr, retell, called } from "./i18n.js";

const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const click = (action) => (_e, cx) => { action(cx); cx.notify(); };

export const root = (t) => v_flex().size_full().min_h(0).overflow_hidden().bg(t.surface).text_color(t.foreground).text_size(13);

// --- the header ---

// `sub` is beside the title, `line` under it (red when `error`), `stats` and `side` on the right.
export function header(t, { title, sub, subColor, line, error, stats = [], side = [] }) {
  return h_flex().flex_none().min_h(88).px(18).py(12).gap(10).items_center().border_b(1).border_color(t.border)
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(h_flex().gap(10).items_center().child(div().flex_none().text_size(18).font_semibold().child(title))
        .when(Boolean(sub), (el) => el.child(div().min_w(0).truncate().text_size(12.5).text_color(subColor ?? t.muted).child(sub))))
      .when(Boolean(line), (el) => el.child(div().truncate().text_size(11.5).text_color(error ? t.blocked : t.dim).child(line))))
    .children(stats).children(side);
}

export const stat = (t, id, label, value, on, action, color = t.foreground) => v_flex().id(id).w(96).flex_none().px(11).py(7).gap(2).rounded(8).border_1().cursor_pointer()
  .border_color(on ? t.accent : t.border).bg(t.background).hover((s) => s.bg(t.hover)).on_click(click(action))
  .child(div().truncate().text_size(10.5).text_color(t.muted).child(label)).child(div().text_size(17).font_semibold().text_color(color).child(value));

// The icons in the corner, with how often it reads again under them.
export const corner = (icons, auto = []) => v_flex().flex_none().gap(3).items_end().child(h_flex().gap(2).children(icons)).children(auto);

export const auto = (t, id, choices, now, set) => h_flex().gap(1).items_center().child(div().pr(4).text_size(10.5).text_color(t.dim).child(tr("Auto")))
  .children(choices.map(([m, label]) => h_flex().id(`${id}-${m}`).h(19).px(5).items_center().rounded(5).cursor_pointer().text_size(10.5)
    .text_color(now === m ? t.foreground : t.dim).when(now === m, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
    .tooltip(m ? tr("Ambil ulang tiap {0} menit selama dashboard terbuka", m) : tr("Hanya ambil ulang manual")).on_click(click(() => set(m))).child(label)));

// --- buttons ---

export const icon = (t, id, path, tip, action, spin) => h_flex().id(id).size(28).flex_none().items_center().justify_center().rounded(7).cursor_pointer().text_color(t.muted)
  .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).accessibility_label(tip).on_click(click(action))
  .child(spin ? svg(CHROME("spinner")).size(14).flex_none().spin(900) : svg(path).size(14).flex_none());

// A filter, a choice or a small action. `o`: count, tip, icon, dot, color, max (its widest: a longer name is cut).
export const chip = (t, id, label, on, action, o = {}) => h_flex().id(id).h(24).px(8).gap(6).flex_none().items_center().rounded(6).cursor_pointer().text_size(11.5)
  .border_1().border_color(on ? t.accent : t.border).text_color(o.color ?? (on ? t.foreground : t.muted)).when(Boolean(on), (el) => el.bg(t.selected))
  .hover((s) => (o.color ? s.bg(t.hover) : s.bg(t.hover).text_color(t.foreground))).when(Boolean(o.tip), (el) => el.tooltip(o.tip))
  .on_click(click(action))
  .when(Boolean(o.dot), (el) => el.child(div().size(6).rounded(3).flex_none().bg(o.dot))).when(Boolean(o.icon), (el) => el.child(svg(o.icon).size(12).flex_none())).when(Boolean(o.max), (el) => el.max_w(o.max)).child(o.max ? div().min_w(0).truncate().child(label) : label)
  .when(o.count !== undefined, (el) => el.child(div().flex_none().text_color(t.dim).child(String(o.count))));

// `o.look`: "main" (the one thing to do here), "good", "bad" or none; `o.ready` false fades it, and
// it then does nothing, unless `o.says`: its action tells what is missing.
export function button(t, id, label, action, o = {}) {
  const ready = o.ready !== false, main = o.look === "main";
  return h_flex().id(id).h(30).px(16).gap(7).flex_none().items_center().rounded(7).text_size(12.5).font_medium()
    .when(main, (el) => el.bg(t.solid).text_color(t.solid_foreground).when(ready, (el) => el.hover((s) => s.opacity(0.88))))
    .when(!main, (el) => el.border_1().border_color(o.look === "bad" ? t.blocked : t.border).text_color({ good: t.ansi2, bad: t.blocked }[o.look] ?? t.foreground).when(ready, (el) => el.hover((s) => s.bg(t.hover))))
    .when(!ready, (el) => el.opacity(0.45)).when(ready, (el) => el.cursor_pointer()).when(Boolean(o.tip), (el) => el.tooltip(o.tip))
    .on_click(click((cx) => { if (ready || o.says) action(cx); })).when(Boolean(o.icon), (el) => el.child(svg(o.icon).size(13).flex_none())).child(label);
}

// --- fields ---

const framed = (t, el, on) => el.border_1().border_color(on ? t.accent : t.input).bg(t.background).text_color(t.foreground);
export const search = (t, state, on) => framed(t, Input.new(state).h(30).w_full().px(10).rounded(7).text_size(12.5), on);
export const input = (t, state, on) => framed(t, Input.new(state).h(32).w_full().px(11).rounded(7).text_size(13), on);
export const area = (t, state, on) => framed(t, Textarea.new(state).w_full().px(11).py(8).rounded(8).text_size(13), on);
export const label = (t, text) => div().text_size(11.5).text_color(t.muted).child(text);

// What opens a list: small among the filters, `tall` beside a button.
export const select = (t, id, text, on, action, o = {}) => h_flex().id(id).h(o.tall ? 30 : 24).min_w(0).px(o.tall ? 9 : 8).gap(o.tall ? 8 : 6).items_center().rounded(o.tall ? 7 : 6).border_1().border_color(on ? t.accent : t.border)
  .cursor_pointer().text_size(o.tall ? 12 : 11.5).text_color(on || o.set ? t.foreground : t.muted).hover((s) => s.bg(t.hover)).when(Boolean(o.tip), (el) => el.tooltip(o.tip)).on_click(click(action))
  .children(o.before ?? []).child(div().flex_1().min_w(0).truncate().child(text)).children(o.after ?? []).child(svg(CHROME("chevron-down")).size(11).flex_none().text_color(t.dim));

// The list it opens, and a line of it.
export const menu = (t, id, height) => v_flex().id(id).flex_none().h(height).overflow_y_scrollbar().p(4).rounded(8).border_1().border_color(t.border).bg(t.popover);
export const line = (t, id, on, action) => h_flex().id(id).h(28).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer().text_size(12).when(Boolean(on), (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click(click(action));

// --- the list on the left ---

export const left = (t) => v_flex().w("36%").min_w(320).flex_none().h_full().min_h(0).border_r(1).border_color(t.border);
export const filters = (t) => v_flex().flex_none().p(12).gap(8).border_b(1).border_color(t.border);
export const wrap = (kids) => h_flex().flex_wrap().gap(5).children(kids);
export const list = (id, scroll) => v_flex().id(id).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll).p(12).gap(7);
export const heading = (t, text, first) => div().flex_none().px(4).pt(first ? 0 : 8).text_size(11.5).font_medium().text_color(t.muted).child(text);
export const box = (t, id, on, action) => h_flex().id(id).flex_none().px(10).py(9).gap(10).items_start().rounded(8).cursor_pointer().border_1().border_color(on ? t.accent : t.border)
  .when(Boolean(on), (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).on_click(click(action));
export const name = (t, text, faded) => div().text_size(12.5).font_medium().text_color(faded ? t.muted : t.foreground).child(text);
export const under = (t, text) => div().truncate().text_size(11).text_color(t.dim).child(text);
export const aside = (t) => v_flex().flex_none().items_end().gap(3).text_size(11).text_color(t.dim);

// A label: a dot of its own color, or all of it in `color` when it asks for attention.
export const pill = (t, text, dot, color) => h_flex().h(18).max_w_full().px(6).gap(5).flex_none().items_center().rounded(9).border_1().border_color(color ?? t.border).text_size(10.5).text_color(color ?? t.muted)
  .when(Boolean(dot), (el) => el.child(div().size(6).rounded(3).flex_none().bg(dot))).child(div().min_w(0).truncate().child(text));
// The same without a frame, for a word among the pills.
export const flag = (t, text, color) => h_flex().h(18).flex_none().items_center().text_size(10.5).text_color(color ?? t.muted).child(text);

// --- the item on the right ---

export const detail = (id) => v_flex().id(id).flex_1().min_h(0).overflow_y_scrollbar().px(22).py(16).gap(14);
export const title = (text) => div().text_size(20).font_semibold().child(text);
export const card = (t, name, value, note, color = t.foreground) => v_flex().flex_1().min_w(0).px(12).py(9).gap(3).rounded(8).border_1().border_color(t.border).bg(t.background)
  .child(div().text_size(10.5).text_color(t.dim).child(name)).child(div().truncate().text_size(15).font_semibold().text_color(color).child(value)).child(div().truncate().text_size(11).text_color(t.muted).child(note));
export const section = (t, title, ...kids) => v_flex().flex_none().w_full().gap(8).child(div().pb(5).border_b(1).border_color(t.border).text_size(12).font_semibold().text_color(t.muted).child(title)).children(kids);
// Something that opens elsewhere, and one comment.
export const link = (t, id, name, note, path, action) => h_flex().id(id).flex_none().px(12).py(8).gap(10).items_center().rounded(8).border_1().border_color(t.border).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click(action))
  .child(v_flex().flex_1().min_w(0).gap(2).child(div().truncate().text_size(12.5).child(name)).child(div().truncate().text_size(11).text_color(t.dim).child(note))).child(svg(path).size(13).flex_none().text_color(t.muted));
export const comment = (t) => v_flex().flex_none().w_full().p(12).gap(6).rounded(8).border_1().border_color(t.border);
export const composer = (t) => v_flex().flex_none().px(22).py(12).gap(8).border_t(1).border_color(t.border);
export const says = (t, problem, idle) => div().flex_1().min_w(0).truncate().text_size(11.5).text_color(problem ? t.blocked : t.dim).child(problem ? retell(problem) : idle);

// --- workers ---

export const mark = (t, p) => (!p?.icon ? svg(CHROME("terminal")).size(14).flex_none().text_color(t.muted)
  : p.tint ? svg(p.icon).size(14).flex_none().text_color(t.foreground) : image(p.icon).size(14).flex_none());
export const dot = (t, status) => (status ? [div().size(6).rounded(3).flex_none().bg(t[status] ?? t.dim)] : []);
// The worker chosen, `idle` while there is none, and a line of the list of them.
export const target = (t, id, to, idle, action) => select(t, id, to ? called(to.name) : idle, false, action, { tall: true, set: Boolean(to), tip: tr("Pilih buruh"), before: to ? [mark(t, to.program)] : [], after: dot(t, to?.status) }).w(300);
export const worker = (t, id, w, on, action, hint = w.hint) => line(t, id, on, action).child(mark(t, w.program)).child(div().flex_1().min_w(0).truncate().child(called(w.name)))
  .child(div().flex_none().max_w(320).truncate().text_size(11).text_color(t.dim).child(hint)).children(dot(t, w.status));

// Whom the box under an item is for, and what happened before.
export const toward = (t, text, before) => [div().flex_none().max_w("50%").truncate().text_size(12).font_medium().child(text), div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(before)];

// --- nothing to show ---

export const loading = (t, text) => h_flex().flex_none().gap(8).items_center().text_size(12.5).text_color(t.dim).child(svg(CHROME("spinner")).size(14).flex_none().spin(900)).child(text);
// Where the item would be, while none is chosen.
export const blank = (child) => div().flex_1().min_h(0).px(22).py(16).child(child);
export const none = (t, text) => div().flex_none().text_size(12.5).text_color(t.dim).child(text);
export const wrong = (t, text) => div().flex_none().text_size(12.5).text_color(t.blocked).child(retell(text));
export const failed = (t, text, again) => v_flex().flex_none().p(12).gap(10).items_start().rounded(8).border_1().border_color(t.border).child(wrong(t, text)).child(again);

// --- one of a few, side by side ---

// `choices`: [value, its word, { icon, color, count, tip }]. With counts: two lines, the number on top.
export const segments = (t, id, choices, now, set) => h_flex().w_full().flex_none().p(2).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
  .children(choices.map(([value, word, o]) => {
    const on = value === now, tall = o.count !== undefined, picture = svg(o.icon ?? CHROME("layers")).size(12).flex_none().text_color(on || o.count ? o.color : t.dim);
    const name = div().min_w(0).truncate().text_size(tall ? 10.5 : 12).text_color(on ? t.foreground : t.muted).child(word);
    return v_flex().id(`${id}-${value}`).flex_1().min_w(0).h(tall ? 42 : 28).px(2).gap(1).items_center().justify_center().rounded(6).cursor_pointer().overflow_hidden()
      .when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover))).when(Boolean(o.tip), (el) => el.tooltip(o.tip)).on_click(click((cx) => set(value, cx)))
      .when(tall, (el) => el.child(h_flex().gap(5).items_center().child(picture).child(div().text_size(14).font_semibold().text_color(on ? t.foreground : t.muted).child(String(o.count)))).child(name))
      .when(!tall, (el) => el.child(h_flex().max_w_full().min_w(0).gap(6).items_center().child(picture).child(name)));
  }));
