// A coordinator's form: a new one, or one there is. Its name, its picture and which AI runs it; for one there is
// also a new session, handing its workers to another, and deleting it. workers.py checks every step again.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { closeOverlay, notify, props, run } from "herdr";
import { cache, roster, tracker, say, choose, installed, tint, AGENTS, ICONS } from "./data.js";
import { chip, crest, primary } from "./parts.js";
import { tr, retell } from "./i18n.js";

export function setup(view, cx) {
  view.id = props()?.id ?? null;
  view.name = InputState.new({ placeholder: tr("Nama mandor, mis. Pemasaran") });
  view.name.on("change", (_e, cx) => cx.notify());
  view.name.on("submit", (_e, cx) => save(view, cx));
  view.name.focus();
  cx.spawn(async (cx) => {
    try { view.have = await installed(); } catch (e) { view.problem = say(e); view.have = []; }
    if (view.pick && !view.pick.agent) view.pick.agent = view.have[0] ?? null;
    cx.notify();
  });
}

// Asks before a conversation is left behind: only one that was ever opened has one.
const leaves = (view, c) => Boolean(c?.terminal) && (view.pick.agent !== c.agent || view.pick.fresh);

function act(view, cx, work) {
  if (view.busy) return;
  view.busy = true;
  view.problem = "";
  cx.notify();
  cx.spawn(async (cx) => {
    try { await work(cx); } catch (e) { view.problem = say(e); }
    view.busy = false;
    cx.notify();
  });
}
const shut = () => closeOverlay(props().overlay);

function save(view, cx) {
  const c = view.id ? roster().bosses.find((x) => x.id === view.id) : null, p = view.pick, name = view.name.value().trim();
  if (!name || !p?.agent) return;
  act(view, cx, async () => {
    if (!c) {
      const id = await tracker("coordinator-add", `--name=${name}`, "--agent", p.agent, "--icon", p.icon);
      // It is there now, also when its session doesn't open: the sidebar opens it again.
      choose(id);
      shut();
      try { run("agent.focus", { terminal: await tracker("coordinator", id) }); }
      catch (e) { notify({ title: tr("{0} tidak terbuka", name), body: say(e), level: "error" }); }
      return;
    }
    const args = [], fresh = leaves(view, c);
    if (name !== c.name) args.push(`--name=${name}`);
    if (p.icon !== c.icon) args.push("--icon", p.icon);
    if (p.agent !== c.agent) args.push("--agent", p.agent);
    if (fresh) args.push("--fresh", ...(p.close ? ["--close-old"] : []));
    if (args.length) await tracker("coordinator-edit", c.id, ...args);
    if (fresh) notify({ title: tr("Sesi baru {0} dibuka", name), body: tr("Semua buruhnya tetap miliknya."), level: "success" });
    shut();
  });
}

export function boss(view, t, cx) {
  const { bosses } = roster(), c = view.id ? bosses.find((x) => x.id === view.id) : null, others = bosses.filter((x) => x.id !== view.id);
  if (!view.pick && (cache.state || !view.id)) {
    const last = Math.max(0, ...bosses.map((x) => Number(x.id.slice(1))));
    view.pick = { agent: c?.agent ?? view.have?.[0] ?? null, icon: c?.icon ?? ICONS[last % ICONS.length], fresh: false, close: false };
    if (c) view.fill = c.name;
  }
  const p = view.pick, root = v_flex().id("wb-form").size_full().min_h(0).bg(t.surface).text_color(t.foreground).text_size(13).px(20).py(16).gap(12);
  if (!p) return root;
  // The field can't be filled while drawing; it gets its name with the first frame that knows it.
  if (view.fill !== undefined && !view.filled) { view.filled = true; cx.timer.after(0, (cx) => { view.name.set_value(view.fill); cx.notify(); }); }
  const label = (text) => div().flex_none().text_size(11.5).text_color(t.muted).child(text), note = (text, color = t.muted) => div().w_full().text_size(12).text_color(color).child(text);
  const pick = (key, value) => (_e, cx) => { p[key] = value; view.sure = false; cx.notify(); };
  const agents = [...new Set([...(c ? [c.agent] : []), ...(view.have ?? [])])], look = { id: c?.id ?? `c${Math.max(0, ...bosses.map((x) => Number(x.id.slice(1)))) + 1}` };
  const mine = c ? (cache.state?.workers ?? []).filter((w) => w.owner === c.id) : [], stored = mine.filter((w) => w.archived).length, fresh = leaves(view, c), ready = Boolean(view.name.value().trim() && p.agent && !view.busy);
  const danger = v_flex().flex_none().w_full().pt(12).gap(8).border_t(1).border_color(t.border).child(label(tr("Pindahkan atau hapus")));
  return root
    .child(h_flex().flex_none().gap(8).items_center().child(crest(t, { ...look, icon: p.icon }, 18)).child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(c ? tr("Atur {0}", c.name) : tr("Mandor baru"))))
    .child(v_flex().id("wb-body").flex_1().min_h(0).overflow_y_scrollbar().gap(12)
      .child(v_flex().flex_none().gap(5).child(label(tr("Nama"))).child(Input.new(view.name).h(34).w_full().px(11).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground)))
      .child(v_flex().flex_none().gap(5).child(label(tr("Ikon"))).child(h_flex().flex_wrap().gap(6).children(ICONS.map((id) => h_flex().id(`wb-i-${id}`).size(34).flex_none().items_center().justify_center().rounded(8).cursor_pointer().border_1().border_color(p.icon === id ? t.accent : t.border)
        .when(p.icon === id, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).accessibility_label(id).on_click(pick("icon", id)).child(svg(`mods/workers/icons/${id}.svg`).size(16).text_color(p.icon === id ? t[tint(look.id)] : t.muted))))))
      .child(v_flex().flex_none().gap(5).child(label(tr("AI yang menjalankannya"))).child(h_flex().flex_wrap().gap(6).children(agents.map((id) => chip(t, `wb-a-${id}`, AGENTS[id], pick("agent", id), { on: p.agent === id }))))
        .when(!agents.length, (el) => el.child(note(view.have ? tr("Tidak ada AI yang terpasang.") : tr("Mencari AI yang terpasang…"), t.dim))))
      .when(!c, (el) => el.child(note(tr("Mandor hanya mengurus buruh yang ia tugaskan sendiri."))))
      .when(Boolean(c?.terminal), (el) => el.child(h_flex().flex_none().flex_wrap().gap(6)
        .child(chip(t, "wb-fresh", p.agent !== c.agent || p.fresh ? tr("Sesi baru: ya") : tr("Sesi baru: tidak"), pick("fresh", !p.fresh), { on: p.fresh || p.agent !== c.agent, tip: tr("Mengganti mandor ini dengan percakapan baru; buruhnya ikut") }))
        .when(fresh, (el) => el.child(chip(t, "wb-close", p.close ? tr("Tutup sesi lama: ya") : tr("Tutup sesi lama: tidak"), pick("close", !p.close), { on: p.close, color: p.close ? t.blocked : undefined })))))
      .when(fresh, (el) => el.child(v_flex().flex_none().w_full().px(11).py(9).gap(4).rounded(8).border_1().border_color(t.working)
        .child(note(p.agent !== c.agent ? tr("Percakapan lama tidak bisa pindah ke {0}. Sesi baru dibuka tanpa isi percakapan itu.", AGENTS[p.agent]) : tr("Sesi baru dibuka tanpa isi percakapan yang lama."), t.foreground))
        .child(note(tr("{0} buruh ikut ke sesi baru.", mine.length)))
        .child(note(p.close ? tr("Sesi lama ditutup. Pekerjaan yang sedang berjalan di sana berhenti.") : tr("Sesi lama tetap terbuka di tab-nya, tetapi hanya bisa membaca."), p.close ? t.blocked : t.muted))))
      .when(Boolean(c), (el) => el.child(!others.length ? danger.child(note(tr("Ini mandor terakhir, jadi tidak bisa dihapus."), t.dim)) : danger
        .when(mine.length > 0, (el) => el.child(note(stored ? tr("Masih punya {0} buruh, {1} di antaranya diarsipkan. Pindahkan semuanya dulu ke:", mine.length, stored) : tr("Masih punya {0} buruh. Pindahkan semuanya dulu ke:", mine.length)))
          .child(h_flex().flex_wrap().gap(6).children(others.map((x) => chip(t, `wb-m-${x.id}`, x.name, (_e, cx) => act(view, cx, () => tracker("coordinator-move", c.id, x.id)), { path: `mods/workers/icons/${x.icon}.svg` })))))
        .when(!mine.length, (el) => el.child(h_flex().gap(8).items_center().child(chip(t, "wb-delete", view.sure ? tr("Yakin hapus {0}?", c.name) : tr("Hapus mandor ini"), (_e, cx) => {
          if (!view.sure) { view.sure = true; return cx.notify(); }
          act(view, cx, async () => { await tracker("coordinator-delete", c.id); choose(others[0].id); shut(); });
        }, { color: t.blocked })).child(div().flex_1().min_w(0).text_size(11.5).text_color(t.dim).child(tr("Tab-nya tetap terbuka."))))))))
    .child(h_flex().flex_none().gap(8).items_center().child(primary(t, "wb-save", view.busy ? tr("Sebentar…") : !c ? tr("Buat dan buka") : fresh ? tr("Simpan dan buka sesi baru") : tr("Simpan"), ready, (_e, cx) => save(view, cx), "↩")).child(chip(t, "wb-cancel", tr("Batal"), shut))
      .child(div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(retell(view.problem ?? ""))));
}
