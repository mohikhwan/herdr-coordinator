// Pure parsing, formatting, and layout helpers for Google AI / Antigravity quota (`agy usage --json`).

import { tr, mark, retell } from "./i18n.js";

const MONTHS = [mark("Jan"), mark("Feb"), mark("Mar"), mark("Apr"), mark("Mei"), mark("Jun"), mark("Jul"), mark("Agu"), mark("Sep"), mark("Okt"), mark("Nov"), mark("Des")];

export const COLORS = {
  ok: "#3fae6a",
  warn: "#e3a23a",
  low: "#e5534b",
  gemini: "#4c8df6",
  thirdParty: "#9b87f5",
};

export function clampPct(fraction) {
  const n = Number(fraction);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n * 100)));
}

export function extractModels(description) {
  if (typeof description !== "string" || !description.trim()) return [];
  const cleaned = description.replace(/^models\s+within\s+this\s+group:\s*/i, "").trim();
  if (!cleaned) return [];
  return cleaned
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function windowOrder(windowKey) {
  if (windowKey === "5h") return 0;
  if (windowKey === "daily" || windowKey === "24h") return 1;
  if (windowKey === "weekly" || windowKey === "7d") return 2;
  return 3;
}

export function windowShort(bucket) {
  const w = String(bucket?.window ?? "").toLowerCase();
  const n = String(bucket?.name ?? "").toLowerCase();
  if (w === "5h" || n.includes("five hour") || n.includes("5-hour") || n.includes("5h")) return "5h";
  if (w === "weekly" || w === "7d" || n.includes("weekly") || n.includes("week")) return "7d";
  if (w === "daily" || w === "24h" || n.includes("daily")) return "24h";
  return w || "quota";
}

export function windowTitle(bucket) {
  const w = windowShort(bucket);
  if (w === "5h") return tr("Jendela 5 jam");
  if (w === "7d") return tr("Batas mingguan");
  if (w === "24h") return tr("Batas harian");
  return bucket?.name || tr("Batas kuota");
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

function normalizeBucket(raw) {
  const fraction = Number(raw?.remaining_fraction);
  const remainingFraction = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const remainingPct = clampPct(remainingFraction);
  const usedPct = Math.max(0, 100 - remainingPct);
  const resetIso = typeof raw?.reset_time === "string" && raw.reset_time.trim() ? raw.reset_time.trim() : null;
  const parsedMs = resetIso ? Date.parse(resetIso) : NaN;
  return {
    id: String(raw?.id || `${raw?.window || "bucket"}-${raw?.name || ""}`),
    name: String(raw?.name || "Limit Remaining"),
    description: typeof raw?.description === "string" ? raw.description.trim() : "",
    window: String(raw?.window || "").toLowerCase(),
    remainingFraction,
    remainingPct,
    usedPct,
    resetTimeIso: resetIso,
    resetTimeMs: Number.isFinite(parsedMs) ? parsedMs : null,
  };
}

function parseTsvFallback(text) {
  if (typeof text !== "string" || !text.trim()) return [];
  const byGroup = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split("\t");
    if (parts.length < 3) continue;
    const [groupName, bucketName, pctStr, resetIso] = parts;
    const pctNum = parseFloat(String(pctStr).replace("%", "").trim());
    if (!Number.isFinite(pctNum)) continue;
    const lower = bucketName.toLowerCase();
    const win = lower.includes("five hour") || lower.includes("5h")
      ? "5h"
      : lower.includes("weekly")
        ? "weekly"
        : "other";
    if (!byGroup.has(groupName)) {
      byGroup.set(groupName, { name: groupName, description: "", models: [], buckets: [] });
    }
    byGroup.get(groupName).buckets.push(
      normalizeBucket({
        id: `${groupName}-${win}`,
        name: bucketName,
        window: win,
        remaining_fraction: pctNum / 100,
        reset_time: resetIso?.trim() || undefined,
      }),
    );
  }
  return [...byGroup.values()].map((g) => ({
    ...g,
    buckets: g.buckets.sort((a, b) => windowOrder(a.window) - windowOrder(b.window)),
  }));
}

export function parseUsageOutput(stdout) {
  const trimmed = String(stdout ?? "").trim();
  if (!trimmed) throw new Error(tr("agy usage tidak memberi jawaban."));
  // Strip any leading non-JSON lines if CLI emitted warnings before JSON.
  const firstBrace = trimmed.indexOf("{");
  const jsonText = firstBrace >= 0 ? trimmed.slice(firstBrace) : trimmed;
  const payload = JSON.parse(jsonText);
  if (payload?.status && payload.status !== "SUCCESS") {
    throw new Error(payload?.error || payload?.response || tr("agy usage menjawab {0}", payload.status));
  }
  const data = payload?.command?.data;
  let groups = [];
  if (Array.isArray(data?.groups) && data.groups.length > 0) {
    groups = data.groups.map((g) => {
      const buckets = (Array.isArray(g?.buckets) ? g.buckets : [])
        .map(normalizeBucket)
        .sort((a, b) => windowOrder(a.window) - windowOrder(b.window));
      return {
        name: String(g?.name || "Models"),
        description: typeof g?.description === "string" ? g.description.trim() : "",
        models: extractModels(g?.description),
        buckets,
      };
    });
  } else if (typeof payload?.response === "string") {
    groups = parseTsvFallback(payload.response);
  }

  if (!groups.length) {
    throw new Error(tr("Tidak ada grup kuota dalam jawaban agy usage."));
  }

  return {
    description: typeof data?.description === "string" ? data.description.trim() : "",
    groups,
  };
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

// Picks the primary group (Gemini Models first, else first group) and summarizes overall status.
export function summarizeQuota(data, now = Date.now()) {
  const groups = data?.groups ?? [];
  if (!groups.length) return null;
  const primary = groups.find((g) => /gemini/i.test(g.name)) ?? groups[0];
  const allBuckets = [];
  for (const g of groups) {
    for (const b of g.buckets ?? []) {
      allBuckets.push({ group: g.name, bucket: b });
    }
  }
  if (!allBuckets.length) return null;

  let lowest = allBuckets[0];
  let soonestReset = null;
  for (const entry of allBuckets) {
    if (entry.bucket.remainingPct < lowest.bucket.remainingPct) {
      lowest = entry;
    }
    if (entry.bucket.resetTimeMs != null && entry.bucket.resetTimeMs > now) {
      if (!soonestReset || entry.bucket.resetTimeMs < soonestReset.bucket.resetTimeMs) {
        soonestReset = entry;
      }
    }
  }

  return {
    primary,
    miniBuckets: (primary.buckets ?? []).slice(0, 2),
    lowest,
    soonestReset,
    allBuckets,
  };
}

export function statusWidth(snapshot, loading) {
  const summary = summarizeQuota(snapshot?.data);
  if (!summary) return loading ? 114 : 108;
  const count = summary.miniBuckets.length;
  if (count <= 1) return 124;
  return 192;
}

export function buildTooltip(snapshot, now = Date.now()) {
  if (!snapshot?.data?.groups?.length) {
    if (snapshot?.error) return tr("Google AI Quota — {0}\nKlik untuk detail · Klik kanan untuk memperbarui", retell(snapshot.error));
    return tr("Google AI Quota (/quota)\nKlik untuk ringkasan · Klik kanan untuk memperbarui");
  }
  const lines = ["Google AI Quota (/quota)"];
  for (const group of snapshot.data.groups) {
    lines.push("");
    lines.push(group.name);
    for (const b of group.buckets) {
      const cd = formatCountdown(b.resetTimeMs, now);
      const resetNote = cd ? tr(" · reset {0} lagi", cd) : "";
      lines.push(tr("  {0}: sisa {1}%{2}", windowTitle(b), b.remainingPct, resetNote));
    }
  }
  lines.push("");
  lines.push(tr("Diperbarui {0} · Klik untuk ringkasan · Klik kanan untuk memperbarui", formatAgo(snapshot.at, now)));
  return lines.join("\n");
}
