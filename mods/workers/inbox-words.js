// What an Inbox item is and how far it is, in words, icons and colors: for the Inbox and its board in the Kanban.
// Edit shared-ui/inbox-words.js, then run shared-ui/sync.py: each mod has its own copy.
import { mark, tr, called } from "./i18n.js";

const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const ICON = (name) => `mods/inbox/${name}.svg`;
export const KINDS = [
  ["todo", mark("Tugas"), CHROME("pin"), "ansi5"],
  ["reply", mark("Balas"), CHROME("square-pen"), "ansi4"],
  ["review", mark("Review"), CHROME("search"), "ansi6"],
  ["decide", mark("Putuskan"), CHROME("git-compare"), "ansi3"],
];
export const kindOf = (item) => KINDS.find(([id]) => id === item.kind) ?? KINDS[0];
// How far an item is, as inbox.py names it: its word, icon and theme color. Not to be mixed up with the
// kind "todo", which is called a task on the screen, nor with `status`, the line agents write.
export const STAGES = [
  ["todo", mark("Todo"), ICON("stage-todo"), "muted"],
  ["doing", mark("Dikerjakan"), ICON("stage-doing"), "ansi4"],
  ["waiting", mark("Menunggu"), ICON("stage-waiting"), "ansi3"],
  ["done", mark("Selesai"), CHROME("circle-check"), "ansi2"],
];
export const stageOf = (item) => STAGES.find(([id]) => id === (item.done ? "done" : item.stage)) ?? STAGES[0];
// A label's color, as inbox.py names it, and the theme's shade of it.
export const COLORS = { red: "ansi1", yellow: "ansi3", green: "ansi2", cyan: "ansi6", blue: "ansi4", purple: "ansi5", gray: "muted" };
export const shade = (t, label) => t[COLORS[label.color]] ?? t.muted;
// The status in words: sending is a code, or in an older entry a sentence of the person's own.
export function statusOf({ status: s }) {
  const to = s.ev === "sent" ? s.to : s.by === "saya" ? /^Dikirim ke (.*)$/.exec(s.text)?.[1] : null;
  return to ? tr("Dikirim ke {0}", called(to)) : s.text;
}
