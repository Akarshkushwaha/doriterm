// dt.browser.handOver() in skills/doriterm/scripts/src/browser-handover.ts, with the desktop app as it answers: an agent
// gives its browser pane to the person. Two connections are open at the start: the agent's own, and one of another
// process of the same agent (or of an older SDK) that hears nothing of the hand-over. Each may have a command under way.
// The app closes every connection before it asks the person (`asks`), and the person types only once asked.
// Nobody could end a hand-over that no window shows, so one without the app's `cut` is taken back (`givesUp`). An app
// that asked just then still refuses every agent until the person's press, whatever the document says.
// Left out: a script the agent left in the page before the hand-over, which no closed connection stops.
type Conn = "own" | "other";
type Hold = "agent" | "human" | "nobody" | "given back" | "granted again";

let hold: Hold = "agent";
let open: Record<Conn, boolean> = { own: true, other: true };
let command: Record<Conn, boolean> = { own: false, other: false };
let asked = false;
let cut = false;
let typing = false;
let servedWhileTyping = false;
let returned = false;
let heard = false;
let waits = false;
let restarts: 0 | 1 = 0;

export function sends(id: Conn) {
  if (open[id]) command[id] = true;
}

// The app runs a command that reached it over a connection it still serves.
export function serves(id: Conn) {
  if (!command[id]) return;
  command[id] = false;
  if (open[id] && typing) servedWhileTyping = true;
}

// Writes the hold, then closes this client's own connections.
export function handsOver() {
  if (hold === "agent") hold = "human";
}

export function closesOwn() {
  if (hold === "human") open.own = false;
}

// The app sees a hold without a grant: it closes what is left, and only then draws the reason.
export function appCuts() {
  if (hold !== "human" || asked) return;
  open = { own: false, other: false };
  asked = true;
}

export function appWritesCut() {
  if (asked && hold === "human") cut = true;
}

export function givesUp() {
  if (hold === "human" && !cut) hold = "nobody";
}

export function personTypes() {
  if (asked) typing = true;
}

export function personGivesBack() {
  if (!asked) return;
  typing = false;
  asked = false;
  if (hold !== "human") return;
  returned = true;
  hold = "given back";
}

export function waitsForReturn() {
  if (!heard) waits = true;
}

// The wait reads the document after it subscribed, so it needs no event it may have missed.
export function hearsReturn() {
  if (waits && hold === "given back") heard = true;
}

export function agentRestarts() {
  if (restarts === 1) return;
  restarts = 1;
  waits = false;
  open.own = false;
  command.own = false;
}

// dt.browser.connect(): refused by the SDK while the hold says "human", and by the app while it asks.
export function connectsAgain() {
  if (hold !== "nobody" && (hold !== "given back" || !heard)) return;
  if (asked) return;
  hold = "granted again";
  open.own = true;
}

export const nothingIsServedWhileThePersonTypes = () => !servedWhileTyping;
export const noConnectionIsOpenWhileThePersonTypes = () => !typing || (!open.own && !open.other);
// Once the app confirmed it, only the person ends a hand-over.
export const aConfirmedHandOverStands = () => !cut || hold !== "nobody";
export const aReturnIsHeardOnlyAfterItHappened = () => !heard || returned;
// Whatever was cut off, an agent that waits again can still hear of the return.
export const aReturnStaysReadable = () => !returned || heard || hold === "given back";
