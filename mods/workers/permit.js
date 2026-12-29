// Reads what an agent's permission prompt asks, from its screen: the request as it stands there and
// the choices it offers. Only the prompts of Claude Code and Antigravity are known well enough to be
// answered from here. Anything else, or a prompt that doesn't show all of what it asks, gives no
// choices: the person answers that one in the worker's own terminal.
//
// Pure functions of text, so they can be tested without a terminal (see ask.js for the rest).

const ITEM = /^\s*([❯>] ?)?\s*(\d)\. (\S.*)$/;
// Both agents say so when a part of the request is folded or scrolled away.
const FOLDED = /(⋯|…|↑|↓)\s*\(?\+?\d+ (more )?(lines?|files?|hidden)|\d+ lines? hidden|\bmore lines?\b/i;
// What is allowed this one time. Every other "Yes" also allows something later on.
const ONCE = { "claude-code": ["Yes"], antigravity: ["Yes, run command", "Yes, allow creation", "Yes, accept this change"] };
const AGENTS = {
  "claude-code": { question: /^ (Do you want .+\?)$/, footer: /^ .*\besc to cancel\b/ },
  antigravity: { question: /^((Run|Allow|Accept) .+\?)$/, footer: /^esc to cancel\b/ },
};
const rule = (line) => /^─{20,}$/.test(line);

// { title, body, question, options: [{ n, text, kind: "once" | "standing" | "no" }], whole }, or null.
// `whole` false: it is a permission prompt, but not all of it can be seen; it then has no options.
export function parse(screen, app) {
  const form = AGENTS[app], lines = String(screen ?? "").split("\n").map((l) => l.trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  if (!form || !lines.length || !form.footer.test(lines.at(-1))) return null;
  // The question and choices are the last things on the screen; a request can't come after them.
  const ask = lines.findLastIndex((l) => form.question.test(l));
  if (ask < 0) return null;
  const options = [];
  let marks = 0, after = false;
  for (const l of lines.slice(ask + 1, -1)) {
    if (!l) { after = options.length > 0; continue; }
    if (FOLDED.test(l) || /↑\/↓ Navigate/.test(l)) { after = true; continue; }
    const m = ITEM.exec(l);
    if (m) {
      if (after || Number(m[2]) !== options.length + 1) return null;
      if (m[1]) marks++;
      options.push({ n: options.length + 1, text: m[3] });
    } else if (after || !options.length) return null;
    else options.at(-1).text += `\n${l.trim()}`; // a long choice goes on in the next line; where it was cut can't be told, so it stays cut there
  }
  if (options.length < 2 || marks !== 1) return null;
  for (const o of options) o.kind = /^No\b/.test(o.text) ? "no" : ONCE[app].includes(o.text) ? "once" : /^Yes\b/.test(o.text) ? "standing" : null;
  if (options.some((o) => !o.kind) || options.filter((o) => o.kind === "once").length !== 1 || !options.some((o) => o.kind === "no")) return null;

  const question = form.question.exec(lines[ask])[1], top = lines.slice(0, ask).findLastIndex(rule), cut = { title: "", body: [], question, options: [], whole: false };
  if (top < 0) return cut;
  let title, body = lines.slice(top + 1, ask);
  if (app === "claude-code") title = (body.shift() ?? "").trim();
  else title = lines[top - 1] ?? "";
  body = body.filter((l) => !/^╌+$/.test(l) && !/^\s*(shift\+tab to auto-approve|Requesting permission for:)/.test(l));
  while (body.length && !body[0]) body.shift();
  while (body.length && !body.at(-1)) body.pop();
  if (!title || !body.length || lines.slice(top, -1).some((l) => FOLDED.test(l))) return { ...cut, title, body };
  // Antigravity counts an edit's lines above it: all of them must be here.
  const counted = app === "antigravity" && /\s\s\+(\d+)(?: -(\d+))?$/.exec(body[0]);
  if (counted) for (const [sign, n] of [["\\+", counted[1]], ["-", counted[2] ?? 0]])
    if (body.filter((l) => new RegExp(`^\\s*\\d+  ${sign}(\\s|$)`).test(l)).length !== Number(n)) return { ...cut, title, body };
  return { title, body, question, options, whole: true };
}

// The same prompt gives the same text; `since` tells two alike apart (when the agent began to wait).
export const mark = (ask, since) => JSON.stringify([since, ask.title, ask.body, ask.question, ask.options.map((o) => o.text)]);
