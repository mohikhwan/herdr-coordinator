// What the dashboard asks of the GitHub CLI and git, on this computer, with the person's login.
// everything(), view(), diff() read. The rest change something on GitHub, and run only from a
// button the person pressed.
import { exec, home } from "herdr";
import { tr, mark } from "./i18n.js";

const GH = "gh";

async function gh(args, partial = false) {
  let r;
  try { r = await exec(GH, args, { timeout: 60000 }); }
  catch (e) { throw new Error(tr("GitHub CLI (gh) tidak bisa dijalankan: {0}", e?.message ?? e)); }
  // GraphQL answers with what it could read and exits 1 when one organization refuses.
  if (r.code !== 0 && !(partial && r.stdout.includes('"data"'))) throw new Error(r.stderr.trim().split("\n")[0] || tr("gh gagal"));
  return r.stdout;
}

async function graphql(query, vars = {}, partial = true) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) if (v != null) args.push(typeof v === "number" ? "-F" : "-f", `${k}=${v}`);
  const out = JSON.parse(await gh(args, partial));
  if (!out.data) throw new Error(out.errors?.[0]?.message ?? tr("GitHub tidak menjawab"));
  return out.data;
}

const SEARCH = `query($q:String!,$after:String){search(query:$q,type:ISSUE,first:50,after:$after){pageInfo{hasNextPage endCursor} nodes{... on PullRequest{
number title url isDraft createdAt updatedAt repository{nameWithOwner} author{login __typename} assignees(first:5){nodes{login}} labels(first:6){nodes{name color}}
reviewDecision mergeable mergeStateStatus baseRefName headRefName additions deletions changedFiles comments{totalCount}
reviewRequests(first:10){nodes{requestedReviewer{... on User{login} ... on Team{name}}}} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}`;

async function search(q, pages) {
  const rows = [];
  let after = null;
  for (let i = 0; i < pages; i++) {
    const s = (await graphql(SEARCH, { q, after })).search;
    if (!s) throw new Error(tr("GitHub menolak pencarian"));
    rows.push(...s.nodes.filter((n) => n?.number));
    if (!s.pageInfo.hasNextPage) return { rows, more: false };
    after = s.pageInfo.endCursor;
  }
  return { rows, more: true };
}

// Every open pull request that concerns the person: theirs, asked of them, and all in their own
// and their organizations' repositories. Archived repositories are left out.
export async function everything() {
  const { viewer } = await graphql("{viewer{login organizations(first:50){nodes{login}}}}");
  const me = viewer.login, orgs = (viewer.organizations?.nodes ?? []).filter(Boolean).map((o) => o.login);
  const base = "is:pr is:open archived:false sort:updated-desc";
  const [involved, asked, owned] = await Promise.all([
    search(`${base} involves:${me}`, 4),
    search(`${base} review-requested:${me}`, 2),
    search(`${base} user:${me} ${orgs.map((o) => `org:${o}`).join(" ")}`, 4),
  ]);
  const wanted = new Set(asked.rows.map((r) => r.url)), all = new Map();
  for (const r of [...involved.rows, ...asked.rows, ...owned.rows]) {
    const repo = r.repository.nameWithOwner, assignees = r.assignees.nodes.map((a) => a.login);
    all.set(r.url, {
      key: `${repo}#${r.number}`, repo, owner: repo.split("/")[0], short: repo.split("/")[1], number: r.number, title: r.title, url: r.url, draft: r.isDraft,
      created: Date.parse(r.createdAt), updated: Date.parse(r.updatedAt), author: r.author?.login ?? "ghost", bot: r.author?.__typename === "Bot",
      assignees, labels: r.labels.nodes, decision: r.reviewDecision, state: r.mergeStateStatus, conflict: r.mergeable === "CONFLICTING",
      base: r.baseRefName, head: r.headRefName, added: r.additions, removed: r.deletions, files: r.changedFiles, comments: r.comments.totalCount,
      reviewers: r.reviewRequests.nodes.map((n) => n.requestedReviewer?.login ?? n.requestedReviewer?.name).filter(Boolean),
      checks: r.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
      mine: r.author?.login === me, assigned: assignees.includes(me), asked: wanted.has(r.url),
    });
  }
  return { me, more: involved.more || owned.more, rows: [...all.values()].sort((a, b) => b.updated - a.updated) };
}

const VIEW = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed deleteBranchOnMerge
pullRequest(number:$number){id state body headRefOid isCrossRepository mergeable mergeStateStatus reviewDecision isDraft viewerDidAuthor viewerCanUpdateBranch viewerCanUpdate
comments(last:50){totalCount nodes{id author{login} body createdAt}}
reviews(last:50){nodes{id author{login} body state submittedAt}}
reviewThreads(last:50){nodes{id path line diffSide isResolved isOutdated comments(first:20){nodes{id author{login} body createdAt}}}}
commits(last:1){totalCount nodes{commit{statusCheckRollup{state contexts(first:50){totalCount nodes{__typename ... on CheckRun{name conclusion status detailsUrl} ... on StatusContext{context state targetUrl}}}}}}}}}}`;

export async function view(row) {
  const repo = (await graphql(VIEW, { owner: row.owner, name: row.short, number: row.number })).repository, p = repo?.pullRequest;
  if (!p) throw new Error(tr("PR ini tidak bisa dibaca"));
  const who = (n) => n.author?.login ?? "ghost";
  const rollup = p.commits.nodes[0]?.commit.statusCheckRollup;
  const talk = [
    ...p.comments.nodes.map((n) => ({ id: n.id, who: who(n), at: Date.parse(n.createdAt), body: n.body })),
    // A review with neither words nor a verdict only carries line comments, listed below.
    ...p.reviews.nodes.filter((n) => n.submittedAt && (n.body || n.state !== "COMMENTED")).map((n) => ({ id: n.id, who: who(n), at: Date.parse(n.submittedAt), body: n.body, verdict: n.state })),
    ...p.reviewThreads.nodes.filter((n) => n.comments.nodes.length).map((n) => ({ id: n.id, who: who(n.comments.nodes[0]), at: Date.parse(n.comments.nodes[0].createdAt), body: n.comments.nodes[0].body,
      path: n.path, line: n.line, side: n.diffSide, resolved: n.isResolved, outdated: n.isOutdated, replies: n.comments.nodes.slice(1).map((c) => ({ id: c.id, who: who(c), at: Date.parse(c.createdAt), body: c.body })) })),
  ].sort((a, b) => a.at - b.at);
  return {
    id: p.id, sha: p.headRefOid, open: p.state === "OPEN", draft: p.isDraft, body: p.body, talk, commits: p.commits.totalCount, mine: p.viewerDidAuthor, fork: p.isCrossRepository,
    state: p.mergeStateStatus, conflict: p.mergeable === "CONFLICTING", decision: p.reviewDecision, canUpdate: p.viewerCanUpdate, canUpdateBranch: p.viewerCanUpdateBranch,
    canMerge: ["ADMIN", "MAINTAIN", "WRITE"].includes(repo.viewerPermission), deleteBranch: repo.deleteBranchOnMerge,
    methods: [repo.squashMergeAllowed && "squash", repo.mergeCommitAllowed && "merge", repo.rebaseMergeAllowed && "rebase"].filter(Boolean),
    checks: (rollup?.contexts.nodes ?? []).map((c) => c.__typename === "CheckRun"
      ? { name: c.name, url: c.detailsUrl, state: c.status !== "COMPLETED" ? "PENDING" : ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.conclusion) ? "SUCCESS" : "FAILURE" }
      : { name: c.context, url: c.targetUrl, state: c.state === "SUCCESS" ? "SUCCESS" : ["PENDING", "EXPECTED"].includes(c.state) ? "PENDING" : "FAILURE" }),
  };
}

// The changed files: [{ path, from, added, removed, note, lines: [{ kind, old, now, text }] }],
// kind: " ", "+", "-" or "@" (where a hunk begins).
export function parse(text) {
  const files = [];
  let f = null, old = 0, now = 0, body = false;
  const name = (s) => { const v = s.replace(/\t$/, ""); return v === "/dev/null" ? null : (v.startsWith('"') ? (() => { try { return JSON.parse(v); } catch { return v; } })() : v).replace(/^[ab]\//, ""); };
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
      f = { path: m?.[2] ?? line.slice(11), from: null, added: 0, removed: 0, note: "", lines: [] };
      files.push(f);
      body = false;
    } else if (!f) continue;
    else if (line.startsWith("@@ ")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
      if (!m) continue;
      old = Number(m[1]); now = Number(m[2]); body = true;
      f.lines.push({ kind: "@", old: null, now: null, text: m[3] });
    } else if (body) {
      const kind = line[0];
      if (kind === "+") { f.added++; f.lines.push({ kind, old: null, now: now++, text: line.slice(1) }); }
      else if (kind === "-") { f.removed++; f.lines.push({ kind, old: old++, now: null, text: line.slice(1) }); }
      else if (kind === " ") f.lines.push({ kind, old: old++, now: now++, text: line.slice(1) });
    } else if (line.startsWith("+++ ")) f.path = name(line.slice(4)) ?? f.path;
    else if (line.startsWith("rename from ")) { f.from = line.slice(12); f.note = [mark("diganti nama")]; }
    else if (line.startsWith("new file")) f.note = [mark("baru")];
    else if (line.startsWith("deleted file")) f.note = [mark("dihapus")];
    else if (line.startsWith("Binary files") || line.startsWith("GIT binary patch")) f.note = [...(f.note ?? []), mark("biner")];
  }
  return files;
}

export const diff = async (row) => parse(await gh(["pr", "diff", String(row.number), "-R", row.repo, "--color=never"]));

export const browse = (url) => gh(["browse", "-R", url.split("/").slice(3, 5).join("/"), url.split("/").pop()]);

// --- these change the pull request ---

const at = (row) => [String(row.number), "-R", row.repo];

export const comment = (row, body) => gh(["pr", "comment", ...at(row), `--body=${body}`]);

// A review of the commit that was read: event APPROVE, REQUEST_CHANGES or COMMENT, and the line
// comments [{ path, line, side, body }]. JSON strings are valid GraphQL ones.
export function review(d, event, body, threads) {
  const q = JSON.stringify, list = threads.map((c) => `{path:${q(c.path)},line:${c.line},side:${c.side},body:${q(c.body)}}`).join(",");
  return graphql(`mutation{addPullRequestReview(input:{pullRequestId:${q(d.id)},commitOID:${q(d.sha)},event:${event}${body ? `,body:${q(body)}` : ""}${list ? `,threads:[${list}]` : ""}}){pullRequestReview{state}}}`, {}, false);
}

// Refused by GitHub when someone pushed since `d` was read.
export const merge = (row, d, method, remove) => gh(["pr", "merge", ...at(row), `--${method}`, "--match-head-commit", d.sha, ...(remove ? ["--delete-branch"] : [])]);
export const close = (row) => gh(["pr", "close", ...at(row)]);
export const ready = (row, undo) => gh(["pr", "ready", ...at(row), ...(undo ? ["--undo"] : [])]);
export const updateBranch = (row) => gh(["pr", "update-branch", ...at(row)]);

// "owner/name" of a GitHub address, else null. Only this part of a remote is ever kept: the
// address itself can carry a password.
function slug(url) {
  const m = /^(?:(?:https?|ssh|git):\/\/(?:[^@/]*@)?|[^@/]+@)(?:www\.)?github\.com[^:/]*(?::\d+)?[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}

// Prints "<folder>\t<clone|worktree>\t<key>\t<url>" for every repository under the folders given.
const FIND = `for base; do find "$base" -maxdepth 6 \\( -name node_modules -o -name vendor -o -name Library \\) -prune -o -name .git -print -prune 2>/dev/null; done | sort -u | while IFS= read -r g; do
  d=\${g%/.git}; kind=worktree; [ -d "$g" ] && kind=clone
  git -C "$d" config --get-regexp '^remote\\..*\\.url$' 2>/dev/null | while read -r key url; do printf '%s\\t%s\\t%s\\t%s\\n' "$d" "$kind" "$key" "$url"; done
done; exit 0`;

// Where the person's repositories are: Map "owner/name" in lower case -> folders, clones before
// worktrees. Looks in the folders of the home directory that terminals are in (~/Projects).
export async function clones(folders) {
  const h = home(), bases = new Set();
  for (const f of folders) {
    if (!f?.startsWith(`${h}/`)) continue;
    const top = f.slice(h.length + 1).split("/")[0];
    if (top && !top.startsWith(".") && top !== "Library") bases.add(`${h}/${top}`);
  }
  if (!bases.size) return new Map();
  const r = await exec("sh", ["-c", FIND, "sh", ...bases], { timeout: 30000 });
  const at = new Map();
  for (const line of r.stdout.split("\n")) {
    const [folder, kind, key, url] = line.split("\t"), repo = url && slug(url.trim());
    if (!repo) continue;
    const had = at.get(folder);
    if (!had || key === "remote.origin.url") at.set(folder, { repo: repo.toLowerCase(), kind });
  }
  const out = new Map();
  for (const kind of ["clone", "worktree"]) for (const [folder, v] of at) if (v.kind === kind) out.set(v.repo, [...(out.get(v.repo) ?? []), folder]);
  return out;
}
