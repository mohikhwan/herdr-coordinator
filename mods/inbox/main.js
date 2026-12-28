// The person's inbox, over the whole window: what waits to be done, answered, reviewed or
// decided. They write items themselves (N); agents add them with inbox.py. The list is on the
// left, the item with its status and history on the right, and under it a box that hands it to a
// worker agent, one already running or a new one in the item's folder. The worker is told how to
// report back, and its status line shows here at once.
//
// inbox.py is the only writer of <home>/inbox/inbox.json (see there), so agents and this panel
// never overwrite each other. The number on the toolbar's button is read by `tabs-names`.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, TextareaState, TextView, ScrollHandle } from "gpui-base";
import { shared, setShared, spaces, panes, agents, focused, theme, hc, exec, run, notify, window, knownAgents, checking, props, closeOverlay, pickFolder, home, appHome, watchFolder } from "herdr";
import * as ui from "./modal.js";

const MOD = "inbox";
const DIR = `${appHome()}/inbox`;
const SCRIPT = `${appHome()}/mods/${MOD}/inbox.py`;
const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const ICON = (name) => `mods/${MOD}/${name}.svg`;
const PAGE = 40;
// id, its name, its icon, its theme color
const KINDS = [
  ["todo", "Todo", CHROME("pin"), "ansi5"],
  ["reply", "Balas", CHROME("square-pen"), "ansi4"],
  ["review", "Review", CHROME("search"), "ansi6"],
  ["decide", "Putuskan", CHROME("git-compare"), "ansi3"],
];
const kindOf = (item) => KINDS.find(([id]) => id === item.kind) ?? KINDS[0];
const PRESETS = [
  ["Kerjakan", "Kerjakan item ini sampai selesai, lalu ringkas hasilnya. Jangan commit atau push."],
  ["Lengkapi", "Lengkapi item ini: cari konteks yang relevan, lalu jelaskan apa yang perlu dikerjakan dan langkahnya. Jangan ubah file apa pun."],
  ["Buat rencana", "Usulkan rencana untuk item ini. Jangan ubah file apa pun dulu."],
];

// Outlives the overlay: what was being written, and the last list, are there on opening it again.
const cache = { items: null, filter: "all", key: null, drafts: new Map(), form: null };

const oneLine = (s) => (s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
const say = (e) => oneLine(String(e?.message ?? e)).replace(/^Error: /, "");
const under = (path, root) => path === root || path.startsWith(`${root}/`);
const tilde = (path) => (under(path, home()) ? `~${path.slice(home().length)}` : path);
const two = (n) => String(n).padStart(2, "0");
const date = (ms) => { const d = new Date(ms); return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
function ago(ms) {
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  return m < 1 ? "baru saja" : m < 60 ? `${m} mnt lalu` : m < 1440 ? `${Math.floor(m / 60)} jam lalu` : `${Math.floor(m / 1440)} hari lalu`;
}

export default class Inbox extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.limit = PAGE;
    this.targeting = false; // the worker list is open
    this.target = null; // "new:<key>" or an agent's address; null: the suggested one
    this.known = null;
    this.error = "";
    this.problem = "";
    this.deleting = null; // the item whose delete waits for a second click
    this.title = InputState.new({ placeholder: "Apa yang perlu dikerjakan, dibalas, direview, atau diputuskan?" });
    this.note = TextareaState.new({ placeholder: "Catatan atau konteks (opsional, Markdown)…", rows: 6 });
    this.note.set_auto_grow(6, 16);
    this.text = TextareaState.new({ placeholder: "Tulis perintah untuk worker soal item ini…  (⌘↩ kirim)", rows: 2 });
    this.text.set_auto_grow(2, 8);
    this.title.on("change", (_e, cx) => { if (cache.form) cache.form.title = this.title.value(); this.problem = ""; cx.notify(); });
    this.note.on("change", (_e, cx) => { if (cache.form) cache.form.note = this.note.value(); cx.notify(); });
    this.text.on("change", (_e, cx) => { if (cache.key) cache.drafts.set(cache.key, this.text.value()); this.problem = ""; cx.notify(); });
    this.title.on("submit", (_e, cx) => { this.save(cx); cx.notify(); });
    // Enter is a new line in the larger fields; Cmd+Enter (Ctrl+Enter elsewhere) saves or sends.
    this.note.on("submit", (e, cx) => { if (e?.secondary) { this.save(cx); cx.notify(); } });
    this.text.on("submit", (e, cx) => { if (e?.secondary) { this.send(cx); cx.notify(); } });
    for (const [name, field] of [["title", this.title], ["note", this.note], ["text", this.text]]) {
      field.on("focus", (_e, cx) => { this.field = name; cx.notify(); });
      field.on("blur", (_e, cx) => { if (this.field === name) this.field = null; cx.notify(); });
    }
    if (checking()) return;
    // Others open it at one item: "i3".
    const ask = shared("inbox.ask");
    if (ask) { Object.assign(cache, { key: ask, filter: "all", form: null }); setShared("inbox.ask", null); }
    if (cache.form) this.fill(); else this.handle.focus();
    this.text.set_value(cache.drafts.get(cache.key) ?? "");
    cx.spawn(async (cx) => {
      try { this.known = (await knownAgents()).filter((a) => a.installed); } catch { this.known = []; }
      cx.notify();
    });
    // Read once, then whenever an agent (or this panel) wrote.
    cx.spawn(async (cx) => {
      await this.apply({ op: "read" }, cx);
      for (;;) {
        try { await watchFolder(DIR); } catch { await cx.sleep(5000); }
        await this.apply({ op: "read" }, cx);
      }
    });
    cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.notify(); });
  }

  // One change through inbox.py; the list comes back with it. Returns the item's id, or null.
  async apply(op, cx) {
    const turn = (this.turn = (this.turn ?? 0) + 1);
    let id = null;
    try {
      const r = await exec("python3", [SCRIPT, "--dir", DIR, "apply", JSON.stringify(op)], { timeout: 15000 });
      if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "inbox.py gagal");
      const out = JSON.parse(r.stdout);
      id = out.id;
      // An older read that ends late doesn't put back what a newer one replaced.
      if (turn > (this.applied ?? 0)) { this.applied = turn; cache.items = out.items; }
      this.error = "";
    } catch (e) { this.error = say(e); if (op.op !== "read") notify({ title: "Inbox tidak tersimpan", body: this.error, level: "error" }); }
    if (!this.item()) this.choose(this.shown()[0] ?? null);
    cx.notify();
    return id;
  }

  open() { return (cache.items ?? []).filter((i) => !i.done); }
  item() { return this.shown().find((i) => i.id === cache.key) ?? null; }

  shown() {
    const all = cache.items ?? [];
    if (cache.filter === "done") return all.filter((i) => i.done).sort((a, b) => b.done - a.done);
    return all.filter((i) => !i.done && (cache.filter === "all" || i.kind === cache.filter)).sort((a, b) => b.updated - a.updated);
  }

  choose(item) {
    cache.key = item?.id ?? null;
    this.target = null;
    this.targeting = false;
    this.problem = "";
    this.deleting = null;
    this.text.set_value(item ? cache.drafts.get(item.id) ?? "" : "");
  }

  narrow(filter) {
    cache.filter = filter;
    this.limit = PAGE;
    if (!this.item()) this.choose(this.shown()[0] ?? null);
    this.scroll.scroll_to_item(0);
  }

  // --- writing an item ---

  // The folder of the pane under the inbox: where the thought came up.
  here() { const f = focused(); return panes().find((p) => p.pane === f?.pane)?.cwd ?? f?.cwd ?? null; }

  compose(item) {
    const remote = spaces().find((s) => s.active)?.machine;
    if (item) cache.form = { id: item.id, title: item.title, note: item.note, kind: item.kind, folder: item.folder };
    else if (!cache.form || cache.form.id) cache.form = { id: null, title: "", note: "", kind: KINDS.some(([k]) => k === cache.filter) ? cache.filter : "todo", folder: remote ? null : this.here() };
    this.problem = "";
    this.targeting = false;
    this.fill();
  }

  fill() {
    const { title, note } = cache.form;
    this.title.set_value(title);
    this.note.set_value(note);
    this.title.focus();
  }

  cancel() {
    cache.form = null;
    this.problem = "";
    this.handle.focus();
  }

  save(cx) {
    const f = cache.form;
    if (!f || this.saving) return;
    const title = this.title.value().trim();
    if (!title) { this.problem = "Tulis judulnya dulu."; return; }
    this.saving = true;
    cx.spawn(async (cx) => {
      const id = await this.apply({ op: f.id ? "edit" : "add", id: f.id, title, note: this.note.value(), kind: f.kind, folder: f.folder }, cx);
      this.saving = false;
      if (id) {
        this.cancel();
        if (cache.filter !== "all" && cache.filter !== f.kind) cache.filter = "all";
        this.choose((cache.items ?? []).find((i) => i.id === id) ?? null);
        this.scroll.scroll_to_item(0);
      } else this.problem = this.error;
      cx.notify();
    });
  }

  pick(cx, then) {
    cx.spawn(async (cx) => {
      try { const folder = await pickFolder({ prompt: "Pilih" }); if (folder) await then(folder, cx); } catch (e) { this.problem = say(e); }
      cx.notify();
    });
  }

  finish(item, cx) {
    const list = this.shown(), at = list.indexOf(item);
    if (cache.key === item.id) this.choose(list[at + 1] ?? list[at - 1] ?? null);
    cx.spawn((cx) => this.apply({ op: item.done ? "reopen" : "done", id: item.id }, cx));
  }

  remove(item, cx) {
    if (this.deleting !== item.id) { this.deleting = item.id; return; }
    this.deleting = null;
    cx.spawn((cx) => this.apply({ op: "delete", id: item.id }, cx));
  }

  // --- the worker ---

  // The one that has the item, then agents in its folder, new ones, and the rest.
  workers(item) {
    const all = panes(), local = new Set(spaces().filter((s) => !s.machine).map((s) => s.id)), root = item.folder;
    const running = agents().map((a) => {
      const cwd = all.find((p) => p.pane === a.pane)?.cwd ?? "";
      return { id: a.address, program: a.program, status: a.status, has: a.address === item.sent?.terminal, near: Boolean(root) && root !== home() && local.has(a.space) && under(cwd, root),
        name: a.pane_name || oneLine(a.title).replace(/^[^\p{L}\p{N}]+/u, "") || a.program.name, hint: a.space_name };
    });
    const fresh = (this.known ?? []).map((k) => ({ id: `new:${k.key}`, start: k, program: k, name: `${k.name} baru`, hint: tilde(root ?? home()) }));
    return [...running.filter((w) => w.has), ...running.filter((w) => !w.has && w.near), ...fresh, ...running.filter((w) => !w.has && !w.near)];
  }

  // Without a choice: the worker that already has the item, else a new one.
  chosen(list) { return this.target ? list.find((w) => w.id === this.target) ?? null : list.find((w) => w.has) ?? list.find((w) => w.start) ?? null; }

  send(cx) {
    const item = this.item();
    if (!item || this.sending) return;
    const to = this.chosen(this.workers(item)), words = this.text.value().trim();
    if (!words) { this.problem = "Tulis perintahnya dulu."; return; }
    if (!to) { this.problem = "Pilih worker dulu."; return; }
    if (to.status === "blocked") { this.problem = `${to.name} sedang menunggu jawaban Anda. Jawab dulu, atau pilih worker lain.`; return; }
    const by = to.start ? to.start.name : to.program.name;
    const text = `${words}

Inbox item ${item.id} (${kindOf(item)[1]}): ${item.title}${item.note ? `\nNotes:\n${item.note}` : ""}

Report progress on this item in one short line of Indonesian, when you start, when something changes, and when you finish or need me:
python3 ${JSON.stringify(SCRIPT)} status ${item.id} "<status>" --from ${JSON.stringify(by)}
Do not mark the item done yourself; I do that.`;
    this.sending = true;
    this.problem = "";
    cx.spawn(async (cx) => {
      try {
        let terminal = to.id, name = to.name;
        if (to.start) {
          const root = item.folder ?? home(), all = panes();
          const space = root === home() ? null : spaces().find((s) => !s.machine && s.tabs.some((tab) => all.some((p) => p.tab === tab.id && p.cwd && under(p.cwd, root))));
          const label = `${item.id} ${item.title}`.slice(0, 48), what = { folder: root, argv: to.start.run, task: text, focus: false };
          // Through the command line, which answers with the terminal it made.
          const args = space ? ["tab.new", { ...what, space: space.id, name: label }] : ["space.new", { ...what, tab: label, name: "Inbox", machine: "" }];
          const r = await exec("herdr-app", ["do", args[0], JSON.stringify(args[1])]);
          const made = r.code === 0 ? JSON.parse(r.stdout) : null;
          if (!made?.terminal) throw new Error(made?.error ?? (r.stdout.trim() || r.stderr.trim() || "Worker tidak bisa dibuka"));
          terminal = made.terminal;
          name = to.start.name;
        } else {
          const r = await hc(["send", to.id, "--", text]);
          if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Pesan tidak terkirim");
        }
        cache.drafts.delete(item.id);
        if (cache.key === item.id) { this.text.set_value(""); this.target = null; }
        notify({ title: `${item.id} terkirim ke ${name}`, body: "Klik untuk membuka", level: "success", action: { name: "agent.focus", args: { terminal } } });
        await this.apply({ op: "sent", id: item.id, to: name, terminal, text: words }, cx);
      } catch (e) {
        this.problem = say(e);
        notify({ title: `${item.id} tidak terkirim`, body: this.problem, level: "error" });
      }
      this.sending = false;
      cx.notify();
    });
  }

  key(e, cx) {
    const m = e.modifiers ?? {};
    if (e.key === "escape") {
      if (this.targeting) this.targeting = false;
      else if (cache.form) this.cancel();
      else if (this.field) this.handle.focus();
      else closeOverlay(props()?.overlay ?? MOD);
    } else if (this.field || cache.form || m.platform || m.control || m.alt) return;
    else if (e.key === "n") this.compose(null);
    else if (e.key === "e" && this.item()) this.compose(this.item());
    else if (e.key === "d" && this.item()) this.finish(this.item(), cx);
    else if (e.key === "enter" && this.item()) this.text.focus();
    else if (["down", "j", "up", "k"].includes(e.key)) {
      const list = this.shown(), at = list.findIndex((i) => i.id === cache.key);
      const next = Math.max(0, Math.min(list.length - 1, at + (e.key === "down" || e.key === "j" ? 1 : -1)));
      if (!list[next]) return;
      while (next >= this.limit) this.limit += PAGE;
      this.choose(list[next]);
      this.scroll.scroll_to_item(next);
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  // --- drawing ---

  head(t) {
    const n = this.open().length;
    return ui.header(t, { title: "Inbox", sub: cache.items === null ? "" : n ? `${n} hal menunggu ditanggapi` : "Tidak ada yang menunggu", error: Boolean(this.error),
      line: this.error || "↑↓ pilih · N baru · E ubah · D selesai · Enter tulis ke worker · Esc tutup",
      side: [ui.button(t, "in-new", "+ Baru", () => this.compose(null), { look: "main", tip: "Tulis item baru (N)" }), ui.corner([ui.icon(t, "in-close", CHROME("x"), "Tutup (Esc)", () => closeOverlay(props()?.overlay ?? MOD))])] });
  }

  row(t, item) {
    const on = item.id === cache.key && !cache.form, [, label, icon, color] = kindOf(item), at = item.sent && agents().find((a) => a.address === item.sent.terminal);
    return ui.box(t, `in-i-${item.id}`, on, () => { cache.form = null; if (item.id !== cache.key) this.choose(item); this.handle.focus(); })
      .child(svg(item.done ? CHROME("circle-check") : icon).size(15).mt(2).flex_none().text_color(item.done ? t.dim : t[color]))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(ui.name(t, item.title, item.done))
        .when(Boolean(item.status) && !item.done, (el) => el.child(h_flex().gap(6).items_center().children(ui.dot(t, at?.status))
          .child(div().min_w(0).truncate().text_size(11.5).text_color(t.accent).child(item.status.text))))
        .child(ui.under(t, [item.id, label, item.from !== "saya" && `dari ${item.from}`, item.folder && item.folder !== home() && item.folder.split("/").pop()].filter(Boolean).join(" · "))))
      .child(ui.aside(t).child(ago(item.done ?? item.updated)));
  }

  left(t) {
    const open = this.open(), list = this.shown(), done = (cache.items ?? []).length - open.length;
    return ui.left(t)
      .child(ui.filters(t).child(ui.wrap([
        ui.chip(t, "in-f-all", "Semua", cache.filter === "all", () => this.narrow("all"), { count: open.length }),
        ...KINDS.map(([id, label, icon]) => ui.chip(t, `in-f-${id}`, label, cache.filter === id, () => this.narrow(id), { icon, count: open.filter((i) => i.kind === id).length })),
        ui.chip(t, "in-f-done", "Selesai", cache.filter === "done", () => this.narrow("done"), { count: done })])))
      .child(ui.list("in-list", this.scroll)
        .when(cache.items === null && !this.error, (el) => el.child(ui.loading(t, "Membuka inbox…")))
        .when(cache.items === null && Boolean(this.error), (el) => el.child(ui.failed(t, this.error, ui.button(t, "in-again", "Coba lagi", (cx) => cx.spawn((cx) => this.apply({ op: "read" }, cx))))))
        .children(list.slice(0, this.limit).map((i) => this.row(t, i)))
        .when(cache.items !== null && !list.length, (el) => el.child(ui.none(t, cache.filter === "done" ? "Belum ada yang selesai." : "Kosong. Tekan N untuk mencatat sesuatu.")))
        .when(list.length > this.limit, (el) => el.child(h_flex().flex_none().child(ui.chip(t, "in-more", `Tampilkan lagi (${list.length - this.limit})`, false, () => { this.limit += PAGE; })))));
  }

  form(t) {
    const f = cache.form;
    return ui.detail("in-form")
      .child(ui.title(f.id ? `Ubah ${f.id}` : "Item baru"))
      .child(h_flex().flex_none().gap(5).children(KINDS.map(([id, name, icon]) => ui.chip(t, `in-k-${id}`, name, f.kind === id, () => { f.kind = id; }, { icon }))))
      .child(v_flex().flex_none().gap(6).child(ui.label(t, "Judul")).child(ui.input(t, this.title, this.field === "title")))
      .child(v_flex().flex_none().gap(6).child(ui.label(t, "Catatan")).child(ui.area(t, this.note, this.field === "note")))
      .child(v_flex().flex_none().gap(6).child(ui.label(t, "Folder (tempat worker baru bekerja)"))
        .child(h_flex().gap(6).items_center()
          .child(div().min_w(0).truncate().text_size(12.5).text_color(f.folder ? t.foreground : t.dim).child(f.folder ? tilde(f.folder) : "Tanpa folder"))
          .child(ui.chip(t, "in-folder", "Pilih…", false, (cx) => this.pick(cx, (folder) => { if (cache.form === f) f.folder = folder; }), { icon: ICON("folder") }))
          .when(Boolean(f.folder), (el) => el.child(ui.chip(t, "in-nofolder", "Kosongkan", false, () => { f.folder = null; })))))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(ui.button(t, "in-save", this.saving ? "Menyimpan…" : "Simpan", (cx) => this.save(cx), { look: "main", says: true, ready: Boolean(this.title.value().trim()) && !this.saving, tip: "Simpan (Enter di judul, ⌘↩ di catatan)" }))
        .child(ui.button(t, "in-cancel", "Batal", () => this.cancel()))
        .child(ui.says(t, this.problem, "")));
  }

  detail(t, item) {
    const [, label, icon, color] = kindOf(item), worker = item.sent && agents().find((a) => a.address === item.sent.terminal);
    const words = { working: "sedang bekerja", blocked: "menunggu Anda", done: "selesai bekerja", idle: "diam" };
    const fact = (name, value) => v_flex().min_w(0).gap(2).child(div().text_size(10.5).text_color(t.dim).child(name)).child(div().truncate().text_size(12.5).child(value));
    return ui.detail(`in-d-${item.id}`)
      .child(v_flex().flex_none().gap(6)
        .child(h_flex().gap(8).items_center().text_size(12).child(svg(icon).size(13).flex_none().text_color(t[color])).child(div().text_color(t[color]).child(label))
          .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`${item.id} · dibuat ${date(item.created)} (${ago(item.created)}) · update ${date(item.updated)}`))
          .child(ui.chip(t, "in-edit", "Ubah", false, () => this.compose(item), { tip: "Ubah (E)" }))
          .child(ui.chip(t, "in-delete", this.deleting === item.id ? "Yakin hapus?" : "Hapus", false, (cx) => this.remove(item, cx), this.deleting === item.id ? { color: t.blocked, tip: "Klik sekali lagi: item dan riwayatnya hilang" } : {})))
        .child(ui.title(item.title)))
      .when(Boolean(item.status || item.done), (el) => el.child(v_flex().flex_none().px(12).py(9).gap(4).rounded(8).border_1().border_color(item.done ? t.border : t.accent).bg(t.background)
        .child(div().text_size(11).text_color(t.dim).child(item.done ? `Selesai · ${date(item.done)}` : `Status sekarang · ${item.status.by} · ${ago(item.status.at)}`))
        .when(Boolean(item.status), (el) => el.child(div().text_size(13.5).font_medium().child(item.status.text)))
        .when(Boolean(worker), (el) => el.child(h_flex().pt(4).gap(7).items_center().text_size(12).text_color(t.muted).children(ui.dot(t, worker.status))
          .child(div().min_w(0).truncate().child(`${worker.program.name} ${words[worker.status] ?? ""}`))
          .child(ui.chip(t, "in-worker", "Buka worker", false, () => { closeOverlay(props()?.overlay ?? MOD); run("agent.focus", { terminal: worker.address }); }))))))
      .child(ui.section(t, "Asal", h_flex().gap(28).child(fact("Dari", item.from)).child(fact("Folder", item.folder ? tilde(item.folder) : "–"))))
      .child(ui.section(t, "Catatan", item.note ? div().w_full().text_size(13).child(TextView.markdown(`in-note-${item.id}-${item.updated}`, item.note).selectable(true)) : ui.none(t, "Tanpa catatan.")))
      .child(ui.section(t, "Riwayat", ...item.history.slice(0, 40).map((h) => h_flex().gap(14).items_start().text_size(12)
        .child(div().w(76).flex_none().text_color(t.dim).child(date(h.at))).child(div().flex_1().min_w(0).text_color(t.muted).child(h.text)))));
  }

  composer(t, item) {
    const list = this.workers(item), to = this.chosen(list), ready = Boolean(to && this.text.value().trim() && !this.sending);
    return ui.composer(t)
      .child(h_flex().gap(5).items_center().children(ui.toward(t, `Kirim ke worker · ${item.id}`, item.sent ? `terakhir ke ${item.sent.to}, ${ago(item.sent.at)}` : "belum pernah dikirim"))
        .children(PRESETS.map(([name, text]) => ui.chip(t, `in-p-${name}`, name, false, () => { this.text.set_value(text); cache.drafts.set(item.id, text); this.problem = ""; this.text.focus(); }, { tip: text })))
        .child(ui.chip(t, "in-done", item.done ? "Buka lagi" : "Selesai", false, (cx) => this.finish(item, cx), { icon: item.done ? null : CHROME("check"), color: item.done ? undefined : t.ansi2, tip: item.done ? "Buka lagi (D)" : "Tandai selesai (D)" })))
      .when(this.targeting, (el) => el.child(ui.menu(t, "in-workers", Math.min(234, Math.max(1, list.length) * 28 + 10))
        .children(list.map((w) => ui.worker(t, `in-w-${w.id}`, w, w.id === to?.id, () => { this.target = w.id; this.targeting = false; this.problem = ""; }, w.has ? `sudah memegang item ini · ${w.hint}` : w.hint)))))
      .child(ui.area(t, this.text, this.field === "text"))
      .child(h_flex().gap(8).items_center()
        .child(ui.target(t, "in-target", to, this.known ? "Pilih worker" : "Mencari agent…", () => { this.targeting = !this.targeting; }))
        .child(ui.says(t, this.problem, to?.start ? `di ${to.hint}` : to ? `di space ${to.hint}` : ""))
        .child(ui.button(t, "in-send", this.sending ? "Mengirim…" : "Kirim", (cx) => this.send(cx), { look: "main", ready, says: true, tip: "Kirim (⌘↩)" })));
  }

  render() {
    const t = theme(), item = this.item();
    return ui.root(t).id(MOD)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .child(this.head(t))
      .child(h_flex().flex_1().min_h(0).items_stretch()
        .child(this.left(t))
        .child(v_flex().flex_1().min_w(0).h_full().min_h(0)
          .when(Boolean(cache.form), (el) => el.child(this.form(t)))
          .when(!cache.form && Boolean(item), (el) => el.child(this.detail(t, item)).child(this.composer(t, item)))
          .when(!cache.form && !item, (el) => el.child(ui.blank(ui.none(t, cache.items === null ? "" : "Belum ada yang dipilih. Tekan N untuk mencatat sesuatu."))))));
  }
}
