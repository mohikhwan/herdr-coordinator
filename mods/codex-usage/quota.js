// What the Codex views count with. The look and the rules (what is left, not what is used;
// green, amber, red) are the google-ai-quota mod's.

import { tr, mark, retell } from "./i18n.js";

export const COLORS = { ok: "#3fae6a", warn: "#e3a23a", low: "#e5534b" };

const MONTHS = [mark("Jan"), mark("Feb"), mark("Mar"), mark("Apr"), mark("Mei"), mark("Jun"), mark("Jul"), mark("Agu"), mark("Sep"), mark("Okt"), mark("Nov"), mark("Des")];
const HOUR = 3600, DAY = 86_400;

// A window by its length, not by its place: which plan has which windows is the service's to say.
function lengthShort(seconds) {
  if (!(seconds > 0)) return "quota";
  return seconds % DAY === 0 ? `${seconds / DAY}d` : `${Math.max(1, Math.round(seconds / HOUR))}h`;
}

function lengthTitle(seconds) {
  if (seconds === 5 * HOUR) return tr("Jendela 5 jam");
  if (seconds === 7 * DAY) return tr("Batas mingguan");
  return tr("Jendela {0}", lengthShort(seconds));
}

export const windowShort = (b) => lengthShort(b.seconds);
export const windowTitle = (b) => (b.limit ? `${b.limit === "review" ? tr("Tinjauan kode") : b.limit} · ${lengthTitle(b.seconds)}` : lengthTitle(b.seconds));

const cap = (x) => (x ? String(x).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : null);

function windowsOf(rate, limit = null) {
  return ["primary_window", "secondary_window"].map((k) => rate?.[k]).filter((w) => typeof w?.used_percent === "number").map((w) => {
    const seconds = w.limit_window_seconds ?? 0;
    // An untouched window hasn't begun: its reset moves along with the clock, so there is none to show.
    const begun = w.used_percent > 0 || (w.reset_after_seconds ?? 0) < seconds;
    return { key: `${limit ?? "codex"}-${seconds}`, limit, seconds, used: Math.round(w.used_percent), resetsAt: begun && w.reset_at ? w.reset_at * 1000 : null };
  });
}

// The service's answer as the snapshot keeps it. `limit` is null for Codex's own limits, "review"
// for code review's, else the name of a model with limits of its own.
export function readUsage(j) {
  const buckets = [
    ...windowsOf(j?.rate_limit),
    ...windowsOf(j?.code_review_rate_limit, "review"),
    ...(j?.additional_rate_limits ?? []).flatMap((x) => windowsOf(x?.rate_limit, x?.limit_name || x?.metered_feature || "Codex")),
  ];
  const plan = cap(j?.plan_type);
  return { plan, profile: { name: null, email: j?.email ?? null, plan }, buckets };
}

// The pill has room for Codex's own two.
export const miniOf = (buckets) => buckets.filter((b) => !b.limit).slice(0, 2);

// The same widths as the google-ai-quota pill.
export function statusWidth(snap) {
  const n = miniOf(bucketsOf(snap?.data)).length;
  return n > 1 ? 192 : n ? 124 : 108;
}

// The snapshot's buckets as the views draw them.
export function bucketsOf(data) {
  return (data?.buckets ?? []).map((b) => {
    const usedPct = Math.max(0, Math.min(100, b.used));
    return { ...b, usedPct, remainingPct: 100 - usedPct, resetTimeMs: b.resetsAt ?? null };
  });
}

export function summarize(buckets, now = Date.now()) {
  if (!buckets.length) return null;
  const lowest = buckets.reduce((a, b) => (b.remainingPct < a.remainingPct ? b : a));
  const next = buckets.filter((b) => b.resetTimeMs > now).sort((a, b) => a.resetTimeMs - b.resetTimeMs)[0] ?? null;
  return { lowest, next };
}

export function quotaLevel(pct) {
  if (pct == null || !Number.isFinite(pct)) return "unknown";
  if (pct <= 20) return "low";
  if (pct <= 50) return "warn";
  return "ok";
}

export function levelColor(pct, t) {
  const level = quotaLevel(pct);
  if (level === "low") return t?.blocked || COLORS.low;
  if (level === "warn") return COLORS.warn;
  if (level === "ok") return COLORS.ok;
  return t?.muted || "#888888";
}

export function healthLabel(pct) {
  const level = quotaLevel(pct);
  if (level === "low") return tr("Hampir habis");
  if (level === "warn") return tr("Sedang");
  if (level === "ok") return tr("Aman");
  return tr("Tidak diketahui");
}

export function formatCountdown(resetTimeMs, now = Date.now()) {
  if (!Number.isFinite(resetTimeMs)) return null;
  const diff = resetTimeMs - now;
  if (diff <= 0) return tr("Segera diperbarui");
  const totalMins = Math.floor(diff / 60_000);
  if (totalMins < 1) return "<1m";
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return hours > 0 ? tr("{0} hari {1} jam", days, hours) : tr("{0} hari", days);
  if (hours > 0) return mins > 0 ? tr("{0} jam {1} mnt", hours, mins) : tr("{0} jam", hours);
  return tr("{0} mnt", mins);
}

export function formatResetClock(resetTimeMs, now = Date.now()) {
  if (!Number.isFinite(resetTimeMs)) return null;
  const d = new Date(resetTimeMs);
  const cur = new Date(now);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const sameDay =
    d.getFullYear() === cur.getFullYear() &&
    d.getMonth() === cur.getMonth() &&
    d.getDate() === cur.getDate();
  if (sameDay) return tr("Hari ini {0}:{1}", hh, mm);
  const tomorrow = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  if (isTomorrow) return tr("Besok {0}:{1}", hh, mm);
  return tr("{1} {0}, {2}:{3}", tr(MONTHS[d.getMonth()]), d.getDate(), hh, mm);
}

export function formatClock(ms) {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

export function formatAgo(at, now = Date.now()) {
  if (!Number.isFinite(at)) return tr("belum pernah");
  const sec = Math.max(0, Math.floor((now - at) / 1000));
  if (sec < 30) return tr("baru saja");
  if (sec < 60) return tr("{0} dtk lalu", sec);
  const min = Math.floor(sec / 60);
  if (min < 60) return tr("{0} mnt lalu", min);
  const hr = Math.floor(min / 60);
  if (hr < 24) return tr("{0} jam lalu", hr);
  return tr("{0} hari lalu", Math.floor(hr / 24));
}

export function buildTooltip(snap, now = Date.now()) {
  const buckets = bucketsOf(snap?.data);
  if (!buckets.length) return snap?.error ? tr("Codex Usage — {0}\nKlik untuk detail · Klik kanan untuk memperbarui", retell(snap.error)) : tr("Codex Usage\nKlik untuk ringkasan · Klik kanan untuk memperbarui");
  return ["Codex Usage", "",
    ...buckets.map((b) => { const cd = formatCountdown(b.resetTimeMs, now); return tr("  {0}: sisa {1}%{2}", windowTitle(b), b.remainingPct, cd ? tr(" · reset {0} lagi", cd) : ""); }),
    "", tr("Diperbarui {0} · Klik untuk ringkasan · Klik kanan untuk memperbarui", formatAgo(snap.at, now))].join("\n");
}
