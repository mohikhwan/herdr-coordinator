// What the dashboard asks of jira.py, which reads Jira and keeps the token in the Keychain.
import { exec, appHome } from "herdr";
import { connect as open } from "net";
import { tr } from "./i18n.js";

const HELPER = `${appHome()}/mods/jira/jira.py`;

// An error the helper explained; `kind` says which (auth, scope, forbidden, network, disconnected, ...).
export class Refused extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

const checked = (answer) => { if (answer?.error) throw new Refused(answer.error, answer.kind); return answer; };

async function ask(...args) {
  let r;
  try { r = await exec("/usr/bin/python3", [HELPER, ...args.map(String)], { timeout: 120000 }); }
  catch (e) { throw new Refused(tr("Pembaca Jira tidak bisa dijalankan: {0}", e?.message ?? e), "other"); }
  let answer;
  try { answer = JSON.parse(r.stdout); }
  catch { throw new Refused(r.stderr.trim().split("\n").pop() || tr("Pembaca Jira tidak menjawab"), "other"); }
  return checked(answer);
}

export const status = () => ask("status");
export const test = () => ask("test");
export const disconnect = () => ask("disconnect");
export const boards = (name) => ask("boards", ...(name ? [`--name=${name}`] : []));
export const issue = (key) => ask("issue", key);
export const comments = (key, start) => ask("comments", key, "--start", start);
const more = (after) => (after ? ["--pages", 1, `--after=${after}`] : []);
export const mine = (which, state, after) => ask("mine", which, "--state", state, ...more(after));
export const board = (id, state, after) => ask("board", id, "--state", state, ...more(after));

// Tests a connection and keeps it when it works. The token goes over a loopback socket that only
// this call knows the key of: never in arguments (`ps` shows those) and never in a file.
export async function connect(site, email, token) {
  const { port, key } = await ask("receive");
  const socket = await open("127.0.0.1", port);
  let text = "";
  try {
    await socket.write(`${JSON.stringify({ key, site, email, token })}\n`);
    // The answer is ASCII: jira.py escapes everything else.
    for (let part; (part = await socket.read()) !== null;) text += String.fromCharCode(...part);
  } finally { socket.close(); }
  if (!text) throw new Refused(tr("Pembaca Jira berhenti sebelum menjawab. Coba lagi."), "other");
  return checked(JSON.parse(text));
}

export const browse = async (url) => {
  if (!/^https:\/\/[a-z0-9-]+\.atlassian\.(net|com)\//.test(url)) throw new Error(tr("Alamat Jira tidak dikenal"));
  const r = await exec("/usr/bin/open", [url]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || tr("Browser tidak bisa dibuka"));
};
