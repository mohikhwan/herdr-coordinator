// What the Claude views count with. The look and the rules (what is left, not what is used;
// green, amber, red) are the google-ai-quota mod's.

export const COLORS = { ok: "#3fae6a", warn: "#e3a23a", low: "#e5534b" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WINDOWS = { five_hour: ["5h", "5-Hour Window"], seven_day: ["7d", "Weekly Limit"], seven_day_sonnet: ["7d", "Weekly Sonnet"], seven_day_opus: ["7d", "Weekly Opus"] };

export const windowShort = (b) => WINDOWS[b.key]?.[0] ?? "quota";
export const windowTitle = (b) => WINDOWS[b.key]?.[1] ?? b.title;

// The snapshot's buckets (used, resetsAt: other mods read them too) as the views draw them.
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
  if (level === "low") return "Running low";
  if (level === "warn") return "Moderate";
  if (level === "ok") return "Healthy";
  return "Unknown";
}

export function formatCountdown(resetTimeMs, now = Date.now()) {
  if (!Number.isFinite(resetTimeMs)) return null;
  const diff = resetTimeMs - now;
  if (diff <= 0) return "Refreshing soon";
  const totalMins = Math.floor(diff / 60_000);
  if (totalMins < 1) return "<1m";
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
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
  if (sameDay) return `Today ${hh}:${mm}`;
  const tomorrow = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  if (isTomorrow) return `Tomorrow ${hh}:${mm}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${hh}:${mm}`;
}

export function formatClock(ms) {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

export function formatAgo(at, now = Date.now()) {
  if (!Number.isFinite(at)) return "never";
  const sec = Math.max(0, Math.floor((now - at) / 1000));
  if (sec < 30) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function buildTooltip(snap, now = Date.now()) {
  const buckets = bucketsOf(snap?.data);
  if (!buckets.length) return snap?.error ? `Claude Usage — ${snap.error}\nClick for details · Right-click to refresh` : "Claude Usage\nClick for overview · Right-click to refresh";
  return ["Claude Usage", "",
    ...buckets.map((b) => { const cd = formatCountdown(b.resetTimeMs, now); return `  ${windowTitle(b)}: ${b.remainingPct}% left${cd ? ` · resets in ${cd}` : ""}`; }),
    "", `Updated ${formatAgo(snap.at, now)} · Click for overview · Right-click to refresh`].join("\n");
}
