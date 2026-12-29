// Puts something in the person's inbox as a todo, for later: nothing is given to a worker here.
// Edit shared-ui/inbox-item.js, then run shared-ui/sync.py: each mod has its own copy.
//
// inbox.py is the only writer of the inbox; this only reads its file, to see what is there.
import { h_flex } from "gpui-base";
import { exec, appHome, readTextFile, watchFolder, notify, run, setShared } from "herdr";
import { chip, says } from "./modal.js";
import { tr } from "./i18n.js";

const DIR = `${appHome()}/inbox`;
const SCRIPT = `${appHome()}/mods/inbox/inbox.py`;

// The items still open, or [] when there is no inbox yet.
async function open() {
  const text = await readTextFile(`${DIR}/inbox.json`);
  return text ? JSON.parse(text).items.filter((i) => !i.done) : [];
}

const exact = (text) => `${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`;

// The open item about a thing: one named after its key, or one from the same menu that still has
// its link. The key and the link must end there: #1 is not #10. `byLink`: the key names no one thing.
function about(items, { key, url, from, byLink }) {
  const named = new RegExp(`^${exact(key)}`), linked = new RegExp(exact(url));
  return (items ?? []).find((i) => (!byLink && named.test(i.title)) || (i.from === from && linked.test(i.note))) ?? null;
}

// Returns the new item's id. Every value is an argument of its own, never part of a shell line.
async function add({ key, title, note, from, folder }) {
  const r = await exec("python3", [SCRIPT, "--dir", DIR, "add", `--note=${note}`, "--kind=todo", `--from=${from}`, `--folder=${folder ?? ""}`,
    [...`${key}: ${title}`].slice(0, 480).join("")], { timeout: 15000 });
  const id = r.stdout.trim();
  if (r.code !== 0 || !/^i\d+$/.test(id)) throw new Error(/^inbox: (.+)$/m.exec(r.stderr)?.[1] ?? tr("pencatat Inbox (mods/inbox/inbox.py) tidak bisa dijalankan"));
  return id;
}

const say = (e) => String(e?.message ?? e).replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim().replace(/^Error: /, "");

// Keeps view.inbox: { items, filing, failed }. Call it once, from init.
export function follow(view, cx) {
  view.inbox = { items: null, filing: null, failed: null };
  cx.spawn(async (cx) => {
    for (;;) {
      try { view.inbox.items = await open(); } catch (e) { console.log(`inbox: ${say(e)}`); }
      cx.notify();
      try { await watchFolder(DIR); } catch { await cx.sleep(5000); }
    }
  });
}

// Puts `it` ({ key, title, url, note, from, folder, byLink }) in the inbox, unless an open item is about it.
export function file(view, it, cx) {
  const box = view.inbox;
  if (box.filing) return;
  box.filing = it.key;
  box.failed = null;
  cx.spawn(async (cx) => {
    try {
      box.items = await open();
      const had = about(box.items, it);
      if (had) notify({ title: tr("{0} sudah ada di Inbox", it.key), body: tr("{0} · tidak dibuat lagi", had.id), level: "info" });
      else {
        const id = await add(it);
        box.items = await open();
        notify({ title: tr("{0} dikirim ke Inbox", it.key), body: tr("{0} · belum dikirim ke buruh", id), level: "success" });
      }
    } catch (e) {
      box.failed = { key: it.key, text: tr("Tidak terkirim: {0}", say(e)) };
      notify({ title: tr("{0} tidak terkirim ke Inbox", it.key), body: say(e), level: "error" });
    }
    box.filing = null;
    cx.notify();
  });
}

// Closes the dashboard, with `leave`, and opens the inbox at an item.
export function show(id, leave) {
  setShared("inbox.ask", id);
  leave();
  run("mod.open", { name: "inbox" });
}

// The button under an item's title.
export function button(view, t, id, it, leave) {
  const box = view.inbox ?? {}, had = about(box.items, it), busy = box.filing === it.key;
  return h_flex().pt(4).gap(10).items_center()
    .child(chip(t, id, had ? tr("Sudah di Inbox · {0}", had.id) : busy ? tr("Mengirim…") : tr("Kirim ke Inbox"), Boolean(had), (cx) => {
      if (had) show(had.id, leave); else file(view, it, cx);
    }, { icon: "mods/inbox/inbox.svg", tip: had ? tr("Buka item ini di Inbox") : tr("Kirim ke Inbox sebagai todo, tanpa menugaskan buruh") }))
    .when(box.failed?.key === it.key && !had, (el) => el.child(says(t, box.failed.text)));
}
