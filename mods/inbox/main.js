// The person's inbox, over the whole window: what waits to be done, answered, reviewed or
// decided. They write items themselves (N); agents add them with inbox.py. How far each one is
// (STAGES) is theirs to set, on the item, in the list or with 1 to 4; its kind (KINDS) is only a
// small mark. Labels are chips over the list, made and changed right there. The list is on the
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
import { tr, mark, called } from "./i18n.js";
import { crewed } from "./crew.js";

const MOD = "inbox";
const DIR = `${appHome()}/inbox`;
const SCRIPT = `${appHome()}/mods/${MOD}/inbox.py`;
const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const ICON = (name) => `mods/${MOD}/${name}.svg`;
const PAGE = 40;
// id, its name, its icon, its theme color
const KINDS = [
  ["todo", mark("Tugas"), CHROME("pin"), "ansi5"],
  ["reply", mark("Balas"), CHROME("square-pen"), "ansi4"],
  ["review", mark("Review"), CHROME("search"), "ansi6"],
  ["decide", mark("Putuskan"), CHROME("git-compare"), "ansi3"],
];
// How far an item is, as inbox.py names it: its word, icon and theme color. Not to be mixed up with the
// kind "todo", which is called a task on the screen, nor with `status`, the line agents write.
const STAGES = [
  ["todo", mark("Todo"), ICON("stage-todo"), "muted"],
  ["doing", mark("Dikerjakan"), ICON("stage-doing"), "ansi4"],
  ["waiting", mark("Menunggu"), ICON("stage-waiting"), "ansi3"],
  ["done", mark("Selesai"), CHROME("circle-check"), "ansi2"],
];
const OPEN = "open"; // the list of everything not done
const stageOf = (item) => STAGES.find(([id]) => id === (item.done ? "done" : item.stage)) ?? STAGES[0];
// A label's color, as inbox.py names it, and the theme's shade of it.
const COLORS = { red: "ansi1", yellow: "ansi3", green: "ansi2", cyan: "ansi6", blue: "ansi4", purple: "ansi5", gray: "muted" };
const shade = (t, label) => t[COLORS[label.color]] ?? t.muted;
const NONE = "none"; // the filter for items without a label
const kindOf = (item) => KINDS.find(([id]) => id === item.kind) ?? KINDS[0];
const PRESETS = [
  [mark("Kerjakan"), "Kerjakan item ini sampai selesai, lalu ringkas hasilnya. Jangan commit atau push."],
  [mark("Lengkapi"), "Lengkapi item ini: cari konteks yang relevan, lalu jelaskan apa yang perlu dikerjakan dan langkahnya. Jangan ubah file apa pun."],
  [mark("Buat rencana"), "Usulkan rencana untuk item ini. Jangan ubah file apa pun dulu."],
];

// Outlives the overlay: what was being written, and the last list, are there on opening it again.
// The list is narrowed to a `stage`, a `kind` and a `label` (an id). `manage` is the label being made or
// changed: { id, name, color, cutting: its delete waits for a yes }.
const cache = { items: null, labels: [], stage: OPEN, kind: null, label: null, manage: null, key: null, drafts: new Map(), form: null };

const oneLine = (s) => (s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
const say = (e) => oneLine(String(e?.message ?? e)).replace(/^Error: /, "");
const under = (path, root) => path === root || path.startsWith(`${root}/`);
const tilde = (path) => (under(path, home()) ? `~${path.slice(home().length)}` : path);
const two = (n) => String(n).padStart(2, "0");
const date = (ms) => { const d = new Date(ms); return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
// What the app did to an item, in words; an older entry has its sentence instead of a code.
const OLD = [[/^dicatat oleh (.*)$/, (m) => ({ ev: "added", by: m[1] })], [/^diubah$/, () => ({ ev: "edited" })], [/^dikirim ke (.*?): (.*)$/i, (m) => ({ ev: "sent", to: m[1], text: m[2] })],
  [/^Dikirim ke (.*)$/, (m) => ({ ev: "sent", to: m[1], text: "" })], [/^selesai \((.*)\)$/, (m) => ({ ev: "done", by: m[1] })], [/^dibuka lagi \((.*)\)$/, (m) => ({ ev: "reopened", by: m[1] })]];
// "saya" is how older entries call the person.
const who = (by) => (by === "me" || by === "saya" ? tr("saya") : by === "worker" ? tr("buruh") : called(by));
function happened(h) {
  const e = h.ev ? h : OLD.map(([re, of]) => { const m = re.exec(h.text ?? ""); return m && of(m); }).find(Boolean) ?? { text: h.text };
  if (e.ev === "added") return tr("dicatat oleh {0}", who(e.by));
  if (e.ev === "edited") return tr("diubah");
  if (e.ev === "done") return tr("selesai ({0})", who(e.by));
  if (e.ev === "reopened") return tr("dibuka lagi ({0})", who(e.by));
  if (e.ev === "stage") return tr("status menjadi {0} ({1})", tr(stageOf({ stage: e.to })[1]), who(e.by));
  if (e.ev === "sent") return tr("dikirim ke {0}{1}", called(e.to), e.text ? `: ${e.text}` : "");
  return e.by ? `${who(e.by)}: ${e.text}` : e.text ?? "";
}
// The status in words: sending is a code, or in an older entry a sentence of the person's own.
function statusOf({ status: s }) {
  const to = s.ev === "sent" ? s.to : s.by === "saya" ? /^Dikirim ke (.*)$/.exec(s.text)?.[1] : null;
  return to ? tr("Dikirim ke {0}", called(to)) : s.text;
}
const freeColor = () => Object.keys(COLORS).find((c) => !cache.labels.some((l) => l.color === c)) ?? "blue";
function ago(ms) {
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  return m < 1 ? tr("baru saja") : m < 60 ? tr("{0} mnt lalu", m) : m < 1440 ? tr("{0} jam lalu", Math.floor(m / 60)) : tr("{0} hari lalu", Math.floor(m / 1440));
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
    this.title = InputState.new({ placeholder: tr("Apa yang perlu dikerjakan, dibalas, direview, atau diputuskan?") });
    this.name = InputState.new({ placeholder: tr("Nama label, maksimal 40 huruf") });
    this.name.on("change", (_e, cx) => { if (cache.manage) cache.manage.name = this.name.value(); this.problem = ""; cx.notify(); });
    this.name.on("submit", (_e, cx) => { this.keepLabel(cx); cx.notify(); });
    this.staging = null; // the item in the list whose stages are shown to choose from
    this.quick = InputState.new({ placeholder: tr("Nama label, lalu Enter") });
    this.naming = false; // the box for a new label is open beside an item's labels
    this.quick.on("change", (_e, cx) => { this.problem = ""; cx.notify(); });
    this.quick.on("submit", (_e, cx) => { this.newLabel(cx); cx.notify(); });
    this.note = TextareaState.new({ placeholder: tr("Catatan atau konteks (opsional, Markdown)…"), rows: 6 });
    this.note.set_auto_grow(6, 16);
    this.text = TextareaState.new({ placeholder: tr("Tulis perintah untuk buruh soal item ini…  (⌘↩ kirim)"), rows: 2 });
    this.text.set_auto_grow(2, 8);
    this.title.on("change", (_e, cx) => { if (cache.form) cache.form.title = this.title.value(); this.problem = ""; cx.notify(); });
    this.note.on("change", (_e, cx) => { if (cache.form) cache.form.note = this.note.value(); cx.notify(); });
    this.text.on("change", (_e, cx) => { if (cache.key) cache.drafts.set(cache.key, this.text.value()); this.problem = ""; cx.notify(); });
    this.title.on("submit", (_e, cx) => { this.save(cx); cx.notify(); });
    // Enter is a new line in the larger fields; Cmd+Enter (Ctrl+Enter elsewhere) saves or sends.
    this.note.on("submit", (e, cx) => { if (e?.secondary) { this.save(cx); cx.notify(); } });
    this.text.on("submit", (e, cx) => { if (e?.secondary) { this.send(cx); cx.notify(); } });
    for (const [name, field] of [["name", this.name], ["quick", this.quick], ["title", this.title], ["note", this.note], ["text", this.text]]) {
      field.on("focus", (_e, cx) => { this.field = name; cx.notify(); });
      field.on("blur", (_e, cx) => { if (this.field === name) this.field = null; cx.notify(); });
    }
    if (checking()) return;
    // Others open it at one item: "i3".
    const ask = shared("inbox.ask");
    if (ask) { Object.assign(cache, { key: ask, stage: OPEN, kind: null, label: null, form: null, manage: null }); setShared("inbox.ask", null); }
    if (cache.form) this.fill(); else if (cache.manage) this.edit(cache.manage); else this.handle.focus();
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
      if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || tr("inbox.py gagal"));
      const out = JSON.parse(r.stdout);
      id = out.id;
      // An older read that ends late doesn't put back what a newer one replaced.
      if (turn > (this.applied ?? 0)) { this.applied = turn; cache.items = out.items; cache.labels = out.labels ?? []; if (cache.label !== NONE && !this.label(cache.label)) cache.label = null; }
      this.error = "";
    } catch (e) { this.error = say(e); if (op.op !== "read") notify({ title: tr("Inbox tidak tersimpan"), body: this.error, level: "error" }); }
    if (!this.item()) this.choose(this.shown()[0] ?? null);
    cx.notify();
    return id;
  }

  label(id) { return cache.labels.find((l) => l.id === id) ?? null; }
  // An item's labels in the order the person made them; one deleted meanwhile is left out.
  labels(item) { return cache.labels.filter((l) => item.labels?.includes(l.id)); }
  has(item, label) { return !label || (label === NONE ? !this.labels(item).length : Boolean(item.labels?.includes(label))); }

  open() { return (cache.items ?? []).filter((i) => !i.done); }
  item() { return this.shown().find((i) => i.id === cache.key) ?? null; }

  // Whether an item is in a list narrowed this way; the counts ask it with one of the three changed.
  fits(i, { stage = cache.stage, kind = cache.kind, label = cache.label } = {}) {
    return (stage === OPEN ? !i.done : stageOf(i)[0] === stage) && (!kind || kindOf(i)[0] === kind) && this.has(i, label);
  }
  count(by) { return (cache.items ?? []).filter((i) => this.fits(i, by)).length; }
  shown() { return (cache.items ?? []).filter((i) => this.fits(i)).sort((a, b) => (b.done ?? b.updated) - (a.done ?? a.updated)); }

  choose(item) {
    cache.key = item?.id ?? null;
    this.target = null;
    this.targeting = false;
    this.problem = "";
    this.deleting = null;
    this.naming = false;
    this.staging = null;
    this.text.set_value(item ? cache.drafts.get(item.id) ?? "" : "");
  }

  narrow(by) {
    Object.assign(cache, by);
    this.limit = PAGE;
    this.staging = null;
    if (!this.item()) this.choose(this.shown()[0] ?? null);
    this.scroll.scroll_to_item(0);
  }

  // Sets how far an item is. When it leaves the list, the one after it is next.
  move(item, to, cx) {
    this.staging = null;
    if (stageOf(item)[0] === to) return;
    const list = this.shown(), at = list.indexOf(item), stays = this.fits({ ...item, stage: to, done: to === "done" ? 1 : null });
    if (!stays && cache.key === item.id) this.choose(list[at + 1] ?? list[at - 1] ?? null);
    cx.spawn((cx) => this.apply({ op: "stage", id: item.id, to }, cx));
  }
  finish(item, cx) { this.move(item, item.done ? "todo" : "done", cx); }

  // --- labels ---

  // Opens the box under the labels, on a new one or on one to change.
  edit(label) {
    cache.manage = { id: label?.id ?? null, name: label?.name ?? "", color: label?.color ?? freeColor(), cutting: false };
    this.targeting = false;
    this.problem = "";
    this.name.set_value(cache.manage.name);
    this.name.focus();
  }

  leave() {
    cache.manage = null;
    this.problem = "";
    this.handle.focus();
  }

  keepLabel(cx) {
    const m = cache.manage, name = this.name.value().trim();
    if (!m || this.saving) return;
    if (!name) { this.problem = tr("Tulis nama labelnya dulu."); return; }
    if (name.length > 40) { this.problem = tr("Nama label maksimal 40 huruf."); return; }
    if (cache.labels.some((l) => l.id !== m.id && l.name.toLowerCase() === name.toLowerCase())) { this.problem = tr("Label {0} sudah ada.", name); return; }
    this.saving = true;
    cx.spawn(async (cx) => {
      const id = await this.apply({ op: m.id ? "label-edit" : "label-add", label: m.id, name, color: m.color }, cx);
      this.saving = false;
      if (!id) this.problem = this.error;
      else if (cache.manage === m) this.leave();
      cx.notify();
    });
  }

  // Only from the box that said how many items have it: they keep everything but the label.
  cutLabel(id, cx) {
    this.leave();
    cx.spawn((cx) => this.apply({ op: "label-delete", label: id }, cx));
  }

  // What the label buttons change: the item itself at once, or the form that is open, kept when it is saved.
  tagged() { return cache.form ? cache.form.labels : this.item()?.labels ?? []; }
  tag(label, cx) {
    const f = cache.form, item = this.item(), on = !this.tagged().includes(label.id);
    if (f) f.labels = on ? [...f.labels, label.id] : f.labels.filter((id) => id !== label.id);
    else if (item) cx.spawn((cx) => this.apply({ op: "tag", id: item.id, label: label.id, on }, cx));
  }

  startNaming() { this.naming = true; cache.manage = null; this.problem = ""; this.quick.set_value(""); this.quick.focus(); }
  stopNaming() { this.naming = false; this.problem = ""; if (cache.form) this.title.focus(); else this.handle.focus(); }

  // A new label goes straight onto what it was made at; a name that is there already means that label.
  newLabel(cx) {
    const name = this.quick.value().trim(), f = cache.form, item = f ? null : this.item();
    if (!name || this.saving) return;
    if (name.length > 40) { this.problem = tr("Nama label maksimal 40 huruf."); return; }
    const known = cache.labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (known) { if (!this.tagged().includes(known.id)) this.tag(known, cx); this.stopNaming(); return; }
    this.saving = true;
    cx.spawn(async (cx) => {
      const id = await this.apply({ op: "label-add", name, color: freeColor(), item: item?.id }, cx);
      this.saving = false;
      if (!id) this.problem = this.error;
      else { if (f && !f.labels.includes(id)) f.labels = [...f.labels, id]; this.stopNaming(); }
      cx.notify();
    });
  }

  // --- writing an item ---

  // The folder of the pane under the inbox: where the thought came up.
  here() { const f = focused(); return panes().find((p) => p.pane === f?.pane)?.cwd ?? f?.cwd ?? null; }

  compose(item) {
    const remote = spaces().find((s) => s.active)?.machine;
    if (item) cache.form = { id: item.id, title: item.title, note: item.note, kind: item.kind, folder: item.folder, labels: item.labels ?? [] };
    else if (!cache.form || cache.form.id) cache.form = { id: null, title: "", note: "", kind: cache.kind ?? "todo", folder: remote ? null : this.here(), labels: [] };
    cache.manage = null;
    this.problem = "";
    this.naming = false;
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
    this.naming = false;
    this.problem = "";
    this.handle.focus();
  }

  save(cx) {
    const f = cache.form;
    if (!f || this.saving) return;
    const title = this.title.value().trim();
    if (!title) { this.problem = tr("Tulis judulnya dulu."); return; }
    this.saving = true;
    cx.spawn(async (cx) => {
      const id = await this.apply({ op: f.id ? "edit" : "add", id: f.id, title, note: this.note.value(), kind: f.kind, folder: f.folder, labels: f.labels }, cx);
      this.saving = false;
      if (id) {
        this.cancel();
        const item = (cache.items ?? []).find((i) => i.id === id) ?? null;
        if (item && !this.fits(item)) Object.assign(cache, { stage: item.done ? "done" : OPEN, kind: null, label: null });
        this.choose(item);
        this.scroll.scroll_to_item(0);
      } else this.problem = this.error;
      cx.notify();
    });
  }

  pick(cx, then) {
    cx.spawn(async (cx) => {
      try { const folder = await pickFolder({ prompt: tr("Pilih") }); if (folder) await then(folder, cx); } catch (e) { this.problem = say(e); }
      cx.notify();
    });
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
        name: a.pane_name || oneLine(a.title).replace(/^[^\p{L}\p{N}]+/u, "") || a.program.name, hint: called(a.space_name) };
    });
    const fresh = (this.known ?? []).map((k) => ({ id: `new:${k.key}`, start: k, program: k, name: tr("{0} baru", k.name), hint: tilde(root ?? home()) }));
    return crewed([...running.filter((w) => w.has), ...running.filter((w) => !w.has && w.near), ...fresh, ...running.filter((w) => !w.has && !w.near)]);
  }

  // Without a choice: the worker that already has the item, else a new one.
  chosen(list) { return this.target ? list.find((w) => w.id === this.target) ?? null : list.find((w) => w.has) ?? list.find((w) => w.start) ?? null; }

  send(cx) {
    const item = this.item();
    if (!item || this.sending) return;
    const to = this.chosen(this.workers(item)), words = this.text.value().trim();
    if (!words) { this.problem = tr("Tulis perintahnya dulu."); return; }
    if (!to) { this.problem = tr("Pilih buruh dulu."); return; }
    if (to.status === "blocked") { this.problem = tr("{0} sedang menunggu jawaban Anda. Jawab dulu, atau pilih buruh lain.", called(to.name)); return; }
    const by = to.start ? to.start.name : to.program.name;
    const text = `${words}

Inbox item ${item.id} (${item.kind === "todo" ? "Todo" : kindOf(item)[1]}): ${item.title}${item.note ? `\nNotes:\n${item.note}` : ""}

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
          if (!made?.terminal) throw new Error(made?.error ?? (r.stdout.trim() || r.stderr.trim() || tr("Buruh tidak bisa dibuka")));
          terminal = made.terminal;
          name = to.start.name;
        } else {
          const r = await hc(["send", to.id, "--", text]);
          if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || tr("Pesan tidak terkirim"));
        }
        cache.drafts.delete(item.id);
        if (cache.key === item.id) { this.text.set_value(""); this.target = null; }
        notify({ title: tr("{0} terkirim ke {1}", item.id, called(name)), body: tr("Klik untuk membuka"), level: "success", action: { name: "agent.focus", args: { terminal } } });
        await this.apply({ op: "sent", id: item.id, to: name, terminal, text: words }, cx);
      } catch (e) {
        this.problem = say(e);
        notify({ title: tr("{0} tidak terkirim", item.id), body: this.problem, level: "error" });
      }
      this.sending = false;
      cx.notify();
    });
  }

  key(e, cx) {
    const m = e.modifiers ?? {};
    if (e.key === "escape") {
      if (this.targeting || this.staging) { this.targeting = false; this.staging = null; }
      else if (this.naming) this.stopNaming();
      else if (cache.manage?.cutting) cache.manage.cutting = false;
      else if (cache.manage) this.leave();
      else if (cache.form) this.cancel();
      else if (this.field) this.handle.focus();
      else closeOverlay(props()?.overlay ?? MOD);
    } else if (this.field || cache.form || cache.manage || m.platform || m.control || m.alt) return;
    else if (e.key === "n") this.compose(null);
    else if (e.key === "e" && this.item()) this.compose(this.item());
    else if (e.key === "d" && this.item()) this.finish(this.item(), cx);
    else if (/^[1-4]$/.test(e.key) && this.item()) this.move(this.item(), STAGES[Number(e.key) - 1][0], cx);
    else if (e.key === "l" && this.item()) this.startNaming();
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
    return ui.header(t, { title: "Inbox", sub: cache.items === null ? "" : n ? tr("{0} hal menunggu ditanggapi", n) : tr("Tidak ada yang menunggu"), error: Boolean(this.error),
      line: this.error || tr("↑↓ pilih · 1–4 status · N baru · E ubah · L label · D selesai · Enter tulis ke buruh · Esc tutup"),
      side: [ui.button(t, "in-new", tr("+ Baru"), () => this.compose(null), { look: "main", tip: tr("Tulis item baru (N)") }), ui.corner([ui.icon(t, "in-close", CHROME("x"), tr("Tutup (Esc)"), () => closeOverlay(props()?.overlay ?? MOD))])] });
  }

  row(t, item) {
    const on = item.id === cache.key && !cache.form, labels = this.labels(item), label = tr(kindOf(item)[1]), [, stage, icon, color] = stageOf(item), at = item.sent && agents().find((a) => a.address === item.sent.terminal);
    return ui.box(t, `in-i-${item.id}`, on, () => { cache.form = null; if (cache.manage) this.leave(); if (item.id !== cache.key) this.choose(item); this.handle.focus(); })
      .child(h_flex().id(`in-s-${item.id}`).size(22).ml(-4).mt(-2).flex_none().items_center().justify_center().rounded(6).hover((s) => s.bg(t.raised)).tooltip(tr("Status: {0} · klik untuk mengubah", tr(stage))).accessibility_label(tr(stage))
        .on_click((_e, cx) => { cx.stop_propagation(); this.staging = this.staging === item.id ? null : item.id; cx.notify(); }).child(svg(icon).size(15).flex_none().text_color(t[color])))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(ui.name(t, item.title, item.done))
        .when(this.staging === item.id, (el) => el.child(ui.wrap(STAGES.map(([id, word, path]) => ui.chip(t, `in-s-${item.id}-${id}`, tr(word), stageOf(item)[0] === id, (cx) => { cx.stop_propagation(); this.move(item, id, cx); }, { icon: path })))))
        .when(Boolean(item.status) && !item.done, (el) => el.child(h_flex().gap(6).items_center().children(ui.dot(t, at?.status))
          .child(div().min_w(0).truncate().text_size(11.5).text_color(t.accent).child(statusOf(item)))))
        .when(labels.length > 0, (el) => el.child(ui.wrap([...labels.slice(0, 4).map((l) => ui.pill(t, l.name, shade(t, l))), ...(labels.length > 4 ? [ui.flag(t, `+${labels.length - 4}`)] : [])])))
        .child(ui.under(t, [item.id, label, item.from !== "me" && item.from !== "saya" && tr("dari {0}", called(item.from)), item.folder && item.folder !== home() && item.folder.split("/").pop()].filter(Boolean).join(" · "))))
      .child(ui.aside(t).child(ago(item.done ?? item.updated)));
  }

  left(t) {
    const list = this.shown(), kinds = KINDS.filter(([id]) => cache.kind === id || this.count({ kind: id }));
    return ui.left(t)
      .child(ui.filters(t)
        .child(ui.segments(t, "in-f", [[OPEN, tr("Terbuka"), { icon: CHROME("layers"), color: t.accent }], ...STAGES.map(([id, word, icon, color]) => [id, tr(word), { icon, color: t[color] }])]
          .map(([id, word, o]) => [id, word, { ...o, count: this.count({ stage: id }) }]), cache.stage, (stage) => this.narrow({ stage })))
        .child(this.labelBar(t))
        // Which kind, only when there is something to choose.
        .when(kinds.length > 1 || Boolean(cache.kind), (el) => el.child(ui.wrap(kinds.map(([id, word, icon]) => ui.chip(t, `in-k-f-${id}`, tr(word), cache.kind === id, () => this.narrow({ kind: cache.kind === id ? null : id }), { icon, count: this.count({ kind: id }), tip: cache.kind === id ? tr("Tampilkan semua jenis") : tr("Hanya jenis ini") }))))))
      .child(ui.list("in-list", this.scroll)
        .when(cache.items === null && !this.error, (el) => el.child(ui.loading(t, tr("Membuka inbox…"))))
        .when(cache.items === null && Boolean(this.error), (el) => el.child(ui.failed(t, this.error, ui.button(t, "in-again", tr("Coba lagi"), (cx) => cx.spawn((cx) => this.apply({ op: "read" }, cx))))))
        .children(list.slice(0, this.limit).map((i) => this.row(t, i)))
        .when(cache.items !== null && !list.length, (el) => el.child(ui.none(t, cache.label || cache.kind ? tr("Tidak ada item yang cocok dengan saringan ini.") : cache.stage === OPEN ? tr("Kosong. Tekan N untuk mencatat sesuatu.") : tr("Tidak ada item berstatus {0}.", tr(stageOf({ stage: cache.stage, done: cache.stage === "done" })[1])))))
        .when(list.length > this.limit, (el) => el.child(h_flex().flex_none().child(ui.chip(t, "in-more", tr("Tampilkan lagi ({0})", list.length - this.limit), false, () => { this.limit += PAGE; })))));
  }

  // The labels over the list: a click narrows it. The chosen one has a pencil, any one a right-click,
  // and + makes one, all in the box right under them. Many labels scroll, so the list keeps its room.
  labelBar(t) {
    const m = cache.manage, one = (l) => ui.chip(t, `in-l-${l.id}`, l.name, cache.label === l.id, () => this.narrow({ label: l.id }), { dot: shade(t, l), count: this.count({ label: l.id }), max: 210, tip: tr("{0} · klik kanan untuk mengubah", l.name) })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.edit(l); cx.notify(); })
      .when(cache.label === l.id, (el) => el.child(h_flex().id(`in-l-e-${l.id}`).size(18).mr(-4).flex_none().items_center().justify_center().rounded(4).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(tr("Ubah nama, warna, atau hapus label")).accessibility_label(tr("Ubah label")).on_click((_e, cx) => { cx.stop_propagation(); if (m?.id === l.id) this.leave(); else this.edit(l); cx.notify(); }).child(svg(CHROME("square-pen")).size(12))));
    return v_flex().w_full().gap(7)
      .child(h_flex().w_full().gap(5).items_start()
        .child(h_flex().id("in-labels").flex_1().min_w(0).max_h(96).overflow_y_scrollbar().flex_wrap().gap(5)
          .child(ui.chip(t, "in-l-all", tr("Semua"), !cache.label, () => this.narrow({ label: null }), { count: this.count({ label: null }) }))
          .children(cache.labels.map(one))
          .child(ui.chip(t, "in-l-none", tr("Tanpa label"), cache.label === NONE, () => this.narrow({ label: NONE }), { count: this.count({ label: NONE }) })))
        .child(ui.chip(t, "in-l-new", svg(CHROME("plus")).size(12).flex_none(), Boolean(m && !m.id), () => (m && !m.id ? this.leave() : this.edit(null)), { tip: tr("Buat label"), color: t.accent }).px(5)))
      .when(Boolean(m), (el) => el.child(this.labelBox(t, m)));
  }

  labelBox(t, m) {
    const used = (cache.items ?? []).filter((i) => i.labels?.includes(m.id)).length, was = this.label(m.id);
    const swatch = (c) => h_flex().id(`in-c-${c}`).size(24).flex_none().items_center().justify_center().rounded(7).border_1().border_color(m.color === c ? t.accent : t.border).cursor_pointer()
      .when(m.color === c, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { m.color = c; cx.notify(); }).child(div().size(12).rounded(6).bg(t[COLORS[c]]));
    const box = v_flex().id("in-labelbox").w_full().p(9).gap(8).rounded(8).border_1().border_color(m.cutting ? t.blocked : t.border).bg(t.background);
    if (m.cutting) return box
      .child(div().text_size(12.5).font_medium().child(tr("Hapus label {0}?", was?.name ?? m.name)))
      .child(div().text_size(11.5).text_color(t.muted).child(used ? tr("Dipakai {0} item. Labelnya dilepas; itemnya tidak terhapus.", used) : tr("Tidak dipakai item mana pun.")))
      .child(h_flex().gap(6).child(ui.button(t, "in-l-cut", tr("Ya, hapus label"), (cx) => this.cutLabel(m.id, cx), { look: "bad" }).px(12)).child(ui.button(t, "in-l-keep", tr("Batal"), () => { m.cutting = false; }).px(12)));
    return box
      .child(ui.input(t, this.name, this.field === "name"))
      .child(ui.wrap(Object.keys(COLORS).map(swatch)))
      .child(h_flex().gap(6).items_center()
        .child(ui.button(t, "in-l-save", m.id ? tr("Simpan") : tr("Buat label"), (cx) => this.keepLabel(cx), { look: "main", says: true, ready: Boolean(this.name.value().trim()) && !this.saving }).px(12))
        .child(ui.button(t, "in-l-back", tr("Batal"), () => this.leave()).px(12)).child(div().flex_1())
        .when(Boolean(m.id), (el) => el.child(ui.button(t, "in-l-del", tr("Hapus"), () => { m.cutting = true; }, { look: "bad" }).px(12))))
      .when(Boolean(this.problem), (el) => el.child(ui.wrong(t, this.problem)));
  }

  // Every label as a button: a click puts it on, another takes it off. The last one makes a new one.
  labelRow(t) {
    const on = this.tagged();
    const one = (l) => { const has = on.includes(l.id); return h_flex().id(`in-lb-${l.id}`).h(26).max_w_full().px(9).gap(6).flex_none().items_center().rounded(13).border_1().cursor_pointer().text_size(12)
      .border_color(has ? shade(t, l) : t.border).text_color(has ? t.foreground : t.muted).when(has, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .tooltip(has ? tr("Terpasang · klik untuk melepas") : tr("Klik untuk memasang")).on_click((_e, cx) => { this.tag(l, cx); cx.notify(); })
      .child(has ? svg(CHROME("check")).size(12).flex_none().text_color(shade(t, l)) : div().size(8).rounded(4).flex_none().bg(shade(t, l))).child(div().min_w(0).truncate().child(l.name)); };
    return v_flex().id("in-labelrow").flex_none().w_full().p(10).gap(8).rounded(8).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().gap(8).items_center().child(div().flex_1().text_size(12).font_semibold().text_color(t.muted).child(tr("Label"))))
      .child(h_flex().id("in-lb-all").flex_wrap().gap(6).max_h(150).overflow_y_scrollbar().items_center().children(cache.labels.map(one))
        .child(ui.chip(t, "in-lb-new", tr("+ Label baru"), this.naming, () => (this.naming ? this.stopNaming() : this.startNaming()), { color: t.accent, tip: tr("Buat label dan langsung pasang (L)") }).h(26)))
      .when(this.naming, (el) => el.child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).child(ui.input(t, this.quick, this.field === "quick")))
        .child(ui.button(t, "in-lb-save", tr("Buat dan pasang"), (cx) => this.newLabel(cx), { look: "main", ready: Boolean(this.quick.value().trim()) && !this.saving })))
        .when(Boolean(this.problem), (el) => el.child(ui.wrong(t, this.problem))));
  }

  form(t) {
    const f = cache.form;
    return ui.detail("in-form")
      .child(ui.title(f.id ? tr("Ubah {0}", f.id) : tr("Item baru")))
      .child(h_flex().flex_none().gap(5).children(KINDS.map(([id, name, icon]) => ui.chip(t, `in-k-${id}`, tr(name), f.kind === id, () => { f.kind = id; }, { icon }))))
      .child(v_flex().flex_none().gap(6).child(ui.label(t, tr("Judul"))).child(ui.input(t, this.title, this.field === "title")))
      .child(v_flex().flex_none().gap(6).child(ui.label(t, tr("Catatan"))).child(ui.area(t, this.note, this.field === "note")))
      .child(this.labelRow(t))
      .child(v_flex().flex_none().gap(6).child(ui.label(t, tr("Folder (tempat buruh baru bekerja)")))
        .child(h_flex().gap(6).items_center()
          .child(div().min_w(0).truncate().text_size(12.5).text_color(f.folder ? t.foreground : t.dim).child(f.folder ? tilde(f.folder) : tr("Tanpa folder")))
          .child(ui.chip(t, "in-folder", tr("Pilih…"), false, (cx) => this.pick(cx, (folder) => { if (cache.form === f) f.folder = folder; }), { icon: ICON("folder") }))
          .when(Boolean(f.folder), (el) => el.child(ui.chip(t, "in-nofolder", tr("Kosongkan"), false, () => { f.folder = null; })))))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(ui.button(t, "in-save", this.saving ? tr("Menyimpan…") : tr("Simpan"), (cx) => this.save(cx), { look: "main", says: true, ready: Boolean(this.title.value().trim()) && !this.saving, tip: tr("Simpan (Enter di judul, ⌘↩ di catatan)") }))
        .child(ui.button(t, "in-cancel", tr("Batal"), () => this.cancel()))
        .child(ui.says(t, cache.manage ? "" : this.problem, "")));
  }

  detail(t, item) {
    const [, kind, icon, color] = kindOf(item), label = tr(kind), worker = item.sent && agents().find((a) => a.address === item.sent.terminal);
    const words = { working: tr("sedang bekerja"), blocked: tr("menunggu Anda"), done: tr("selesai bekerja"), idle: tr("nganggur") };
    const fact = (name, value) => v_flex().min_w(0).gap(2).child(div().text_size(10.5).text_color(t.dim).child(name)).child(div().truncate().text_size(12.5).child(value));
    return ui.detail(`in-d-${item.id}`)
      .child(v_flex().flex_none().gap(6)
        .child(h_flex().gap(8).items_center().text_size(12).child(svg(icon).size(13).flex_none().text_color(t[color])).child(div().text_color(t[color]).child(label))
          .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(tr("{0} · dibuat {1} ({2}) · update {3}", item.id, date(item.created), ago(item.created), date(Math.max(item.updated, item.history[0]?.at ?? 0)))))
          .child(ui.chip(t, "in-edit", tr("Ubah"), false, () => this.compose(item), { tip: tr("Ubah (E)") }))
          .child(ui.chip(t, "in-delete", this.deleting === item.id ? tr("Yakin hapus?") : tr("Hapus"), false, (cx) => this.remove(item, cx), this.deleting === item.id ? { color: t.blocked, tip: tr("Klik sekali lagi: item dan riwayatnya hilang") } : {})))
        .child(ui.title(item.title)))
      .child(ui.segments(t, "in-st", STAGES.map(([id, word, path, shade], i) => [id, tr(word), { icon: path, color: t[shade], tip: tr("Ubah status ({0})", i + 1) }]), stageOf(item)[0], (to, cx) => this.move(item, to, cx)))
      .child(this.labelRow(t))
      .when(Boolean(item.status || item.done), (el) => el.child(v_flex().flex_none().px(12).py(9).gap(4).rounded(8).border_1().border_color(item.done ? t.border : t.accent).bg(t.background)
        .child(div().text_size(11).text_color(t.dim).child(item.done ? tr("Selesai · {0}", date(item.done)) : tr("Kabar terakhir · {0} · {1}", who(item.status.by), ago(item.status.at))))
        .when(Boolean(item.status), (el) => el.child(div().text_size(13.5).font_medium().child(statusOf(item))))
        .when(Boolean(worker), (el) => el.child(h_flex().pt(4).gap(7).items_center().text_size(12).text_color(t.muted).children(ui.dot(t, worker.status))
          .child(div().min_w(0).truncate().child(`${worker.program.name} ${words[worker.status] ?? ""}`))
          .child(ui.chip(t, "in-worker", tr("Buka buruh"), false, () => { closeOverlay(props()?.overlay ?? MOD); run("agent.focus", { terminal: worker.address }); }))))))
      .child(ui.section(t, tr("Asal"), h_flex().gap(28).child(fact(tr("Dari"), called(item.from))).child(fact("Folder", item.folder ? tilde(item.folder) : "–"))))
      .child(ui.section(t, tr("Catatan"), item.note ? div().w_full().text_size(13).child(TextView.markdown(`in-note-${item.id}-${item.updated}`, item.note).selectable(true)) : ui.none(t, tr("Tanpa catatan."))))
      .child(ui.section(t, tr("Riwayat"), ...item.history.slice(0, 40).map((h) => h_flex().gap(14).items_start().text_size(12)
        .child(div().w(76).flex_none().text_color(t.dim).child(date(h.at))).child(div().flex_1().min_w(0).text_color(t.muted).child(happened(h))))));
  }

  composer(t, item) {
    const list = this.workers(item), to = this.chosen(list), ready = Boolean(to && this.text.value().trim() && !this.sending);
    return ui.composer(t)
      .child(h_flex().gap(5).items_center().children(ui.toward(t, tr("Kirim ke buruh · {0}", item.id), item.sent ? tr("terakhir ke {0}, {1}", called(item.sent.to), ago(item.sent.at)) : tr("belum pernah dikirim")))
        .children(PRESETS.map(([name, text]) => ui.chip(t, `in-p-${name}`, tr(name), false, () => { this.text.set_value(text); cache.drafts.set(item.id, text); this.problem = ""; this.text.focus(); }, { tip: text })))
        .child(ui.chip(t, "in-done", item.done ? tr("Buka lagi") : tr("Selesai"), false, (cx) => this.finish(item, cx), { icon: item.done ? null : CHROME("check"), color: item.done ? undefined : t.ansi2, tip: item.done ? tr("Buka lagi (D)") : tr("Tandai selesai (D)") })))
      .when(this.targeting, (el) => el.child(ui.menu(t, "in-workers", Math.min(234, Math.max(1, list.length) * 28 + 10))
        .children(list.map((w) => ui.worker(t, `in-w-${w.id}`, w, w.id === to?.id, () => { this.target = w.id; this.targeting = false; this.problem = ""; }, w.has ? tr("sudah memegang item ini · {0}", w.hint) : w.hint)))))
      .child(ui.area(t, this.text, this.field === "text"))
      .child(h_flex().gap(8).items_center()
        .child(ui.target(t, "in-target", to, this.known ? tr("Pilih buruh") : tr("Mencari agent…"), () => { this.targeting = !this.targeting; }))
        .child(ui.says(t, cache.manage ? "" : this.problem, to?.start ? tr("di {0}", to.hint) : to ? tr("di space {0}", to.hint) : ""))
        .child(ui.button(t, "in-send", this.sending ? tr("Mengirim…") : tr("Kirim"), (cx) => this.send(cx), { look: "main", ready, says: true, tip: tr("Kirim (⌘↩)") })));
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
          .when(!cache.form && !item, (el) => el.child(ui.blank(ui.none(t, cache.items === null ? "" : tr("Belum ada yang dipilih. Tekan N untuk mencatat sesuatu.")))))));
  }
}
