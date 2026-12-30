// What the dashboard asks of sentry.py, which reads Sentry and keeps the token in the Keychain.
import { exec, appHome } from "herdr";
import { connect as open } from "net";
import { tr } from "./i18n.js";

const HELPER = `${appHome()}/mods/sentry/sentry.py`;

// An error the helper explained; `kind` says which (auth, scope, forbidden, network, disconnected, ...).
export class Refused extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

const checked = (answer) => { if (answer?.error) throw new Refused(answer.error, answer.kind); return answer; };

async function ask(...args) {
  let r;
  try { r = await exec("/usr/bin/python3", [HELPER, ...args.map(String)], { timeout: 120000 }); }
  catch (e) { throw new Refused(tr("Pembaca Sentry tidak bisa dijalankan: {0}", e?.message ?? e), "other"); }
  let answer;
  try { answer = JSON.parse(r.stdout); }
  catch { throw new Refused(r.stderr.trim().split("\n").pop() || tr("Pembaca Sentry tidak menjawab"), "other"); }
  return checked(answer);
}

export const status = () => ask("status");
export const test = () => ask("test");
export const disconnect = () => ask("disconnect");
export const projects = (name) => ask("projects", ...(name ? [`--name=${name}`] : []));
export const issue = (id) => ask("issue", id);
export const issues = (view, { projects = [], sort, period, query }, after) => ask("issues", view, "--sort", sort, "--period", period,
  ...projects.flatMap((id) => ["--project", id]), ...(query ? [`--query=${query}`] : []), ...(after ? [`--after=${after}`] : []));

// Tests a connection and keeps it when it works. The token goes over a loopback socket that only
// this call knows the key of: never in arguments (`ps` shows those) and never in a file.
export async function connect(site, org, token) {
  const { port, key } = await ask("receive");
  const socket = await open("127.0.0.1", port);
  let text = "";
  try {
    await socket.write(`${JSON.stringify({ key, site, org, token })}\n`);
    // The answer is ASCII: sentry.py escapes everything else.
    for (let part; (part = await socket.read()) !== null;) text += String.fromCharCode(...part);
  } finally { socket.close(); }
  if (!text) throw new Refused(tr("Pembaca Sentry berhenti sebelum menjawab. Coba lagi."), "other");
  return checked(JSON.parse(text));
}

// Only addresses made here or by sentry.py come this far.
export const browse = async (url) => {
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?\//i.test(url)) throw new Error(tr("Alamat Sentry tidak dikenal"));
  const r = await exec("/usr/bin/open", [url]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || tr("Browser tidak bisa dibuka"));
};
