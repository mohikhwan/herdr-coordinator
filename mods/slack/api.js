// What the dashboard asks of slack.py, which reads Slack and keeps the token in the Keychain.
import { exec, appHome, readTextFile } from "herdr";
import { connect as open } from "net";
import { tr } from "./i18n.js";

const HERE = `${appHome()}/mods/slack`;

// An error the helper explained; `kind` says which (auth, scope, forbidden, network, rate, disconnected, ...).
export class Refused extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

const checked = (answer) => { if (answer?.error) throw new Refused(answer.error, answer.kind); return answer; };

async function ask(...args) {
  let r;
  try { r = await exec("/usr/bin/python3", [`${HERE}/slack.py`, ...args.map(String)], { timeout: 180000 }); }
  catch (e) { throw new Refused(tr("Pembaca Slack tidak bisa dijalankan: {0}", e?.message ?? e), "other"); }
  let answer;
  try { answer = JSON.parse(r.stdout); }
  catch { throw new Refused(r.stderr.trim().split("\n").pop() || tr("Pembaca Slack tidak menjawab"), "other"); }
  return checked(answer);
}

export const status = () => ask("status");
export const test = () => ask("test");
export const disconnect = () => ask("disconnect");
export const overview = (turn, hot) => ask("overview", "--turn", turn, `--hot=${hot.join(",")}`);
export const dms = (ids) => ask("dms", ids.join(","));
export const talk = (row) => (row.ts ? ask("thread", row.channel, row.ts) : ask("dm", row.channel));

// Tests a token and keeps it when it works. It goes over a loopback socket that only this call
// knows the key of: never in arguments (`ps` shows those) and never in a file.
export async function connect(token) {
  const { port, key } = await ask("receive");
  const socket = await open("127.0.0.1", port);
  let text = "";
  try {
    await socket.write(`${JSON.stringify({ key, token })}\n`);
    // The answer is ASCII: slack.py escapes everything else.
    for (let part; (part = await socket.read()) !== null;) text += String.fromCharCode(...part);
  } finally { socket.close(); }
  if (!text) throw new Refused(tr("Pembaca Slack berhenti sebelum menjawab. Coba lagi."), "other");
  return checked(JSON.parse(text));
}

// The app the person makes: slack.py takes the scopes it needs from the same file.
export const manifest = async () => { const text = await readTextFile(`${HERE}/manifest.json`); if (!text) throw new Error(tr("File manifest.json tidak ada")); return text; };
export const makeApp = async () => `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(JSON.parse(await manifest())))}`;

// Only Slack's own addresses, made here or by slack.py, come this far.
export const browse = async (url) => {
  if (!/^https:\/\/([a-z0-9-]+\.)*slack\.com\//.test(url)) throw new Error(tr("Alamat Slack tidak dikenal"));
  const r = await exec("/usr/bin/open", [url]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || tr("Browser tidak bisa dibuka"));
};
