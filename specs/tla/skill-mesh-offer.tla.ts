// offered() in skills/doriterm/scripts/src/mesh.ts: the host holds one offer and a new one voids it, so one client's
// enrollments (a, b) and its invite (i) open theirs in turn. An invite's turn ends once its link is handed out: a later
// offer voids it, as mesh.md says. Left out: offers another client or the app opens, and expiry.
type Caller = "a" | "b" | "i";
let phase = { a: "waiting", b: "waiting", i: "waiting" };
let turn: "free" | Caller = "free";
let held: "none" | Caller = "none";
let refused = false;

export function open(id: Caller) {
  if (phase[id] !== "waiting") return;
  if (turn !== "free") return;
  held = id;
  if (id === "i") {
    phase[id] = "done";
    return;
  }
  turn = id;
  phase[id] = "using";
}

export function join(id: "a" | "b") {
  if (phase[id] !== "using") return;
  if (held !== id) refused = true;
  held = "none";
  phase[id] = "done";
  turn = "free";
}

export function fail(id: "a" | "b") {
  if (phase[id] !== "using") return;
  phase[id] = "done";
  turn = "free";
}

export const noEnrollmentJoinsWithAVoidedLink = () => !refused;
export const theTurnIsHeldOnlyWhileInUse = () => turn === "free" || (turn !== "i" && phase[turn] === "using");
