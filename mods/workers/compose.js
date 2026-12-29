// The form that hands a task to a new worker: project, agent, title, brief.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Textarea, TextareaState } from "gpui-base";
import { closeOverlay, props, notify } from "herdr";
import { cache, roster, selected, installed, tracker, say, tilde, choose, AGENTS } from "./data.js";
import { chip, crest, primary } from "./parts.js";
import { tr, retell } from "./i18n.js";

export function setup(view, cx) {
  const f = (cache.form ??= { project: null, agent: "claude", title: "", brief: "", worktree: false });
  f.owner = selected(); // the coordinator looked at now
  view.find = InputState.new({ placeholder: tr("Cari project…") });
  view.title = InputState.new({ value: f.title, placeholder: tr("Judul singkat, mis. Perbaiki login Google") });
  view.brief = TextareaState.new({ value: f.brief, placeholder: tr("Brief: tujuan, di mana melihat, apa yang tidak boleh berubah, cara memeriksa hasilnya…  (⌘↩ tugaskan)"), rows: 9 });
  view.find.on("change", (_e, cx) => cx.notify());
  view.title.on("change", (_e, cx) => { f.title = view.title.value(); cx.notify(); });
  view.brief.on("change", (_e, cx) => { f.brief = view.brief.value(); cx.notify(); });
  view.brief.on("submit", (e, cx) => { if (e?.secondary) assign(view, cx); });
  cx.spawn(async (cx) => {
    try {
      const [list, have] = await Promise.all([tracker("projects"), installed()]);
      view.projects = JSON.parse(list);
      view.have = have;
    } catch (e) { view.problem = say(e); view.projects = []; }
    cx.notify();
  });
}

// Workers at work in the chosen project's own folder.
const inside = (f) => (f.project ? roster().workers.filter((w) => w.status !== "complete" && w.folder === f.project && w.there) : []);
const ready = (view) => { const f = cache.form; return Boolean(f?.project && f.title.trim() && f.brief.trim() && !view.busy); };
function assign(view, cx) {
  if (!ready(view)) return;
  const f = cache.form;
  view.busy = true;
  view.problem = "";
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const id = await tracker("start", "--project", f.project, "--agent", f.agent, `--title=${f.title}`, `--brief=${f.brief}`, "--coordinator", f.owner, ...(f.worktree ? ["--worktree"] : inside(f).some((w) => w.of.id !== f.owner) ? ["--shared"] : []));
      cache.form = null;
      choose(id);
      notify({ title: tr("{0} ditugaskan", id), body: f.title, level: "success" });
      closeOverlay(props().overlay);
    } catch (e) { view.problem = say(e); }
    view.busy = false;
    cx.notify();
  });
}

export function compose(view, t) {
  const f = cache.form;
  if (!f || !view.find) return div().size_full().bg(t.surface);
  const q = view.find.value().trim().toLowerCase(), list = (view.projects ?? []).filter((p) => !q || `${p.group}/${p.name}`.toLowerCase().includes(q));
  const label = (text) => div().flex_none().text_size(11.5).text_color(t.muted).child(text), frame = (el) => el.w_full().rounded(8).border_1().border_color(t.input).bg(t.background).text_color(t.foreground);
  const { bosses } = roster(), busy = inside(f), foreign = busy.find((w) => w.of.id !== f.owner);
  if (!bosses.some((c) => c.id === f.owner)) f.owner = selected();
  return v_flex().size_full().min_h(0).bg(t.surface).text_color(t.foreground).text_size(13).px(20).py(16).gap(10)
    .child(div().flex_none().text_size(15).font_semibold().child(tr("Tugaskan buruh baru")))
    .when(bosses.length > 1, (el) => el.child(h_flex().flex_none().gap(6).items_center().flex_wrap().child(label(tr("Mandor")))
      .children(bosses.map((c) => chip(t, `wn-c-${c.id}`, h_flex().gap(5).items_center().child(crest(t, c, 12)).child(div().max_w(150).truncate().child(c.name)), (_e, cx) => { f.owner = c.id; cx.notify(); }, { on: f.owner === c.id, tip: c.name })))))
    .child(h_flex().flex_none().gap(8).items_center().child(label("Project")).child(div().flex_1().min_w(0).truncate().text_size(12).child(f.project ? tilde(f.project) : tr("belum dipilih"))).child(frame(Input.new(view.find).h(28).px(9).text_size(12)).w(190)))
    .child(h_flex().id("wn-projects").flex_none().h(112).overflow_y_scrollbar().flex_wrap().items_start().content_start().p(6).gap(5).rounded(8).border_1().border_color(t.border)
      .children(list.map((p) => chip(t, `wn-p-${p.folder}`, `${p.group} / ${p.name}`, (_e, cx) => { f.project = p.folder; cx.notify(); }, { on: f.project === p.folder, tip: tilde(p.folder) })))
      .when(!list.length, (el) => el.child(div().p(4).text_size(12).text_color(t.dim).child(view.projects ? tr("Tidak ada project yang cocok.") : tr("Mencari project…")))))
    .child(h_flex().flex_none().gap(6).items_center().child(label("Agent"))
      .children(Object.entries(AGENTS).filter(([id]) => !view.have || view.have.includes(id)).map(([id, name]) => chip(t, `wn-a-${id}`, name, (_e, cx) => { f.agent = id; cx.notify(); }, { on: f.agent === id }))).child(div().flex_1())
      .child(chip(t, "wn-tree", f.worktree ? tr("Worktree terpisah: ya") : tr("Worktree terpisah: tidak"), (_e, cx) => { f.worktree = !f.worktree; cx.notify(); }, { on: f.worktree, tip: tr("Bekerja di salinan repo dengan branch sendiri") })))
    .when(busy.length > 0 && !f.worktree, (el) => el.child(div().flex_none().text_size(11.5).text_color(foreign ? t.blocked : t.working).child(foreign ? tr("{0} milik {1} sedang bekerja di folder ini. Pakai worktree terpisah supaya tidak mengubah file yang sama.", foreign.name, foreign.of.name) : tr("Sudah ada buruh aktif di repo ini. Pakai worktree terpisah supaya tidak mengubah file yang sama."))))
    .child(frame(Input.new(view.title).h(34).px(11).text_size(13)).flex_none())
    .child(frame(Textarea.new(view.brief).px(11).py(9).text_size(13)))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(8).items_center().child(primary(t, "wn-go", view.busy ? tr("Membuka…") : tr("Tugaskan"), ready(view), (_e, cx) => assign(view, cx), "⌘↩")).child(chip(t, "wn-cancel", tr("Batal"), () => closeOverlay(props().overlay)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.blocked).child(retell(view.problem ?? ""))));
}
