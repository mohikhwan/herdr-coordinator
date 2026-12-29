// The interface in Indonesian or English. The Indonesian text is the key; en.js beside this file has
// each mod's English, en-shared.js what several mods say. sync.py copies this file and checks that no
// text is missing in either language.
//
//   tr("Simpan")                        a text, in the language of now: call it while drawing
//   tr("{0} dari {1}", a, b)            {0:item|items} picks a word by whether that number is 1
//   mark("Simpan")                      a text in a constant that is only drawn later, with tr(it)
//   called(name)                        a name from the data that may be the coordinator's
//   retell(text)                        a message made earlier, or by a script, in the language of now
//
// Texts the person or an agent wrote are never translated, and saved data holds codes, not texts.
import { shared, setShared } from "herdr";
import common from "./en-shared.js";
import own from "./en.js";

const KEY = "ui.lang", english = { ...common, ...own };
export const lang = () => (shared(KEY) === "en" ? "en" : "id");
export const setLang = (to) => setShared(KEY, to === "en" ? "en" : "id");
export const mark = (text) => text;

const fill = (text, args) => text.replace(/\{(\d)(?::([^|}]*)\|([^}]*))?\}/g, (_, n, one, many) => (one === undefined ? String(args[n] ?? "") : Number(args[n]) === 1 ? one : many));
export function tr(key, ...args) {
  const text = lang() === "en" ? english[key] ?? key : key;
  return args.length ? fill(text, args) : text;
}

// Every text as a pattern, so a finished sentence leads back to its key; the wordiest first. A pattern is only
// built for a sentence that has its longest fixed part: all of them at once took longer than drawing may.
const HOLE = /\{\d[^}]*\}/;
let patterns = null;
const told = new Map();
function learn() {
  const all = [];
  for (const [key, en] of Object.entries(english)) for (const text of key === en ? [key] : [key, en]) {
    const parts = text.split(HOLE), words = parts.join("").replace(/[\s\d.,:;!?·()+]/g, "").length;
    if (words >= 5) all.push({ key, text, words, part: parts.reduce((a, b) => (b.length > a.length ? b : a), "") });
  }
  return all.sort((a, b) => b.words - a.words);
}
function build(p) {
  p.at = [];
  p.re = new RegExp(`^${p.text.replace(/\{(\d)(?::([^|}]*)\|([^}]*))?\}|[.*+?^${}()|[\]\\]/g, (m, n, one, many) => (n === undefined ? `\\${m}` : one !== undefined ? `(?:${one}|${many})` : (p.at.push(Number(n)), "([\\s\\S]*)")))}$`, "u");
}
export function retell(text) {
  if (!text) return text ?? "";
  const id = `${lang()} ${text}`;
  if (told.has(id)) return told.get(id);
  patterns ??= learn();
  let out = text;
  for (const p of patterns) {
    if (!text.includes(p.part)) continue;
    if (!p.re) build(p);
    const { key, at } = p, m = p.re.exec(text);
    if (!m) continue;
    const args = [];
    at.forEach((n, i) => { args[n] = retell(m[i + 1]); });
    out = tr(key, ...args);
    break;
  }
  if (told.size > 300) told.clear();
  told.set(id, out);
  return out;
}

// A name from the data (an agent, its tab or space) as it is shown: only the coordinator's is a word of
// the interface. What is saved, sent or searched for keeps the real name.
export const called = (name) => (/^(coordinator|mandor)$/i.test(name ?? "") ? tr(name === name.toUpperCase() ? "MANDOR" : "Mandor") : name);

// A span of time in short: 5m, 3j, 2h in Indonesian (menit, jam, hari), 5m, 3h, 2d in English.
export function short(ms) {
  const m = Math.max(0, Math.floor(ms / 60000)), en = lang() === "en";
  return m < 1 ? "<1m" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}${en ? "h" : "j"}` : `${Math.floor(m / 1440)}${en ? "d" : "h"}`;
}
