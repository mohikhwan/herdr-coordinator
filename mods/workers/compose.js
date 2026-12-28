// The form that hands a task to a new worker: project, agent, title, brief.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Textarea, TextareaState } from "gpui-base";
import { closeOverlay, props, notify, exec } from "herdr";
import { cache, tracker, say, tilde, choose, AGENTS } from "./data.js";
import { chip, primary } from "./parts.js";

export function setup(view, cx) {
  const f = (cache.form ??= { project: null, agent: "claude", title: "", brief: "", worktree: false });
  view.find = InputState.new({ placeholder: "Cari project…" });
  view.title = InputState.new({ value: f.title, placeholder: "Judul singkat, mis. Perbaiki login Google" });
  view.brief = TextareaState.new({ value: f.brief, placeholder: "Brief: tujuan, di mana melihat, apa yang tidak boleh berubah, cara memeriksa hasilnya…  (⌘↩ tugaskan)", rows: 9 });
  view.find.on("change", (_e, cx) => cx.notify());
  view.title.on("change", (_e, cx) => { f.title = view.title.value(); cx.notify(); });
  view.brief.on("change", (_e, cx) => { f.brief = view.brief.value(); cx.notify(); });
  view.brief.on("submit", (e, cx) => { if (e?.secondary) assign(view, cx); });
  cx.spawn(async (cx) => {
    try {
      const [list, have] = await Promise.all([tracker("projects"), exec("zsh", ["-lc", `for a in ${Object.keys(AGENTS).join(" ")}; do command -v $a >/dev/null && echo $a; done; true`])]);
      view.projects = JSON.parse(list);
      view.have = have.stdout.split("\n");
    } catch (e) { view.problem = say(e); view.projects = []; }
    cx.notify();
  });
}

const ready = (view) => { const f = cache.form; return Boolean(f?.project && f.title.trim() && f.brief.trim() && !view.busy); };
function assign(view, cx) {
  if (!ready(view)) return;
  const f = cache.form;
  view.busy = true;
  view.problem = "";
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const id = await tracker("start", "--project", f.project, "--agent", f.agent, `--title=${f.title}`, `--brief=${f.brief}`, ...(f.worktree ? ["--worktree"] : []));
      cache.form = null;
      choose(id);
      notify({ title: `${id} ditugaskan`, body: f.title, level: "success" });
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
  const busy = f.project && (cache.state?.workers ?? []).some((w) => !w.archived && w.status !== "complete" && w.repo === f.project);
  return v_flex().size_full().min_h(0).bg(t.surface).text_color(t.foreground).text_size(13).px(20).py(16).gap(10)
    .child(div().flex_none().text_size(15).font_semibold().child("Tugaskan worker baru"))
    .child(h_flex().flex_none().gap(8).items_center().child(label("Project")).child(div().flex_1().min_w(0).truncate().text_size(12).child(f.project ? tilde(f.project) : "belum dipilih")).child(frame(Input.new(view.find).h(28).px(9).text_size(12)).w(190)))
    .child(h_flex().id("wn-projects").flex_none().h(112).overflow_y_scrollbar().flex_wrap().items_start().content_start().p(6).gap(5).rounded(8).border_1().border_color(t.border)
      .children(list.map((p) => chip(t, `wn-p-${p.folder}`, `${p.group} / ${p.name}`, (_e, cx) => { f.project = p.folder; cx.notify(); }, { on: f.project === p.folder, tip: tilde(p.folder) })))
      .when(!list.length, (el) => el.child(div().p(4).text_size(12).text_color(t.dim).child(view.projects ? "Tidak ada project yang cocok." : "Mencari project…"))))
    .child(h_flex().flex_none().gap(6).items_center().child(label("Agent"))
      .children(Object.entries(AGENTS).filter(([id]) => !view.have || view.have.includes(id)).map(([id, name]) => chip(t, `wn-a-${id}`, name, (_e, cx) => { f.agent = id; cx.notify(); }, { on: f.agent === id }))).child(div().flex_1())
      .child(chip(t, "wn-tree", f.worktree ? "Worktree terpisah: ya" : "Worktree terpisah: tidak", (_e, cx) => { f.worktree = !f.worktree; cx.notify(); }, { on: f.worktree, tip: "Bekerja di salinan repo dengan branch sendiri" })))
    .when(Boolean(busy) && !f.worktree, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.working).child("Sudah ada worker aktif di repo ini. Pakai worktree terpisah supaya tidak mengubah file yang sama.")))
    .child(frame(Input.new(view.title).h(34).px(11).text_size(13)).flex_none())
    .child(frame(Textarea.new(view.brief).px(11).py(9).text_size(13)))
    .child(div().flex_1())
    .child(h_flex().flex_none().gap(8).items_center().child(primary(t, "wn-go", view.busy ? "Membuka…" : "Tugaskan", ready(view), (_e, cx) => assign(view, cx), "⌘↩")).child(chip(t, "wn-cancel", "Batal", () => closeOverlay(props().overlay)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.blocked).child(view.problem ?? "")));
}
