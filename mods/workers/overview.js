// The coordinator view's lower half: the inbox, the pull requests and issues that concern the
// person, and how much of each plan is used. A row opens its item, a heading its whole dashboard.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, exec, shared, setShared, appHome, readTextFile, watchFolder } from "herdr";
import { oneLine, say, span } from "./data.js";
import { CHROME, meter } from "./parts.js";
import { tr, mark, retell, called } from "./i18n.js";

const EVERY = 5 * 60000;
const DIR = `${appHome()}/inbox`;
const who = (by) => (by === "me" || by === "saya" ? tr("saya") : by === "worker" ? tr("buruh") : called(by)); // "saya": older entries
const sentTo = (s) => (s?.ev === "sent" ? s.to : s?.by === "saya" ? /^Dikirim ke (.*)$/.exec(s.text)?.[1] : null);
const KIND = { todo: mark("Tugas"), reply: mark("Balas"), review: mark("Review"), decide: mark("Putuskan") };

const PR = "issueCount nodes{... on PullRequest{number title isDraft mergeable mergeStateStatus reviewDecision repository{nameWithOwner name} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}";
const ISSUE = "issueCount nodes{... on Issue{number title updatedAt repository{nameWithOwner name}}}";
const find = (name, q, first, fields) => `${name}:search(type:ISSUE,first:${first},query:"is:open archived:false sort:updated-desc ${q}"){${fields}}`;
const QUERY = `{${find("asked", "is:pr review-requested:@me", 5, PR)} ${find("mine", "is:pr author:@me", 20, PR)} ${find("assigned", "is:issue assignee:@me", 50, ISSUE)} ${find("created", "is:issue author:@me", 1, "issueCount")}}`;

// Outlives the copy, so a view opened again starts with the last answer.
export const cache = { github: null };

// A pull request's state in words, a theme color, and how much it asks of the person (0: most).
function standing(p, asked) {
  const bad = ["FAILURE", "ERROR"].includes(p.commits.nodes[0]?.commit.statusCheckRollup?.state);
  if (asked) return [tr("minta review Anda"), "blocked", 0];
  if (p.isDraft) return ["draft", "dim", 5];
  if (p.mergeable === "CONFLICTING") return [tr("konflik"), "blocked", 1];
  if (p.reviewDecision === "CHANGES_REQUESTED") return [tr("diminta berubah"), "blocked", 1];
  if (bad) return [tr("check gagal"), "blocked", 2];
  if (["CLEAN", "HAS_HOOKS"].includes(p.mergeStateStatus)) return [tr("siap merge"), "ansi2", 3];
  return p.reviewDecision === "REVIEW_REQUIRED" ? [tr("menunggu review"), "working", 4] : ["terbuka", "muted", 4];
}

export function setup(view, cx) {
  view.items = null;
  view.tried = 0;
  cx.spawn(async (cx) => {
    for (;;) {
      try { view.items = JSON.parse((await readTextFile(`${DIR}/inbox.json`)) ?? '{"items":[]}').items.filter((i) => !i.done); } catch { view.items ??= []; }
      cx.notify();
      try { await watchFolder(DIR); } catch { await cx.sleep(10000); }
    }
  });
}

export function refresh(view, cx) {
  if (!view.loading && Date.now() - Math.max(cache.github?.at ?? 0, view.tried) > EVERY) cx.timer.after(0, (cx) => { load(view, cx); cx.notify(); });
}

export function load(view, cx) {
  if (view.loading) return;
  view.loading = true;
  view.tried = Date.now();
  cx.spawn(async (cx) => {
    try {
      const r = await exec("gh", ["api", "graphql", "-f", `query=${QUERY}`], { timeout: 45000 });
      // One organization refusing still leaves the rest, with exit code 1.
      const d = r.stdout.includes('"data"') ? JSON.parse(r.stdout).data : null;
      if (!d?.mine) throw new Error(r.stderr.trim().split("\n")[0] || tr("gh gagal"));
      cache.github = { ...d, at: Date.now() };
      view.failed = "";
    } catch (e) { view.failed = say(e); }
    view.loading = false;
    cx.notify();
  });
}

function open(mod, ask) {
  if (ask) setShared(`${mod}.ask`, ask);
  run("mod.open", { name: mod });
}

// Each plan's limits: [name, used %, when it starts over, the mod with the details].
function limits() {
  const claude = shared("claude-usage.data")?.data?.buckets ?? [], google = shared("google-ai-quota.data")?.data?.groups ?? [], codex = shared("agent-usage.limits")?.codex;
  return [
    ...claude.map((b) => [`Claude · ${b.key === "five_hour" ? tr("5 jam") : b.key === "seven_day" ? tr("7 hari") : b.title}`, b.used, b.resetsAt, "claude-usage"]),
    ...[[codex?.short, tr("5 jam")], [codex?.week, tr("7 hari")]].filter(([b]) => b?.resets > Date.now()).map(([b, w]) => [`Codex · ${w}`, b.pct, b.resets, "agent-usage"]),
    ...google.flatMap((g) => g.buckets.map((b) => [`${g.name.replace(/ models$/i, "")} (Google) · ${b.window === "5h" ? tr("5 jam") : tr("7 hari")}`, b.usedPct, b.resetTimeMs, "google-ai-quota"])),
  ].filter(([, used]) => Number.isFinite(used));
}


export function sections(view, t) {
  const g = cache.github, items = [...(view.items ?? [])].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
  const empty = (text, color = t.dim) => div().px(8).py(3).text_size(12).text_color(color).child(text), wait = view.failed ? empty(retell(view.failed), t.blocked) : empty(tr("Mengambil dari GitHub…"));
  const block = (id, title, note, click, kids) => v_flex().flex_none().w_full().gap(2)
    .child(h_flex().id(`wo-h-${id}`).h(26).px(8).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click).child(div().flex_none().text_size(12).font_semibold().child(title)).child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(note)).child(svg(CHROME("chevron-right")).size(11).flex_none().text_color(t.dim)))
    .children(kids);
  const row = (id, color, title, under, right, click) => h_flex().id(`wo-${id}`).flex_none().w_full().px(8).py(5).gap(9).items_start().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click)
    .child(h_flex().w(10).h(17).flex_none().items_center().child(div().size(6).rounded(3).bg(color))).child(v_flex().flex_1().min_w(0).gap(1).child(div().truncate().text_size(12.5).child(title)).child(div().truncate().text_size(11).text_color(color).child(under))).child(div().flex_none().text_size(11).text_color(t.dim).child(right));
  const prs = g ? [...g.asked.nodes.map((p) => [p, standing(p, true)]), ...g.mine.nodes.map((p) => [p, standing(p)])].sort((a, b) => a[1][2] - b[1][2]).slice(0, 3) : [];
  const plans = limits();
  return [
    block("inbox", "Inbox", view.items ? tr("{0} menunggu", items.length) : "", () => open("inbox"), items.length ? items.slice(0, 5).map((i) => row(`i-${i.id}`, i.status ? t.accent : t.dim, i.title, sentTo(i.status) ? tr("Dikirim ke {0}", called(sentTo(i.status))) : i.status?.text ? `${who(i.status.by)}: ${oneLine(i.status.text)}` : tr("{0} · dari {1}", tr(KIND[i.kind] ?? i.kind), who(i.from)), i.id, () => open("inbox", i.id))) : [empty(tr("Kosong."))]),
    block("prs", "PR", g ? tr("{0} minta review · {1} buatan Anda", g.asked.issueCount, g.mine.issueCount) : "", () => open("github-prs"), !g ? [wait] : prs.length ? prs.map(([p, [words, color]]) => row(`p-${p.repository.nameWithOwner}-${p.number}`, t[color], p.title, `${words} · ${p.repository.name}`, `#${p.number}`, () => open("github-prs", `${p.repository.nameWithOwner}#${p.number}`))) : [empty(tr("Tidak ada PR terbuka."))]),
    block("issues", "Issues", g ? tr("{0} di-assign ke Anda", g.assigned.issueCount) : "", () => open("github-issues"), !g ? [] : g.assigned.nodes.length ? g.assigned.nodes.slice(0, 3).map((i) => row(`s-${i.repository.nameWithOwner}-${i.number}`, t.muted, i.title, tr("{0} · {1} lalu", i.repository.name, span(Date.now() - Date.parse(i.updatedAt))), `#${i.number}`, () => open("github-issues", `${i.repository.nameWithOwner}#${i.number}`))) : [empty(tr("Tidak ada yang di-assign ke Anda."))]),
    block("usage", tr("Kuota"), tr("terpakai"), () => open("agent-usage"), plans.length ? plans.map(([name, used, resets, mod], i) => v_flex().id(`wo-u-${i}`).flex_none().w_full().px(8).py(5).gap(5).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => open(mod))
      .child(h_flex().gap(8).text_size(12).child(div().flex_1().min_w(0).truncate().child(name)).when(resets > Date.now(), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(tr("reset {0} lagi", span(resets - Date.now()))))).child(div().flex_none().w(34).text_right().child(`${Math.round(used)}%`)))
      .child(meter(t, used, used >= 90 ? t.blocked : used >= 70 ? t.working : t.accent))) : [empty(tr("Belum ada data."))]),
  ];
}
