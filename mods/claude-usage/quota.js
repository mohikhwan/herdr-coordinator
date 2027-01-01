// What the Claude views count with. The look and the rules (what is left, not what is used;
// green, amber, red) are the google-ai-quota mod's.

import { tr, mark, retell } from "./i18n.js";

export const COLORS = { ok: "#3fae6a", warn: "#e3a23a", low: "#e5534b" };

const MONTHS = [mark("Jan"), mark("Feb"), mark("Mar"), mark("Apr"), mark("Mei"), mark("Jun"), mark("Jul"), mark("Agu"), mark("Sep"), mark("Okt"), mark("Nov"), mark("Des")];
const WINDOWS = { five_hour: ["5h", mark("Jendela 5 jam")], seven_day: ["7d", mark("Batas mingguan")], seven_day_sonnet: ["7d", mark("Sonnet mingguan")], seven_day_opus: ["7d", mark("Opus mingguan")] };

export const windowShort = (b) => WINDOWS[b.key]?.[0] ?? "quota";
export const windowTitle = (b) => (WINDOWS[b.key] ? tr(WINDOWS[b.key][1]) : b.title);

// The snapshot's buckets (used, resetsAt: other mods read them too) as the views draw them.
export function bucketsOf(data) {
  return (data?.buckets ?? []).map((b) => {
    const usedPct = Math.max(0, Math.min(100, b.used));
    return { ...b, usedPct, remainingPct: 100 - usedPct, resetTimeMs: b.resetsAt ?? null };
  });
}

// The pill has room for the session and the week.
export const miniOf = (buckets) => buckets.filter((b) => b.key === "five_hour" || b.key === "seven_day");

// The same widths as the google-ai-quota pill.
export function statusWidth(snap) {
  const n = miniOf(bucketsOf(snap?.data)).length;
  return n > 1 ? 192 : n ? 124 : 108;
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
  if (!buckets.length) return snap?.error ? tr("Claude Usage — {0}\nKlik untuk detail · Klik kanan untuk memperbarui", retell(snap.error)) : tr("Claude Usage\nKlik untuk ringkasan · Klik kanan untuk memperbarui");
  return ["Claude Usage", "",
    ...buckets.map((b) => { const cd = formatCountdown(b.resetTimeMs, now); return tr("  {0}: sisa {1}%{2}", windowTitle(b), b.remainingPct, cd ? tr(" · reset {0} lagi", cd) : ""); }),
    "", tr("Diperbarui {0} · Klik untuk ringkasan · Klik kanan untuk memperbarui", formatAgo(snap.at, now))].join("\n");
}
