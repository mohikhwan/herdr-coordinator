// Workers: who works on what, in which phase, and what waits for the person. One mod, seven views,
// chosen by props().role: "side" (the sidebar), "panel" (the side panel's Worker tab), "new" (the
// form for a new worker), "boss" (a coordinator's: its name, picture, provider, and who takes over), "spend" and "team"
// (the windows behind two of its figures), and without one the Kanban board, which `mod.open workers` shows.
//
// workers.py is the only writer of workers/workers.json: the coordinators and the workers call it
// from their terminals, the views here from their buttons. COORDINATOR.md is what a coordinator
// is told; a copy in workers/COORDINATOR.md replaces it.
import { View, div } from "gpui-kit";
import { props, theme, window, checking } from "herdr";
import { follow } from "./data.js";
import { side, announce } from "./side.js";
import { board } from "./board.js";
import * as inbox from "./inbox-board.js";
import * as form from "./compose.js";
import * as crew from "./boss.js";
import * as worker from "./panel.js";
import * as overview from "./overview.js";
import * as modals from "./modals.js";

export default class Workers extends View {
  init(_props, cx) {
    this.role = props()?.role ?? "board";
    if (this.role === "panel") worker.setup(this, cx);
    if (checking()) return;
    if (this.role === "board") inbox.setup(this, cx);
    if (this.role === "new") form.setup(this, cx);
    if (this.role === "boss") crew.setup(this, cx);
    if (this.role === "panel") overview.setup(this, cx);
    if (this.role === "spend" || this.role === "team") modals.setup(this, cx);
    cx.spawn((cx) => follow(this, cx, this.role === "side" ? () => announce(this) : null));
    cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.notify(); });
  }

  render(cx) {
    const t = theme();
    if (this.role === "side") return side(this, t, cx);
    if (this.role === "panel") return worker.panel(this, t, cx);
    if (this.role === "new") return form.compose(this, t);
    if (this.role === "boss") return crew.boss(this, t, cx);
    if (this.role === "spend") return modals.spend(this, t);
    if (this.role === "team") return modals.team(this, t);
    return board(this, t);
  }
}
