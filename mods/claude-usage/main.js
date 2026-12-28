// Claude Usage: footer pill + click-to-open details dialog.
// Reads the Claude Code OAuth token (macOS keychain or ~/.claude/.credentials.json)
// and queries Anthropic's OAuth usage endpoint. Snapshot is shared via Herdr shared state.

import { View } from "gpui-kit";
import { checking, closeOverlay, exec, home, props, run, setShared, shared, theme, window as appWindow } from "herdr";
import { overviewDialog, statusBar } from "./views.js";

const MOD = "claude-usage";
const DATA_KEY = "claude-usage.data";
const LOCK_KEY = "claude-usage.refreshing";
const POLL_MS = 3 * 60_000;
const LOCK_MS = 20_000;

const ROWS = [
  ["five_hour", "Session", "5 hours"],
  ["seven_day", "Weekly", "All models"],
  ["seven_day_sonnet", "Weekly Sonnet", "Sonnet only"],
  ["seven_day_opus", "Weekly Opus", "Opus only"],
];

async function readToken() {
  try {
    const r = await exec("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], { timeout: 8000 });
    if (r.code === 0 && r.stdout.trim()) return JSON.parse(r.stdout.trim()).claudeAiOauth;
  } catch {}
  try {
    const r = await exec("cat", [`${home()}/.claude/.credentials.json`], { timeout: 4000 });
    if (r.code === 0) return JSON.parse(r.stdout).claudeAiOauth;
  } catch {}
  throw new Error("No Claude Code login found. Run `claude` and sign in.");
}

const cap = (x) => (x ? String(x).replace(/^claude_/, "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : null);

async function fetchProfile(oauth) {
  try {
    const r = await exec("curl", ["-sS", "--max-time", "10",
      "-H", `Authorization: Bearer ${oauth.accessToken}`, "-H", "anthropic-beta: oauth-2025-04-20",
      "https://api.anthropic.com/api/oauth/profile"], { timeout: 15_000 });
    const j = JSON.parse(r.stdout);
    if (!j?.account) return null;
    return {
      name: j.account.display_name || j.account.full_name || null,
      email: j.account.email || null,
      org: j.organization?.name || null,
      plan: cap(j.organization?.organization_type) || cap(oauth.subscriptionType),
      seat: cap(j.organization?.seat_tier),
      status: j.organization?.subscription_status || null,
    };
  } catch { return null; }
}

async function fetchUsage() {
  const oauth = await readToken();
  if (!oauth?.accessToken) throw new Error("Claude login has no access token.");
  const profilePromise = fetchProfile(oauth);
  const r = await exec(
    "curl",
    ["-sS", "--max-time", "15", "-w", "\n%{http_code}",
     "-H", `Authorization: Bearer ${oauth.accessToken}`,
     "-H", "anthropic-beta: oauth-2025-04-20",
     "-H", "Accept: application/json",
     "https://api.anthropic.com/api/oauth/usage"],
    { timeout: 20_000 },
  );
  const out = (r.stdout || "").trimEnd();
  const nl = out.lastIndexOf("\n");
  const code = Number(out.slice(nl + 1));
  const body = out.slice(0, nl);
  if (code === 401) throw new Error("Claude token expired. Run `claude` once to refresh it.");
  if (code !== 200) throw new Error(`Usage request failed (${code || r.stderr?.trim() || "no response"}).`);
  const j = JSON.parse(body);
  const buckets = [];
  for (const [key, title, sub] of ROWS) {
    const b = j[key];
    if (b && typeof b.utilization === "number") {
      buckets.push({ key, title, sub, used: Math.round(b.utilization), resetsAt: b.resets_at ? Date.parse(b.resets_at) : null });
    }
  }
  const profile = (await profilePromise) ?? { name: null, email: null, org: null, plan: cap(oauth.subscriptionType), seat: null, status: null };
  return { plan: profile.plan, profile, buckets };
}

export default class ClaudeUsage extends View {
  init(given, cx) {
    const p = (given && Object.keys(given).length ? given : props()) || {};
    this.block = p.statusBlock || null;
    this.overlay = p.overlay || null;
    this.local = false;
    if (!this.block) this.focus = cx.focus_handle();
    if (checking()) return;
    if (!this.block) this.focus.focus();

    const snap = this.snapshot;
    if (!snap?.data || Date.now() - snap.at > (this.block ? POLL_MS : 45_000)) this.refresh(cx);

    cx.timer.every(60_000, (cx) => {
      const w = appWindow();
      if (w?.visible === false) return;
      if (this.block && w?.active === false) return;
      const s = this.snapshot;
      if (this.block && (!s?.at || Date.now() - s.at >= POLL_MS)) this.refresh(cx);
      else cx.notify();
    });
  }

  get snapshot() { const v = shared(DATA_KEY); return v && typeof v === "object" ? v : null; }
  get refreshing() {
    if (this.local) return true;
    const at = shared(LOCK_KEY);
    return typeof at === "number" && Date.now() - at < LOCK_MS;
  }

  refresh(cx, manual = false) {
    if (this.local || (this.refreshing && !manual)) return;
    this.local = true;
    setShared(LOCK_KEY, Date.now());
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        setShared(DATA_KEY, { at: Date.now(), data: await fetchUsage(), error: null });
      } catch (e) {
        const prev = this.snapshot;
        setShared(DATA_KEY, { at: prev?.at ?? Date.now(), data: prev?.data ?? null, error: String(e?.message ?? e).split("\n").at(-1) });
      } finally {
        this.local = false;
        setShared(LOCK_KEY, null);
        cx.notify();
      }
    });
  }

  openOverview() { run("mod.open", { name: MOD }); }

  close() { if (this.overlay) closeOverlay(this.overlay); }

  onKey(e, cx) {
    if (e.keystroke === "escape") { cx.stop_propagation(); this.close(); }
    else if (e.keystroke === "r") { cx.stop_propagation(); this.refresh(cx, true); }
  }

  render() {
    return this.block ? statusBar(this, theme()) : overviewDialog(this, theme());
  }
}
