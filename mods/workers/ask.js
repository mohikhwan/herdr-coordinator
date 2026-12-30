// What the agents that wait for a permission ask, and the person's answer to it.
//
// An answer is one key (or the arrows and Enter, for a prompt without numbers), sent only from a click on a card in the side panel: there is no command, key
// binding or tracker verb for it, so no agent gets a way to it here. Right before the key goes out the
// screen is read again, and nothing is sent unless it still shows the very same prompt (permit.js).
import { hc } from "herdr";
import { parse, mark } from "./permit.js";

// terminal -> { since, kind, msg, ask, mark, shown }. `shown` is when this prompt first got here.
export const asked = new Map();
// A click in the first moment was meant for what stood there before.
const SETTLE = 800;

async function json(args) {
  const r = await hc(args);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "hc");
  return JSON.parse(r.stdout);
}

// The prompt a terminal shows now, or null when it doesn't wait. The status is read on both sides of
// the screen: when it changed in between, the two may not belong together.
async function look(terminal) {
  const before = await json(["get", terminal, "--json"]);
  if (before.state !== "live" || before.status?.state !== "blocked") return null;
  const screen = (await json(["read", terminal, "--json"])).text, after = await json(["get", terminal, "--json"]);
  if (after.status?.state !== "blocked" || after.status_ms !== before.status_ms) return null;
  const { app, kind = null, msg = "" } = before.status, since = before.status_ms;
  const ask = kind === "permission" ? parse(screen, app) : null;
  return { since, kind, msg, ask, mark: ask?.whole ? mark(ask, since) : null };
}

// Reads the prompts of these terminals; true when something to draw changed.
export async function refresh(terminals) {
  let changed = false;
  for (const known of asked.keys()) if (!terminals.includes(known)) { asked.delete(known); changed = true; }
  await Promise.all(terminals.map(async (terminal) => {
    let now;
    try { now = await look(terminal); } catch { now = { since: null, kind: null, msg: "", ask: null, mark: null }; }
    const had = asked.get(terminal);
    if (!now) { if (asked.delete(terminal)) changed = true; return; }
    if (had && had.since === now.since && had.mark === now.mark && had.msg === now.msg && Boolean(had.ask) === Boolean(now.ask)) return;
    asked.set(terminal, { ...now, shown: Date.now() });
    changed = true;
  }));
  return changed;
}

// Sends the person's choice. `seen` is the card they clicked. Returns "sent", "early" (nothing was
// sent: the card had only just appeared), "changed" (nothing was sent), or "still" (sent, but the
// prompt is still there).
export async function answer(cx, terminal, seen, option) {
  if (Date.now() - seen.shown < SETTLE) return "early";
  const press = async (...keys) => { const r = await hc(["keys", terminal, ...keys]); if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "hc keys"); };
  const again = async () => { const now = await look(terminal).catch(() => null); return now?.ask?.whole && seen.mark && now.mark === seen.mark ? now : null; };
  let now = await again();
  const same = now?.ask.options.find((o) => o.n === option.n && o.text === option.text && o.kind === option.kind);
  if (!same) return "changed";
  if (now.ask.trust) {
    // Enter only goes out once the screen shows the mark on the person's own choice.
    const steps = same.n - now.ask.at;
    if (steps) {
      await press(...Array(Math.abs(steps)).fill(steps > 0 ? "down" : "up"));
      for (let i = 0; i < 6; i++) { await cx.sleep(150); now = await again(); if (!now || now.ask.at === same.n) break; }
      if (now?.ask.at !== same.n) return "changed";
    }
    await press("enter");
  } else await press(String(same.n));
  for (let i = 0; i < 8; i++) {
    await cx.sleep(300);
    const s = await json(["get", terminal, "--json"]).catch(() => null);
    if (!s || s.state !== "live" || s.status?.state !== "blocked" || s.status_ms !== now.since) return "sent";
  }
  return "still";
}
