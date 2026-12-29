import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";
import {
  COLORS,
  buildTooltip,
  formatAgo,
  formatClock,
  formatCountdown,
  formatResetClock,
  healthLabel,
  levelColor,
  summarizeQuota,
  windowShort,
  windowTitle,
} from "./quota.js";
import { tr, retell } from "./i18n.js";

const MONO = () => settings()?.font_family || "Geist Mono";
const SPINNER = "mods/workspace-chrome/spinner.svg";
const REFRESH_ICON = "mods/google-ai-quota/refresh.svg";
const CLOCK_ICON = "mods/workspace-chrome/clock.svg";
const CLOSE_ICON = "mods/workspace-chrome/x.svg";

function miniBar(pct, color, t, width = 18) {
  return div()
    .w(width)
    .h(3)
    .flex_none()
    .rounded(1.5)
    .bg(t.hover)
    .overflow_hidden()
    .child(div().h_full().w(`${Math.max(0, Math.min(100, pct))}%`).rounded(1.5).bg(color));
}

function miniBucketItem(b, t, mono) {
  const color = levelColor(b.remainingPct, t);
  return h_flex()
    .flex_none()
    .items_center()
    .gap(4)
    .child(div().text_size(10.5).text_color(t.dim).child(windowShort(b)))
    .child(miniBar(b.remainingPct, color, t, 18))
    .child(
      div()
        .font_family(mono)
        .text_size(11)
        .font_semibold()
        .text_color(b.remainingPct <= 50 ? color : t.foreground)
        .child(`${b.remainingPct}%`),
    );
}

export function statusBar(v, t) {
  const now = Date.now();
  const snap = v.snapshot;
  const summary = summarizeQuota(snap?.data, now);
  const mono = MONO();
  const loading = v.refreshing;

  const pill = h_flex()
    .id("google-ai-quota-pill")
    .h(22)
    .w_full()
    .min_w(0)
    .px(7)
    .gap(6)
    .items_center()
    .justify_center()
    .rounded(5)
    .cursor_pointer()
    .role("button")
    .accessibility_label(tr("Buka ringkasan kuota Google AI"))
    .tooltip(buildTooltip(snap, now))
    .hover((s) => s.bg(t.hover))
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      v.refresh(cx, true);
    })
    .on_click((_e, cx) => {
      cx.stop_propagation();
      v.openOverview();
    });

  // Left icon: Antigravity logo or spinner while refreshing
  pill.child(
    loading
      ? svg(SPINNER).size(12).flex_none().text_color(t.accent).spin(900)
      : image("icons/antigravity.svg").size(13).flex_none(),
  );

  if (summary && summary.miniBuckets.length > 0) {
    for (let i = 0; i < summary.miniBuckets.length; i++) {
      if (i > 0) {
        pill.child(div().w(1).h(9).flex_none().bg(t.border));
      }
      pill.child(miniBucketItem(summary.miniBuckets[i], t, mono));
    }
  } else if (loading) {
    pill.child(div().text_size(11).text_color(t.muted).child("Quota…"));
  } else if (snap?.error) {
    pill.child(div().text_size(11).text_color(t.blocked).child("Quota !"));
  } else {
    pill.child(div().text_size(11).text_color(t.muted).child("/quota"));
  }

  return h_flex()
    .id("google-ai-quota-status-root")
    .size_full()
    .min_w(0)
    .px(3)
    .items_center()
    .bg(t.chrome)
    .child(pill);
}

function iconButton(t, id, tip, iconPath, action, { spinning = false, disabled = false, size = 26 } = {}) {
  const btn = h_flex()
    .id(id)
    .size(size)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(5)
    .text_color(t.muted)
    .role("button")
    .accessibility_label(tip)
    .tooltip(tip);

  const glyph = spinning
    ? svg(SPINNER).size(13).spin(900)
    : svg(iconPath).size(13);

  btn.child(glyph);
  if (disabled) return btn.opacity(0.45);
  return btn
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      action(cx);
    });
}

function textButton(t, id, label, action, { primary = false, disabled = false } = {}) {
  const btn = h_flex()
    .id(id)
    .h(26)
    .px(10)
    .gap(5)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(5)
    .text_size(12)
    .font_medium()
    .role("button")
    .accessibility_label(label)
    .bg(primary ? t.solid : t.raised)
    .text_color(primary ? t.solid_foreground : t.foreground)
    .child(label);

  if (disabled) return btn.opacity(0.45);
  return btn
    .cursor_pointer()
    .hover((s) => (primary ? s.opacity(0.88) : s.bg(t.hover)))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      action(cx);
    });
}

function summaryStrip(summary, t, mono, now) {
  const lowestPct = summary.lowest.bucket.remainingPct;
  const lowestColor = levelColor(lowestPct, t);
  const statusText = healthLabel(lowestPct);
  const resetCountdown = summary.soonestReset
    ? formatCountdown(summary.soonestReset.bucket.resetTimeMs, now)
    : tr("Penuh");
  const resetSub = summary.soonestReset
    ? `${windowShort(summary.soonestReset.bucket)} · ${formatResetClock(summary.soonestReset.bucket.resetTimeMs, now)}`
    : tr("Tidak ada pemakaian aktif");

  const cell = (label, value, sub, dotColor = null, valueColor = t.foreground) =>
    v_flex()
      .flex_1()
      .min_w(0)
      .gap(3)
      .child(div().text_size(10.5).text_color(t.dim).child(label))
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .when(Boolean(dotColor), (el) => el.child(div().size(7).rounded(3.5).flex_none().bg(dotColor)))
          .child(
            div()
              .min_w(0)
              .truncate()
              .font_family(mono)
              .text_size(14.5)
              .font_semibold()
              .text_color(valueColor)
              .child(value),
          ),
      )
      .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(sub));

  return h_flex()
    .w_full()
    .p(12)
    .gap(12)
    .rounded(8)
    .bg(t.surface)
    .border_1()
    .border_color(t.border)
    .child(
      cell(
        "Status",
        statusText,
        tr("{0} batas kuota", summary.allBuckets.length),
        lowestColor,
        lowestColor,
      ),
    )
    .child(div().w(1).h_full().bg(t.border))
    .child(
      cell(
        tr("Sisa terendah"),
        `${lowestPct}%`,
        `${summary.lowest.group.replace(/\s+models$/i, "")} · ${windowShort(summary.lowest.bucket)}`,
        null,
        lowestPct <= 50 ? lowestColor : t.foreground,
      ),
    )
    .child(div().w(1).h_full().bg(t.border))
    .child(cell(tr("Reset berikutnya"), resetCountdown, resetSub));
}

function bucketRow(bucket, t, mono, now) {
  const color = levelColor(bucket.remainingPct, t);
  const countdown = formatCountdown(bucket.resetTimeMs, now);
  const resetClock = formatResetClock(bucket.resetTimeMs, now);
  const resetLine = countdown
    ? tr("Reset {0} lagi{1}", countdown, resetClock ? ` · ${resetClock}` : "")
    : bucket.remainingPct >= 100
      ? tr("Kapasitas penuh · tidak ada jendela aktif")
      : tr("Waktu reset tidak diketahui");

  const row = v_flex()
    .w_full()
    .gap(5)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .min_w(0)
            .child(div().text_size(12.5).font_medium().text_color(t.foreground).child(windowTitle(bucket)))
            .child(
              div()
                .px(5)
                .py(1)
                .rounded(4)
                .bg(t.raised)
                .font_family(mono)
                .text_size(10)
                .text_color(t.muted)
                .child(windowShort(bucket)),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .flex_none()
            .child(
              div()
                .font_family(mono)
                .text_size(13)
                .font_semibold()
                .text_color(color)
                .child(tr("sisa {0}%", bucket.remainingPct)),
            )
            .child(
              div()
                .font_family(mono)
                .text_size(11)
                .text_color(t.dim)
                .child(tr("({0}% terpakai)", bucket.usedPct)),
            ),
        ),
    )
    .child(
      div()
        .w_full()
        .h(7)
        .rounded(4)
        .bg(t.hover)
        .overflow_hidden()
        .child(
          div()
            .h_full()
            .w(`${Math.max(0, Math.min(100, bucket.remainingPct))}%`)
            .rounded(4)
            .bg(color),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(5)
            .min_w(0)
            .child(svg(CLOCK_ICON).size(11).flex_none().text_color(t.dim))
            .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(resetLine)),
        ),
    );

  return row;
}

function groupCard(group, idx, t, mono, now) {
  const isGemini = /gemini/i.test(group.name);
  const allFull = group.buckets.length > 0 && group.buckets.every((b) => b.remainingPct >= 100);
  const badgeColor = isGemini ? COLORS.gemini : COLORS.thirdParty;

  const card = v_flex()
    .id(`quota-group-${idx}`)
    .w_full()
    .p(12)
    .gap(9)
    .rounded(8)
    .bg(t.surface)
    .border_1()
    .border_color(t.border);

  // Group header
  card.child(
    h_flex()
      .w_full()
      .items_center()
      .justify_between()
      .gap(8)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .min_w(0)
          .child(
            isGemini
              ? svg("icons/gemini.svg").size(15).flex_none().text_color(badgeColor)
              : div().size(8).rounded(4).flex_none().bg(badgeColor),
          )
          .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child(group.name)),
      )
      .when(allFull, (el) =>
        el.child(
          div()
            .px(7)
            .py(2)
            .rounded(4)
            .bg(t.raised)
            .text_size(10.5)
            .font_medium()
            .text_color(COLORS.ok)
            .child(tr("100% penuh")),
        ),
      ),
  );

  // Model chips
  if (group.models?.length > 0) {
    card.child(
      h_flex()
        .w_full()
        .flex_wrap()
        .gap(5)
        .children(
          group.models.map((m) =>
            div()
              .px(7)
              .py(2)
              .rounded(4)
              .bg(t.raised)
              .text_size(10.5)
              .text_color(t.muted)
              .child(m),
          ),
        ),
    );
  } else if (group.description) {
    card.child(div().text_size(11.5).text_color(t.muted).child(group.description));
  }

  // Divider between header/chips and buckets
  card.child(div().w_full().h(1).bg(t.border));

  // Buckets
  const bucketsCol = v_flex().w_full().gap(12);
  for (const b of group.buckets) {
    bucketsCol.child(bucketRow(b, t, mono, now));
  }
  card.child(bucketsCol);

  return card;
}

function profileCard(profile, t, mono) {
  const email = profile.email;
  const letter = (email || "?")[0].toUpperCase();
  const chip = (txt) =>
    div().px(6).py(1.5).rounded(4).bg(t.raised).font_family(mono).text_size(10.5).text_color(t.muted).child(txt);
  return h_flex()
    .w_full()
    .p(11)
    .gap(10)
    .items_center()
    .rounded(7)
    .bg(t.surface)
    .child(
      h_flex().size(32).flex_none().rounded(16).bg(t.raised).items_center().justify_center()
        .text_size(14).font_semibold().text_color(t.foreground).child(letter),
    )
    .child(
      v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(email))
        .child(div().text_size(11).text_color(t.dim).child(tr("Akun Google · Antigravity"))),
    )
    .when(Boolean(profile.method), (el) =>
      el.child(chip(profile.method === "consumer" ? tr("Pribadi") : String(profile.method))),
    );
}

export function overviewDialog(v, t) {
  const now = Date.now();
  const snap = v.snapshot;
  const data = snap?.data ?? null;
  const summary = summarizeQuota(data, now);
  const mono = MONO();
  const loading = v.refreshing;

  const updatedLabel = loading
    ? tr("Memperbarui…")
    : snap?.at
      ? tr("Diperbarui {0}", formatAgo(snap.at, now))
      : tr("Belum dimuat");

  const root = v_flex()
    .id("google-ai-quota-dialog")
    .size_full()
    .min_h(0)
    .bg(t.popover)
    .text_color(t.foreground)
    .track_focus(v.focus)
    .on_key_down((e, cx) => v.onKey(e, cx));

  // Header
  const header = h_flex()
    .h(48)
    .flex_none()
    .px(18)
    .gap(10)
    .items_center()
    .border_b(1)
    .border_color(t.border)
    .child(image("icons/antigravity.svg").size(19).flex_none())
    .child(div().text_size(14.5).font_semibold().text_color(t.foreground).child("Google AI Quota"))
    .child(
      div()
        .px(6)
        .py(1.5)
        .rounded(4)
        .bg(t.raised)
        .font_family(mono)
        .text_size(10.5)
        .text_color(t.muted)
        .child("/quota"),
    )
    .child(div().flex_1())
    .child(div().text_size(11).text_color(t.muted).child(updatedLabel))
    .child(
      iconButton(t, "quota-refresh-btn", tr("Perbarui kuota (R)"), REFRESH_ICON, (cx) => v.refresh(cx, true), {
        spinning: loading,
        disabled: loading,
      }),
    )
    .child(iconButton(t, "quota-close-btn", tr("Tutup (Esc)"), CLOSE_ICON, () => v.close()));

  // Scrollable content body
  const body = v_flex()
    .id("quota-body")
    .flex_1()
    .min_h(0)
    .w_full()
    .overflow_y_scrollbar()
    .p(16)
    .gap(12);

  if (snap?.error) {
    body.child(
      h_flex()
        .w_full()
        .p(10)
        .gap(10)
        .items_center()
        .justify_between()
        .rounded(7)
        .bg(t.surface)
        .border_1()
        .border_color(t.blocked)
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(2)
            .child(div().text_size(12).font_semibold().text_color(t.blocked).child(tr("Kuota tidak bisa diperbarui")))
            .child(div().text_size(11.5).text_color(t.muted).child(retell(snap.error))),
        )
        .child(textButton(t, "quota-retry-btn", tr("Coba lagi"), (cx) => v.refresh(cx, true), { disabled: loading })),
    );
  }

  if (snap?.profile?.email) body.child(profileCard(snap.profile, t, mono));

  if (summary) {
    body.child(summaryStrip(summary, t, mono, now));
    data.groups.forEach((group, idx) => {
      body.child(groupCard(group, idx, t, mono, now));
    });
    if (data.description) {
      body.child(
        v_flex()
          .w_full()
          .p(11)
          .gap(3)
          .rounded(7)
          .bg(t.chrome)
          .child(div().text_size(11).font_semibold().text_color(t.muted).child(tr("Cara kerja kuota")))
          .child(div().text_size(11).text_color(t.dim).child(data.description)),
      );
    }
  } else if (loading) {
    body.child(
      v_flex()
        .w_full()
        .py(48)
        .items_center()
        .justify_center()
        .gap(10)
        .child(svg(SPINNER).size(20).text_color(t.accent).spin(900))
        .child(div().text_size(13).text_color(t.muted).child(tr("Mengambil kuota Google AI dari agy…"))),
    );
  } else if (!snap?.error) {
    body.child(
      v_flex()
        .w_full()
        .py(40)
        .items_center()
        .justify_center()
        .gap(10)
        .child(div().text_size(13).text_color(t.muted).child(tr("Belum ada data kuota.")))
        .child(textButton(t, "quota-load-btn", tr("Muat kuota"), (cx) => v.refresh(cx, true), { primary: true })),
    );
  }

  // Footer
  const footer = h_flex()
    .h(40)
    .flex_none()
    .px(16)
    .items_center()
    .justify_between()
    .border_t(1)
    .border_color(t.border)
    .child(
      div()
        .font_family(mono)
        .text_size(11)
        .text_color(t.dim)
        .child(snap?.at ? `agy usage · ${formatClock(snap.at)}` : "agy usage --json"),
    )
    .child(
      h_flex()
        .items_center()
        .gap(8)
        .child(
          textButton(t, "quota-footer-refresh", loading ? tr("Memperbarui…") : tr("Perbarui (R)"), (cx) => v.refresh(cx, true), {
            disabled: loading,
          }),
        )
        .child(textButton(t, "quota-footer-close", tr("Tutup"), () => v.close())),
    );

  return root.child(header).child(body).child(footer);
}
