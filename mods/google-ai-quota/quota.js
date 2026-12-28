// Pure parsing, formatting, and layout helpers for Google AI / Antigravity quota (`agy usage --json`).

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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
  if (w === "5h") return "5-Hour Window";
  if (w === "7d") return "Weekly Limit";
  if (w === "24h") return "Daily Limit";
  return bucket?.name || "Quota Limit";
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
  if (!trimmed) throw new Error("Empty response from agy usage.");
  // Strip any leading non-JSON lines if CLI emitted warnings before JSON.
  const firstBrace = trimmed.indexOf("{");
  const jsonText = firstBrace >= 0 ? trimmed.slice(firstBrace) : trimmed;
  const payload = JSON.parse(jsonText);
  if (payload?.status && payload.status !== "SUCCESS") {
    throw new Error(payload?.error || payload?.response || `agy usage returned ${payload.status}`);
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
    throw new Error("No quota groups found in agy usage output.");
  }

  return {
    description: typeof data?.description === "string" ? data.description.trim() : "",
    groups,
  };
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
    if (snapshot?.error) return `Google AI Quota — ${snapshot.error}\nClick for details · Right-click to refresh`;
    return "Google AI Quota (/quota)\nClick for overview · Right-click to refresh";
  }
  const lines = ["Google AI Quota (/quota)"];
  for (const group of snapshot.data.groups) {
    lines.push("");
    lines.push(group.name);
    for (const b of group.buckets) {
      const cd = formatCountdown(b.resetTimeMs, now);
      const resetNote = cd ? ` · resets in ${cd}` : "";
      lines.push(`  ${windowTitle(b)}: ${b.remainingPct}% left${resetNote}`);
    }
  }
  lines.push("");
  lines.push(`Updated ${formatAgo(snapshot.at, now)} · Click for overview · Right-click to refresh`);
  return lines.join("\n");
}
