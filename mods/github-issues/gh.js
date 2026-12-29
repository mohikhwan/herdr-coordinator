// What the dashboard asks of the GitHub CLI and git, on this computer, with the person's login.
import { exec, home } from "herdr";
import { tr } from "./i18n.js";

async function gh(args, partial = false) {
  let r;
  try { r = await exec("gh", args, { timeout: 45000 }); }
  catch (e) { throw new Error(tr("GitHub CLI (gh) tidak bisa dijalankan: {0}", e?.message ?? e)); }
  // GraphQL answers with what it could read and exits 1 when one organization refuses.
  if (r.code !== 0 && !(partial && r.stdout.includes('"data"'))) throw new Error(r.stderr.trim().split("\n")[0] || tr("gh gagal"));
  return r.stdout;
}

async function graphql(query, vars = {}) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) if (v != null) args.push("-f", `${k}=${v}`);
  const out = JSON.parse(await gh(args, true));
  if (!out.data) throw new Error(out.errors?.[0]?.message ?? tr("GitHub tidak menjawab"));
  return out.data;
}

const SEARCH = `query($q:String!,$after:String){search(query:$q,type:ISSUE,first:100,after:$after){issueCount pageInfo{hasNextPage endCursor} nodes{... on Issue{
number title state stateReason url createdAt updatedAt repository{nameWithOwner} author{login} assignees(first:5){nodes{login}} labels(first:6){nodes{name color}}
milestone{title} comments{totalCount} closedByPullRequestsReferences(first:5,includeClosedPrs:true){totalCount nodes{number state url title}}}}}}`;

// Every issue one search finds, up to `pages` of 100: { rows, more }.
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

// The issues that concern the person: theirs, assigned, mentioned, and all in their own and
// their organizations' repositories. Archived repositories are left out.
export async function everything(state) {
  const { viewer } = await graphql("{viewer{login organizations(first:50){nodes{login}}}}");
  const me = viewer.login, orgs = (viewer.organizations?.nodes ?? []).filter(Boolean).map((o) => o.login);
  const base = `is:issue is:${state} archived:false sort:updated-desc`, pages = state === "open" ? 3 : 1;
  const [involved, mentioned, owned] = await Promise.all([
    search(`${base} involves:${me}`, pages),
    search(`${base} mentions:${me}`, 1),
    search(`${base} user:${me} ${orgs.map((o) => `org:${o}`).join(" ")}`, pages),
  ]);
  const named = new Set(mentioned.rows.map((r) => r.url)), all = new Map();
  for (const r of [...involved.rows, ...mentioned.rows, ...owned.rows]) {
    const repo = r.repository.nameWithOwner, assignees = r.assignees.nodes.map((a) => a.login);
    all.set(r.url, {
      key: `${repo}#${r.number}`, repo, owner: repo.split("/")[0], short: repo.split("/")[1], number: r.number, title: r.title, url: r.url,
      open: r.state === "OPEN", skipped: r.stateReason === "NOT_PLANNED", created: Date.parse(r.createdAt), updated: Date.parse(r.updatedAt),
      author: r.author?.login ?? "ghost", assignees, labels: r.labels.nodes, milestone: r.milestone?.title ?? null, comments: r.comments.totalCount,
      prs: r.closedByPullRequestsReferences?.nodes ?? [], prCount: r.closedByPullRequestsReferences?.totalCount ?? 0,
      mine: r.author?.login === me, assigned: assignees.includes(me), mentioned: named.has(r.url),
    });
  }
  return { me, more: involved.more || owned.more, rows: [...all.values()].sort((a, b) => b.updated - a.updated) };
}

export const view = async (repo, number) => JSON.parse(await gh(["issue", "view", String(number), "-R", repo, "--json", "body,comments"]));

export const browse = (url) => gh(["issue", "view", url, "--web"]);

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
