// Under the sidebar's lists: this computer's time over a random saying, a pomodoro (work and break in turns) or a stopwatch, on a
// seven-segment display. The heading says which, and folds it.
//
// Its height is that of its block in the layout ("clock"), which Herdr keeps over a restart: the top edge drags it, the
// figures grow with it, and 30 is folded. Not the layout's own divider: beside a folded Spaces that has nothing to give. What runs is in shared state `clock` (timer.js), as moments, so it goes on while another one is shown,
// folded, or the app is closed. There is one timer at most: until the next minute or second that shows, and only
// while someone can see it; else until a running pomodoro is over, which is told wherever the person is.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layout, run, theme, window, checking, shared, setShared, notify, playSound, settings } from "herdr";
import * as T from "./timer.js";
import { quote } from "./quotes.js";
import { tr, lang } from "./i18n.js";

const ID = "clock", HEAD = 30, OPEN = 104, RAIL = 46, KEY = "clock", LEAST = 84, REST = 66; // REST: all but the figures
const MODES = [["clock", "mods/workspace-chrome/clock.svg"], ["pomodoro", "mods/clock/tomato.svg"], ["stopwatch", "mods/clock/stopwatch.svg"]];
const DAYS = { id: ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"], en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] };
const MONTHS = { id: ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"], en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] };
// Which of the segments a to g each digit lights.
const DIGITS = ["abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abcdfg"];

const find = (n, id) => (n?.id === id ? n : (n?.children ?? []).reduce((hit, c) => hit ?? find(c, id), null));
const two = (n) => String(n).padStart(2, "0");

// The size of the figures, as a share of 21 x 38: what the height leaves, unless the sidebar is too narrow for it.
const wide = (parts, side) => (side - 28) / (parts > 2 ? 152 : 114);
export const scale = (px, side, parts) => Math.max(.4, Math.min((px - REST) / 38, wide(parts, side)));
// The height a drag gives: folded when it gets too low, never more than the figures can fill.
export const pulled = (px, side) => (px < (HEAD + LEAST) / 2 ? HEAD : Math.round(Math.min(Math.max(LEAST, px), Math.max(OPEN, REST + 38 * wide(2, side)))));

function digit(t, n, w, h, color) {
  const b = Math.max(1.5, h * .08), half = (h - 3 * b) / 2, lit = DIGITS[n], bar = w - 2 * b;
  const at = { a: [b, 0, bar, b], g: [b, half + b, bar, b], d: [b, h - b, bar, b], f: [0, b, b, half], b: [w - b, b, b, half], e: [0, half + 2 * b, b, half], c: [w - b, half + 2 * b, b, half] };
  return div().relative().flex_none().w(w).h(h).children(Object.entries(at).map(([s, [x, y, ww, hh]]) =>
    div().absolute().left(x).top(y).w(ww).h(hh).rounded(b / 2).bg(lit.includes(s) ? color : `${t.foreground.slice(0, 7)}12`)));
}

const at = (ms) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const state = () => T.clean(shared(KEY));
const keep = (change) => setShared(KEY, { ...state(), ...change });

// A pomodoro that ran out goes on to its other half, once: whoever comes first writes it.
function turn() {
  const { pomo } = state(), then = T.over(pomo, Date.now());
  if (!then) return;
  keep({ pomo: then });
  const minutes = T.length(then) / 60000, rest = then.phase === "break";
  notify({ title: rest ? tr("Waktu kerja selesai") : tr("Istirahat selesai"), level: "success", timeout: 15000,
    body: then.until ? (rest ? tr("Istirahat {0} menit dimulai.", minutes) : tr("Kerja {0} menit dimulai.", minutes)) : rest ? tr("Istirahat {0} menit siap dimulai.", minutes) : tr("Kerja {0} menit siap dimulai.", minutes) });
  if (settings()?.sounds?.enabled !== false) playSound("done");
}

export default class Clock extends View {
  // Waits until `due`, once. A wait that is already right stays; 0 is none.
  wait(cx, due) {
    if (due === this.due) return;
    this.task?.cancel();
    this.due = due;
    this.task = due ? cx.timer.after(Math.max(0, due - Date.now()) + 15, (cx) => { this.due = 0; this.task = null; turn(); cx.notify(); }) : null;
  }

  // When what is shown changes next, and when the pomodoro is over: the first of the two.
  soonest(s, seen, now) {
    const { pomo, watch } = s, ends = [pomo.until];
    if (seen && s.mode === "clock") ends.push((Math.floor(now / 60000) + 1) * 60000);
    if (seen && s.mode === "pomodoro" && pomo.until) ends.push(pomo.until - (Math.ceil((pomo.until - now) / 1000) - 1) * 1000);
    if (seen && s.mode === "stopwatch" && watch.since) { const from = watch.since - watch.base; ends.push(from + (Math.floor((now - from) / 1000) + 1) * 1000); }
    return Math.min(...ends.filter(Boolean).concat(Infinity));
  }

  // Dragging the top edge, which looks like the layout's dividers: a line of 1, in the accent color under the pointer.
  // The pointer is in window pixels, the layout in its own.
  edge(t, height, side) {
    const set = (px) => { if (px !== find(layout(), ID)?.size?.px) run("layout.resize", { id: ID, px }); };
    const stop = (cx) => { this.drag = null; cx.notify(); };
    return div().id("ck-edge").absolute().left(0).right(0).top(0).h(7).cursor_row_resize()
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.drag = { y: e.position.y, from: height }; if (height > HEAD + 6) localStorage.setItem("height", String(height)); cx.notify(); })
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") return stop(cx);
        set(pulled(this.drag.from + (this.drag.y - e.position.y) / (settings()?.zoom ?? 1), side));
      })
      .on_window_mouse_up("left", (_e, cx) => { if (this.drag) stop(cx); })
      .border_t(1).border_color(this.drag ? t.accent : t.border).hover((s) => s.border_color(t.accent));
  }

  render(cx) {
    const t = theme(), tree = layout(), block = find(tree, ID), side = find(tree, "sidebar")?.size?.px ?? 268, rail = side < 160, height = block?.size?.px ?? OPEN;
    const shut = height <= HEAD + 6, seen = !shut && window()?.visible !== false, s = state(), { mode, pomo, watch } = s, ms = Date.now();
    if (!checking()) { const due = this.soonest(s, seen, ms); this.wait(cx, due === Infinity ? 0 : due); }
    const now = new Date(ms), say = lang(), date = `${DAYS[say][now.getDay()]}, ${now.getDate()} ${MONTHS[say][now.getMonth()]} ${now.getFullYear()}`;
    const rest = pomo.phase === "break", runs = mode === "pomodoro" ? pomo.until > 0 : mode === "stopwatch" ? watch.since > 0 : true;
    const title = mode === "clock" ? tr("Jam") : mode === "stopwatch" ? tr("Stopwatch") : rest ? tr("Pomodoro · Istirahat") : tr("Pomodoro · Kerja");
    const total = mode === "pomodoro" ? Math.ceil(T.left(pomo, ms) / 1000) : Math.floor(T.passed(watch, ms) / 1000), hours = Math.floor(total / 3600);
    const parts = mode === "clock" ? [two(now.getHours()), two(now.getMinutes())] : [...(hours ? [String(hours)] : []), two(Math.floor(total / 60) % 60), two(total % 60)];
    const fresh = mode === "pomodoro" ? pomo.left === T.length(pomo) : watch.base === 0;
    const full = mode === "clock" ? t.accent : mode === "pomodoro" ? (rest ? t.ansi2 : t.ansi1) : t.ansi3, color = runs || fresh ? full : `${full.slice(0, 7)}80`;
    // Folded nothing counts, so what it says then holds still: when it ends, or since when it runs.
    const word = mode === "clock" ? "" : runs ? (mode === "pomodoro" ? tr("selesai {0}", at(pomo.until)) : tr("sejak {0}", at(watch.since - watch.base))) : fresh ? "" : tr("dijeda");
    const fold = () => {
      if (!shut) localStorage.setItem("height", String(height));
      run("layout.resize", { id: ID, px: shut ? Math.max(LEAST, Number(localStorage.getItem("height")) || OPEN) : HEAD });
    };
    const tip = shut ? tr("Buka") : tr("Lipat"), arrow = svg(`mods/workspace-chrome/chevron-${shut ? "right" : "down"}.svg`).size(11).flex_none();
    const root = v_flex().relative().size_full().min_h(0).overflow_hidden().pt(1).text_color(t.foreground);
    // The narrow sidebar has only room for the figures.
    if (rail) return root.child(div().absolute().left(0).right(0).top(0).h(1).bg(t.border)).child(v_flex().id("ck-rail").w_full().h(shut ? HEAD : RAIL).items_center().justify_center().cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`${title}${word ? ` · ${word}` : mode === "clock" && !shut ? ` · ${date}` : ""} · ${tip}`).accessibility_label(tip).on_click(fold)
      .map((el) => (shut ? el.text_color(t.dim).child(arrow) : el.text_size(parts.length > 2 ? 11 : 13).line_height(1.15).font_semibold().text_color(color).children(parts))));
    const button = (id, icon, tip, click, on) => h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(6).cursor_pointer().text_color(on ? t.foreground : t.dim).when(Boolean(on), (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).accessibility_label(tip).on_click(click).child(svg(icon).size(13));
    const going = { pomodoro: pomo.until > 0, stopwatch: watch.since > 0 }, names = { clock: tr("Jam"), pomodoro: tr("Pomodoro"), stopwatch: tr("Stopwatch") };
    const dot = () => div().size(3.5 * k).rounded(1).bg(color), k = scale(height, side, parts.length), w = 21 * k, h = 38 * k;
    const figures = parts.flatMap((p, i) => [...(i ? [v_flex().h(h).px(k).justify_center().gap(9 * k).child(dot()).child(dot())] : []), ...[...p].map((n) => digit(t, Number(n), w, h, color))]);
    const act = (change) => () => keep(change(Date.now()));
    const [work, pause] = T.PLANS[pomo.plan];
    const controls = mode === "pomodoro" ? [
      button("ck-go", `mods/clock/${runs ? "pause" : "play"}.svg`, runs ? tr("Jeda") : tr("Mulai"), act((now) => ({ pomo: T.toggle(state().pomo, now) })), true),
      button("ck-again", "mods/clock/reset.svg", tr("Ulang dari awal"), act(() => ({ pomo: { ...T.again(state().pomo), phase: "work", left: work * 60000, done: 0 } }))),
      button("ck-skip", "mods/clock/skip.svg", rest ? tr("Lewati ke kerja") : tr("Lewati ke istirahat"), act((now) => ({ pomo: T.next(state().pomo, now) }))),
      h_flex().id("ck-plan").h(22).px(6).flex_none().items_center().rounded(6).cursor_pointer().text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover)).tooltip(tr("Kerja {0} menit, istirahat {1} menit. Klik untuk mengganti; hitungannya mulai dari awal.", work, pause)).on_click(act(() => ({ pomo: T.plan(state().pomo) }))).child(`${work}/${pause}`),
      ...(pomo.done ? [div().flex_none().text_size(11).text_color(t.dim).child(tr("{0} selesai", pomo.done))] : []),
    ] : [
      button("ck-go", `mods/clock/${runs ? "pause" : "play"}.svg`, runs ? tr("Jeda") : tr("Mulai"), act((now) => ({ watch: T.press(state().watch, now) })), true),
      button("ck-again", "mods/clock/reset.svg", tr("Ulang dari awal"), act(() => ({ watch: { base: 0, since: 0 } }))),
    ];
    return root
      .child(h_flex().h(HEAD - 1).flex_none().pl(16).pr(8).gap(2).items_center()
        .child(h_flex().id("ck-head").flex_1().min_w(0).h_full().gap(5).items_center().cursor_pointer().text_size(11.5).font_medium().text_color(t.dim).hover((s) => s.text_color(t.foreground)).tooltip(tip).accessibility_label(tip).on_click(fold)
          .child(arrow).child(div().min_w(0).truncate().child(title)).when(shut && Boolean(word), (el) => el.child(div().flex_none().text_size(10.5).text_color(runs ? full : t.dim).child(word))))
        .when(!shut, (el) => el.children(MODES.map(([id, icon]) => button(`ck-m-${id}`, icon, names[id], () => keep({ mode: id }), mode === id).relative()
          .when(Boolean(going[id]) && mode !== id, (el) => el.child(div().absolute().top(2).right(2).size(5).rounded(3).bg(id === "pomodoro" ? (rest ? t.ansi2 : t.ansi1) : t.ansi3)))))))
      .when(!shut, (el) => el.child(v_flex().flex_1().min_h(0).items_center().pt(3).pb(mode === "clock" ? 8 : 5)
        .child(h_flex().flex_1().min_h(0).gap(6 * k).items_center().children(figures))
        .child(mode === "clock" ? div().id("ck-quote").max_w_full().px(10).truncate().text_size(11.5).text_color(t.muted).tooltip(date).child(quote(say, Math.floor((side - 20) / 6.2))) : h_flex().gap(3).items_center().children(controls))))
      .child(this.edge(t, height, side));
  }
}
