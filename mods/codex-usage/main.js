// Codex Usage: footer pill + click-to-open details dialog, after the claude-usage mod.
// Reads the login Codex itself keeps (auth.json) and asks the same usage service as its /status.
// It only reads: the login is never renewed here, because that would sign Codex out.

import { View } from "gpui-kit";
import { checking, closeOverlay, exec, layoutOptions, props, run, setShared, shared, theme, window as appWindow } from "herdr";
import { overviewDialog, statusBar } from "./views.js";
import { readUsage, statusWidth } from "./quota.js";
import { tr } from "./i18n.js";

const MOD = "codex-usage";
const DATA_KEY = "codex-usage.data";
const LOCK_KEY = "codex-usage.refreshing";
const OPTION = "codex_usage"; // the switch in Settings > Look
const USAGE = "https://chatgpt.com/backend-api/wham/usage";
const POLL_MS = 3 * 60_000;
const LOCK_MS = 20_000;

async function readLogin() {
  let auth = null;
  try {
    const r = await exec("sh", ["-c", 'cat "${CODEX_HOME:-$HOME/.codex}/auth.json"'], { timeout: 4000 });
    if (r.code === 0) auth = JSON.parse(r.stdout);
  } catch {}
  if (auth?.tokens?.access_token) return auth.tokens;
  if (auth?.OPENAI_API_KEY) throw new Error(tr("Codex masuk dengan API key, yang tidak punya batas pemakaian langganan."));
  throw new Error(tr("Tidak ada login Codex. Jalankan `codex login`, lalu masuk."));
}

// Sent from inside the app: as an argument to a program (curl), the token would show in the
// computer's process list.
async function fetchUsage(cx) {
  const login = await readLogin();
  const answer = (async () => {
    const headers = { Authorization: `Bearer ${login.access_token}`, Accept: "application/json", "User-Agent": "codex-cli" };
    if (login.account_id) headers["ChatGPT-Account-Id"] = login.account_id;
    const r = await fetch(USAGE, { headers });
    return { status: r.status, text: await r.text() };
  })();
  const late = cx.sleep(15_000).then(() => { throw new Error(tr("Permintaan pemakaian melewati batas waktu.")); });
  const { status, text } = await Promise.race([answer, late]);
  if (status === 401) throw new Error(tr("Login Codex kedaluwarsa. Jalankan `codex` sekali untuk memperbaruinya."));
  if (status !== 200) throw new Error(tr("Permintaan pemakaian gagal ({0}).", status || tr("tidak ada jawaban")));
  return readUsage(JSON.parse(text));
}

export default class CodexUsage extends View {
  init(given, cx) {
    const p = (given && Object.keys(given).length ? given : props()) || {};
    this.block = p.statusBlock || null;
    this.overlay = p.overlay || null;
    this.local = false;
    this.width = null;
    if (!this.block) this.focus = cx.focus_handle();
    if (checking()) return;
    if (!this.block) this.focus.focus();

    const snap = this.snapshot;
    if (!snap?.data || Date.now() - snap.at > (this.block ? POLL_MS : 45_000)) this.refresh(cx);
    this.fit();

    cx.timer.every(60_000, (cx) => {
      const w = appWindow();
      if (w?.visible === false) return;
      // Switched off, the block is only hidden and this copy lives on: then it asks nothing.
      if (this.block && (w?.active === false || layoutOptions()[OPTION] === false)) return;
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

  fit() {
    if (!this.block || checking()) return;
    const width = statusWidth(this.snapshot);
    if (width === this.width) return;
    this.width = width;
    run("layout.resize", { id: this.block, px: width });
  }

  refresh(cx, manual = false) {
    if (this.local || (this.refreshing && !manual)) return;
    this.local = true;
    setShared(LOCK_KEY, Date.now());
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        setShared(DATA_KEY, { at: Date.now(), data: await fetchUsage(cx), error: null });
      } catch (e) {
        const prev = this.snapshot;
        setShared(DATA_KEY, { at: prev?.at ?? Date.now(), data: prev?.data ?? null, error: String(e?.message ?? e).split("\n").at(-1) });
      } finally {
        this.local = false;
        setShared(LOCK_KEY, null);
        this.fit();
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
