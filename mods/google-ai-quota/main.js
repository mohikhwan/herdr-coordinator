// Google AI Quota (/quota): compact footer mini view + detailed usage overview dialog.
// Fetches live quota via `agy usage --json` and shares the latest snapshot between the
// status bar copy and the overview dialog through Herdr's shared state.

import { View } from "gpui-kit";
import {
  agents,
  checking,
  closeOverlay,
  exec,
  home,
  props,
  run,
  setShared,
  shared,
  theme,
  window as appWindow,
} from "herdr";
import { parseUsageOutput, statusWidth } from "./quota.js";
import { overviewDialog, statusBar } from "./views.js";
import { tr } from "./i18n.js";

const MOD = "google-ai-quota";
const DATA_KEY = "google-ai-quota.data";
const REFRESHING_KEY = "google-ai-quota.refreshing";

const TICK_MS = 60_000;
const DIALOG_TICK_MS = 30_000;
const POLL_IDLE_MS = 3 * 60_000;
const POLL_BUSY_MS = 60_000;
const DIALOG_STALE_MS = 45_000;
const REFRESH_LOCK_MS = 25_000;
const EXEC_TIMEOUT_MS = 25_000;

function errorText(err) {
  const raw = String(err?.message ?? err ?? tr("Kesalahan tak dikenal")).trim();
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.at(-1) || tr("Pemakaian agy tidak bisa dibaca.");
}

function isAntigravityWorking() {
  try {
    return agents().some(
      (a) =>
        a.status === "working" &&
        (a.program?.key === "antigravity" || String(a.app ?? "").toLowerCase().includes("antigravity")),
    );
  } catch {
    return false;
  }
}

async function runAgyUsage() {
  const candidates = ["agy", `${home()}/.local/bin/agy`];
  let lastErr = null;
  for (const bin of candidates) {
    try {
      const r = await exec(bin, ["usage", "--json"], { timeout: EXEC_TIMEOUT_MS });
      if (r.code !== 0) {
        const msg = (r.stderr || r.stdout || "").trim();
        throw new Error(msg || tr("agy berhenti dengan kode {0}", r.code));
      }
      return parseUsageOutput(r.stdout);
    } catch (e) {
      lastErr = e;
      const msg = String(e?.message ?? e);
      // Only fall back to the next binary path when the binary itself wasn't found.
      if (!/not found|no such file|enoent|spawn/i.test(msg)) break;
    }
  }
  throw lastErr ?? new Error(tr("agy usage tidak bisa dijalankan."));
}

async function readProfile() {
  // The most recent login is recorded in the CLI logs (the token file can lag behind a re-login).
  try {
    const r = await exec("sh", ["-c", `grep -h applyAuthResult "${home()}"/.gemini/antigravity-cli/log/cli-*.log | tail -n 1`], { timeout: 6000 });
    const m = /email=([^,\s]+), authMethod=(\w*)/.exec(r.stdout || "");
    if (m) return { email: m[1], method: m[2] || null };
  } catch {}
  try {
    const r = await exec("cat", [`${home()}/.gemini/antigravity-cli/antigravity-oauth-token`], { timeout: 4000 });
    if (r.code === 0) {
      const j = JSON.parse(r.stdout);
      if (j.id_token_email) return { email: j.id_token_email, method: j.auth_method || null };
    }
  } catch {}
  return null;
}

export default class GoogleAiQuota extends View {
  init(given, cx) {
    const p = (given && Object.keys(given).length ? given : props()) || {};
    this.block = p.statusBlock || null;
    this.overlay = p.overlay || null;
    this.barWidth = null;
    this.localRefreshing = false;

    if (!this.block) {
      this.focus = cx.focus_handle();
    }

    if (checking()) return;

    if (!this.block) {
      this.focus.focus();
      const snap = this.snapshot;
      if (!snap?.data || Date.now() - (snap.at ?? 0) >= DIALOG_STALE_MS) {
        this.refresh(cx, false);
      }
      // Keep live countdown labels fresh while the dialog is open.
      cx.timer.every(DIALOG_TICK_MS, (cx) => {
        if (appWindow()?.visible !== false) cx.notify();
      });
      return;
    }

    // Status bar copy: load on start if empty or stale, then poll gently.
    const snap = this.snapshot;
    if (!snap?.data || Date.now() - (snap.at ?? 0) >= POLL_BUSY_MS) {
      this.refresh(cx, false);
    }
    this.syncWidth();

    cx.timer.every(TICK_MS, (cx) => {
      const win = appWindow();
      if (win?.visible === false || win?.active === false) return;
      const cur = this.snapshot;
      const interval = isAntigravityWorking() ? POLL_BUSY_MS : POLL_IDLE_MS;
      if (!cur?.at || Date.now() - cur.at >= interval) {
        this.refresh(cx, false);
      } else {
        // Refresh relative timestamps/tooltips occasionally.
        cx.notify();
      }
    });
  }

  get snapshot() {
    const val = shared(DATA_KEY);
    return val && typeof val === "object" ? val : null;
  }

  get refreshing() {
    if (this.localRefreshing) return true;
    const lockAt = shared(REFRESHING_KEY);
    return typeof lockAt === "number" && Date.now() - lockAt < REFRESH_LOCK_MS;
  }

  syncWidth() {
    if (!this.block || checking()) return;
    const width = statusWidth(this.snapshot, this.refreshing);
    if (width !== this.barWidth) {
      this.barWidth = width;
      run("layout.resize", { id: this.block, px: width });
    }
  }

  refresh(cx, manual = false) {
    if (this.refreshing && !manual) return;
    if (this.localRefreshing) return;
    this.localRefreshing = true;
    setShared(REFRESHING_KEY, Date.now());
    this.syncWidth();
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const [data, profile] = await Promise.all([runAgyUsage(), readProfile()]);
        setShared(DATA_KEY, {
          profile: profile ?? this.snapshot?.profile ?? null,
          ok: true,
          at: Date.now(),
          data,
          error: null,
        });
      } catch (e) {
        const prev = this.snapshot;
        setShared(DATA_KEY, {
          ok: false,
          profile: prev?.profile ?? null,
          at: prev?.at ?? Date.now(),
          data: prev?.data ?? null,
          error: errorText(e),
        });
      } finally {
        this.localRefreshing = false;
        setShared(REFRESHING_KEY, null);
        this.syncWidth();
        cx.notify();
      }
    });
  }

  openOverview() {
    run("mod.open", { name: MOD });
  }

  close() {
    if (this.overlay) closeOverlay(this.overlay);
  }

  onKey(e, cx) {
    const key = e.keystroke;
    if (key === "escape") {
      cx.stop_propagation();
      this.close();
    } else if (key === "r") {
      cx.stop_propagation();
      this.refresh(cx, true);
    }
  }

  render() {
    const t = theme();
    if (this.block) {
      return statusBar(this, t);
    }
    return overviewDialog(this, t);
  }
}
