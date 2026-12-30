// The pomodoro and the stopwatch, as plain values: every function takes the state and the time and gives the new
// state. A running one keeps the moment it ends or began, not a count, so it is right after a pause of the app.
export const PLANS = [[25, 5], [50, 10], [15, 3]]; // minutes of work, of break
const LATE = 60000;

export const length = (p, phase = p.phase) => PLANS[p.plan][phase === "work" ? 0 : 1] * 60000;
export function clean(s) {
  const n = (x) => (Number.isFinite(x) && x >= 0 ? x : 0), p = s?.pomo ?? {}, w = s?.watch ?? {};
  const pomo = { phase: p.phase === "break" ? "break" : "work", plan: PLANS[p.plan] ? p.plan : 0, until: n(p.until), done: n(p.done) };
  pomo.left = Number.isFinite(p.left) ? Math.max(0, Math.min(p.left, length(pomo))) : length(pomo);
  return { mode: ["clock", "pomodoro", "stopwatch"].includes(s?.mode) ? s.mode : "clock", pomo, watch: { base: n(w.base), since: n(w.since) } };
}
export const left = (p, now) => (p.until ? Math.max(0, Math.min(p.until - now, length(p))) : p.left);
export const toggle = (p, now) => (p.until ? { ...p, left: left(p, now), until: 0 } : { ...p, until: now + p.left });
export const again = (p) => ({ ...p, until: 0, left: length(p) });
export const plan = (p) => again({ ...p, plan: (p.plan + 1) % PLANS.length });
// The other half, running when this one was. Skipped work doesn't count as done.
export function next(p, now, runs = Boolean(p.until), done = p.done) {
  const n = again({ ...p, phase: p.phase === "work" ? "break" : "work", done });
  return runs ? { ...n, until: now + n.left } : n;
}
// What a pomodoro that has run out turns into, else null. Found out late (the app was closed, the computer
// asleep), the next half waits for the person.
export const over = (p, now) => (p.until && now >= p.until ? next(p, now, now - p.until < LATE, p.done + (p.phase === "work" ? 1 : 0)) : null);

export const passed = (w, now) => w.base + (w.since ? Math.max(0, now - w.since) : 0);
export const press = (w, now) => (w.since ? { base: passed(w, now), since: 0 } : { ...w, since: now });
