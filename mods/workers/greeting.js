// The card on top of COORDINATOR's view: a greeting by this computer's clock and the date, over a
// small town in the time of day and, once the person has picked a city, its weather.
//
// Shared state `greeting`: { name, city: { name, lat, lon } | null }, both filled in on the card.
// Weather comes from Open-Meteo (no key). Only the city as typed goes out to find it, and after that
// its coordinates to one decimal (about 10 km). No city: no request at all. Never guess either one.
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { shared, setShared, window } from "herdr";
import { CHROME, chip, primary } from "./parts.js";
import { SKIES } from "./skies.js";
import { calmly } from "./busy.js";
import { tr, mark, lang } from "./i18n.js";

const FIND = "https://geocoding-api.open-meteo.com/v1/search", NOW = "https://api.open-meteo.com/v1/forecast";
const KEEP = 30 * 60000, AGAIN = 10 * 60000, PATIENCE = 15000;
const DAYS = { id: ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"], en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] };
const MONTHS = { id: ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"], en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] };
const HELLO = { morning: mark("Selamat pagi"), noon: mark("Selamat siang"), evening: mark("Selamat sore"), night: mark("Selamat malam") };
const PICTURE = { width: 320, height: 84 };

const clock = () => new Date();
export const timeOf = (hour) => (hour >= 4 && hour < 11 ? "morning" : hour >= 11 && hour < 15 ? "noon" : hour >= 15 && hour < 18 ? "evening" : "night");
// WMO weather codes: the scene, and its word. Snow and fog have no scene of their own.
export function weatherOf(code) {
  if (code >= 95) return ["storm", tr("Badai")];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ["cloudy", tr("Salju")];
  if (code >= 51) return ["rain", tr("Hujan")];
  if (code >= 45) return ["cloudy", tr("Kabut")];
  return code >= 2 ? ["cloudy", tr("Berawan")] : ["clear", tr("Cerah")];
}

const kept = () => shared("greeting") ?? {};
const keep = (change) => setShared("greeting", { ...kept(), ...change });
const keyOf = (city) => `${city.lat},${city.lon}`;
const round = (n) => Math.round(n * 10) / 10;

// The weather last fetched, while it is about this city and no older than half an hour and a bit
// (the bit: the next request is on its way).
function weather() {
  const { city } = kept(), w = shared("greeting.weather");
  return city && w?.key === keyOf(city) && Date.now() - w.at < KEEP + 2 * PATIENCE ? w : null;
}

async function ask(cx, url) {
  const late = cx.sleep(PATIENCE).then(() => { throw new Error("late"); });
  const answer = fetch(url).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
  return await Promise.race([answer, late]);
}

// Called while drawing, when the panel is on the screen. A failure shows nothing: the picture goes
// back to the time of day, and the next try is ten minutes later.
const last = { key: "", at: 0, busy: false };
export function refresh(cx) {
  const { city } = kept();
  if (!city || last.busy) return;
  const key = keyOf(city), w = shared("greeting.weather");
  if (w?.key === key && Date.now() - w.at < KEEP) return;
  if (last.key === key && Date.now() - last.at < AGAIN) return;
  Object.assign(last, { key, at: Date.now(), busy: true });
  cx.timer.after(0, (cx) => cx.spawn(async (cx) => {
    try {
      const now = (await ask(cx, `${NOW}?latitude=${city.lat}&longitude=${city.lon}&current=weather_code,temperature_2m`)).current;
      if (Number.isFinite(now?.weather_code)) {
        const at = Date.now();
        last.at = 0;
        setShared("greeting.weather", { key, at, code: now.weather_code, degrees: Number.isFinite(now.temperature_2m) ? Math.round(now.temperature_2m) : null });
      }
    } catch { /* The time of day is enough. */ } finally { last.busy = false; }
    cx.notify();
  }));
}

// --- the small settings under the card ---

function toggle(view, cx) {
  if (view.greet) return done(view, cx);
  const name = InputState.new({ placeholder: tr("Kosongkan untuk sapaan tanpa nama") }), city = InputState.new({ placeholder: tr("Nama kota…  (↩ cari)") });
  name.set_value(kept().name ?? "");
  name.on("submit", (_e, cx) => done(view, cx));
  city.on("change", (_e, cx) => cx.notify());
  city.on("submit", (_e, cx) => search(view, cx));
  view.greet = { name, city, found: null, note: "" };
  cx.notify();
}
function done(view, cx) {
  const name = view.greet.name.value().replace(/\s+/g, " ").trim().slice(0, 40);
  if (name !== (kept().name ?? "")) keep({ name });
  view.greet = null;
  cx.notify();
}
function search(view, cx) {
  const g = view.greet, q = g.city.value().trim();
  if (!q || g.busy) return;
  g.busy = true;
  g.found = null;
  g.note = "";
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const list = ((await ask(cx, `${FIND}?name=${encodeURIComponent(q)}`)).results ?? []).filter((c) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude));
      g.found = list.slice(0, 5);
      if (!list.length) g.note = tr("Kota tidak ditemukan.");
    } catch { g.note = tr("Pencarian kota gagal. Coba lagi nanti."); }
    g.busy = false;
    cx.notify();
  });
}
function pick(view, c, cx) {
  keep({ city: { name: c.name, lat: round(c.latitude), lon: round(c.longitude) } });
  view.greet.found = null;
  view.greet.city.set_value("");
  cx.notify();
}

function settings(view, t) {
  const g = view.greet, { city } = kept();
  const label = (text) => div().text_size(11).text_color(t.muted).child(text);
  const field = (state) => Input.new(state).flex_1().min_w(0).h(28).px(8).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground);
  return v_flex().w_full().p(10).gap(7).rounded(8).border_1().border_color(t.border).bg(t.surface)
    .child(label(tr("Nama panggilan"))).child(h_flex().w_full().child(field(g.name)))
    .child(label(tr("Kota untuk cuaca")))
    .when(Boolean(city), (el) => el.child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).truncate().text_size(12.5).child(city?.name ?? ""))
      .child(chip(t, "wg-drop", tr("Hapus"), (_e, cx) => { keep({ city: null }); setShared("greeting.weather", null); cx.notify(); }))))
    .child(h_flex().w_full().gap(6).items_center().child(field(g.city)).child(chip(t, "wg-find", g.busy ? tr("Mencari…") : tr("Cari"), (_e, cx) => search(view, cx))))
    .children((g.found ?? []).map((c, i) => h_flex().id(`wg-c-${i}`).w_full().px(8).py(5).rounded(6).cursor_pointer().bg(t.raised).hover((s) => s.bg(t.hover)).on_click((_e, cx) => pick(view, c, cx))
      .child(div().min_w(0).truncate().text_size(12).child([c.name, c.admin1, c.country].filter((x, i, all) => x && all.indexOf(x) === i).join(", ")))))
    .when(Boolean(g.note), (el) => el.child(label(g.note)))
    .child(div().text_size(11).text_color(t.dim).child(tr("Pencarian mengirim nama kota ke Open-Meteo; cuacanya diminta dengan koordinat kota yang dibulatkan. Tanpa kota, tidak ada yang dikirim.")))
    .child(h_flex().justify_end().child(primary(t, "wg-done", tr("Selesai"), true, (_e, cx) => done(view, cx))));
}

// The town, in layers from art/make.py, and what moves in it: clouds, a car, the sun's or the stars' glow, windows,
// rain and lightning. All of it Herdr's own motion, only while the panel is drawn and the person is in this window.
const RAIN = { size: 800, x: -71, y: -60 }; // make.py's RING and HUB
export function town(time, scene, still = calmly() || window()?.active === false) {
  const wet = scene === "rain" || scene === "storm", dark = time === "night" || time === "evening" || scene !== "clear", key = `${time}-${scene}`;
  const layer = (part) => image(`mods/workers/art/${part}.svg`).absolute().left(0).top(0).w(PICTURE.width).h(PICTURE.height);
  const move = (el, side, from, to, period) => (still ? el : el.loop(side, { from, to, period }));
  return div().absolute().right(0).bottom(0).w(PICTURE.width).h(PICTURE.height).overflow_hidden().rounded(8)
    .child(layer(`${key}-back`).rounded(8))
    .when(!wet, (el) => el.child(move(layer(`${key}-glow`), "opacity", .35, 1, 4200)))
    .when(dark && !still, (el) => el.child(move(layer(`${key}-blink`), "opacity", -20, 20, 13000)))
    .when(!still, (el) => el.child(move(move(layer(`${key}-car`), "left", 0, 39, 15000), "top", 0, 22.5, 15000)))
    .child(layer(`${key}-front`))
    .when(wet, (el) => el.child(((r) => (still ? r : r.spin(scene === "storm" ? 28000 : 42000)))(svg(`mods/workers/art/${scene}.svg`).absolute().left(RAIN.x - RAIN.size / 2).top(RAIN.y - RAIN.size / 2).size(RAIN.size).text_color("#cfe2ff"))))
    .when(scene === "storm", (el) => el.child(move(layer("bolt"), "opacity", -60, .9, 9000)))
    .child(move(layer(`${key}-clouds`), "left", -5, 6, 11000));
}

export function greeting(view, t) {
  const now = clock(), time = timeOf(now.getHours()), { name, city } = kept(), w = weather(), [scene, word] = w ? weatherOf(w.code) : ["clear", ""];
  const say = lang(), hello = tr(HELLO[time]);
  const date = `${DAYS[say][now.getDay()]}, ${now.getDate()} ${MONTHS[say][now.getMonth()]} ${now.getFullYear()}`;
  return v_flex().flex_none().w_full().gap(6)
    .child(div().relative().w_full().min_h(PICTURE.height).overflow_hidden().rounded(8).bg(SKIES[`${time}-${scene}`])
      .child(town(time, scene))
      // The colors here are the picture's, not the theme's: the card looks the same on dark and light.
      .child(v_flex().w_full().min_h(PICTURE.height).justify_center().pl(12).pr(100).py(8).gap(3).text_color("#ffffff")
        .child(div().text_size(14.5).line_height(1.25).font_semibold().child(name ? `${hello}, ${name}` : hello))
        .child(div().truncate().text_size(11.5).line_height(1.3).child(date))
        .when(Boolean(w), (el) => el.child(div().truncate().text_size(11.5).line_height(1.3).child([word, w?.degrees == null ? "" : `${w.degrees}°C`, city?.name].filter(Boolean).join(" · ")))))
      .child(h_flex().id("wg-set").absolute().top(5).right(5).size(20).items_center().justify_center().rounded(5).cursor_pointer().bg("#00000055").hover((s) => s.bg("#00000099"))
        .tooltip(tr("Atur nama dan kota")).accessibility_label(tr("Atur nama dan kota")).on_click((_e, cx) => toggle(view, cx))
        .child(svg(CHROME(view.greet ? "x" : "settings")).size(12).text_color("#ffffff"))))
    .when(Boolean(view.greet), (el) => el.child(settings(view, t)));
}
