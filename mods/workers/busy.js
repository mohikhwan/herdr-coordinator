// The robot of the BURUH figure: at work in one of five ways while a worker is active, else on a break.
//
// The way is picked once per session of work: from the first worker that gets active until all of them have
// stopped. An agent often stops for a moment between two turns, so a stop shorter than GRACE goes on with the
// same one. Kept in shared state `workers.scene`, so the panel opened again, or the app, shows the same.
// The pictures and what moves in them come from art/crew.py. The app moves them by itself, and only while they
// are drawn: no timer and no script of ours runs for it.
import { div, image } from "gpui-kit";
import { exec, shared, setShared } from "herdr";
import { SCENES, SIZE, SMOKE } from "./crew-art.js";

const KEY = "workers.scene", GRACE = 120000, WORK = Object.keys(SCENES).filter((s) => s !== "rest");
let now = null;

export function scene(active, cx) {
  now ??= shared(KEY) ?? { scene: null, on: false, at: 0 };
  let next = now;
  if (active && !(now.on && WORK.includes(now.scene))) {
    const same = WORK.includes(now.scene) && Date.now() - now.at < GRACE, others = WORK.filter((s) => s !== now.scene);
    next = { scene: same ? now.scene : others[Math.floor(Math.random() * others.length)], on: true, at: Date.now() };
  } else if (!active && now.on) next = { ...now, on: false, at: Date.now() };
  if (next !== now) { now = next; cx.timer.after(0, () => setShared(KEY, next)); }
  return active ? now.scene : "rest";
}

// Herdr has no setting for less motion, so this goes by the one of macOS. Asked now and then, by the panel.
const calm = { on: false, at: 0 };
export const calmly = () => calm.on;
export function askCalm(cx) {
  if (Date.now() - calm.at < 60000) return;
  calm.at = Date.now();
  cx.timer.after(0, (cx) => cx.spawn(async (cx) => {
    const was = calm.on;
    try { calm.on = (await exec("defaults", ["read", "com.apple.universalaccess", "reduceMotion"])).stdout.trim() === "1"; } catch { calm.on = false; }
    if (calm.on !== was) cx.notify();
  }));
}

const SHARP = 40, STILL = .7; // how fast a pose gives way to the next; the moment shown without motion
const between = ([a, b], v) => a + (b - a) * v;

export function robot(t, name, width, still = calm.on) {
  const { period, layers } = SCENES[name], k = width / SIZE[0], height = SIZE[1] * k;
  const picture = (i) => image(`mods/workers/art/crew-${name}-${i}.svg`).absolute().w(width).h(height);
  // Something that swings between two values, there and back in one period.
  const swing = (el, side, range, time) => (range[0] === range[1] ? el[side](range[0]) : still ? el[side](between(range, STILL)) : el[side](range[0]).loop(side === "w" ? "width" : side, { from: range[0], to: range[1], period: time }));
  const parts = layers.map((l, i) => {
    const time = period * (l.times ?? 1), [from, to] = l.show ?? [0, 1];
    if (still && !(from <= STILL && STILL < to)) return null;
    let el;
    if (l.clip) el = swing(div().absolute().right(0).top(0).h(height).overflow_hidden(), "w", l.clip.map((x) => x * k), time);
    else el = swing(swing(picture(i), "left", (l.left ?? [0, 0]).map((x) => x * k), time), "top", (l.top ?? [0, 0]).map((x) => x * k), time);
    if (l.clip) el = el.child(picture(i).right(0).top(0));
    if (still) return el;
    // There only in a part of the swing: an opacity that runs far past 0 and 1, so it changes at once.
    const only = (el, a, b) => div().absolute().left(0).top(0).w(width).h(height).child(el).loop("opacity", { from: a * SHARP + .5, to: b * SHARP + .5, period: time });
    if (from > 0) el = only(el, -from, 1 - from);
    if (to < 1) el = only(el, to, to - 1);
    return el;
  }).filter(Boolean);
  // The smoke: two puffs that rise in steps. A few redraws a second, where a loop would take thirty.
  const n = SMOKE.length, half = n / 2;
  const puffs = name !== "rest" ? [] : SMOKE.map(([x, y, r], i) => {
    const size = r * 2 * k, el = div().absolute().left((x - r) * k).top((y - r) * k).size(size).flex().items_center().justify_center().text_size(size * 1.6).line_height(1).text_color(t.muted).opacity(.85 - i * .11);
    return still ? el.child(i % half === 1 ? "●" : "") : el.frames(SMOKE.slice(0, half).map((_, f) => (i % half === f ? "●" : " ")), 480);
  });
  return div().relative().flex_none().w(width).h(height).children([...parts, ...puffs]);
}
