// A handed-out task's report: agents.report() and agents.result() in skills/doriterm/scripts/src/task-report.ts. The
// record lives in a document of the worker's core, written by compare-and-set. The ticket is only in the task's text:
// the worker has it, also once its session is resumed; whatever runs next in its terminal has the same terminal id
// and environment and not the ticket. The asker keeps only the task's name, so its restart forgets a half-read answer.
// Left out: a next occupant that finds the ticket in the terminal's scrollback, writes to the document that do not go
// through report(), and records dropped for age.
type Who = "worker" | "again" | "next";
type Pc = "idle" | "read" | "told" | "refused";
type Report = "none" | "worker" | "again" | "next";
type Asker = "idle" | "readRecord" | "readTerminal" | "saysReport" | "saysDied";

let version = 0;
let stored: Report = "none";
let otherWrites: 0 | 1 = 0;
let accepted = 0;
// "again" is a second send with the worker's ticket: the same report repeated, or another process it gave the ticket.
let pc: Record<Who, Pc> = { worker: "idle", again: "idle", next: "idle" };
let seen: Record<Who, 0 | 1 | 2> = { worker: 0, again: 0, next: 0 };
let occupant: "worker" | "next" | "nobody" = "worker";
let coreUp = true;
let restarts = 0;
let asker: Asker = "idle";
let sawDead = false;
let reportedBeforeAnswer = false;

const runs = (id: Who) => (id === "next" ? occupant === "next" : occupant === "worker");
const holdsTicket = (id: Who) => id !== "next";

// report(): doc.get, then the ticket and the first report are checked on what it read.
export function read(id: Who) {
  if (!coreUp || !runs(id) || pc[id] !== "idle") return;
  if (!holdsTicket(id) || stored !== "none") {
    pc[id] = "refused";
    return;
  }
  seen[id] = version === 0 ? 0 : version === 1 ? 1 : 2;
  pc[id] = "read";
}

// doc.set at the version read. A lost reply, or a program that resumes, sends the same again.
export function write(id: Who, reply: "arrives" | "is lost") {
  if (!coreUp || !runs(id) || pc[id] !== "read") return;
  if (seen[id] !== version) {
    pc[id] = "idle";
    return;
  }
  version++;
  stored = id;
  accepted++;
  pc[id] = reply === "arrives" ? "told" : "idle";
}

// Every task of the machine is in the one document.
export function anotherTaskIsWritten() {
  if (!coreUp || otherWrites === 1) return;
  otherWrites = 1;
  version++;
}

// Its program ends, or its core starts something else in its place.
export function workerEnds(then: "next" | "nobody") {
  if (occupant === "worker") occupant = then;
}

export function workerCoreStops() {
  if (!coreUp || restarts === 2) return;
  coreUp = false;
  restarts++;
  if (asker === "readRecord" || asker === "readTerminal") asker = "idle";
}

// The document is on disk; a call the stop cut off is made again.
export function workerCoreStarts() {
  if (coreUp) return;
  coreUp = true;
  for (const id of ["worker", "again", "next"] as const) if (pc[id] === "read") pc[id] = "idle";
}

export function askerRestarts() {
  asker = "idle";
  sawDead = false;
}

export function askReport() {
  if (!coreUp || asker !== "idle") return;
  asker = stored === "none" ? "readRecord" : "saysReport";
}

export function askTerminal() {
  if (!coreUp || asker !== "readRecord") return;
  sawDead = occupant === "nobody";
  asker = "readTerminal";
}

// The record once more, after the terminal.
export function answer() {
  if (!coreUp || asker !== "readTerminal") return;
  reportedBeforeAnswer = stored !== "none";
  asker = stored !== "none" ? "saysReport" : sawDead ? "saysDied" : "idle";
}

export const acceptedOnce = () => accepted <= 1;
export const onlyFromTheWorker = () => stored !== "next";
export const anAcceptedReportStays = () => accepted === 0 || stored !== "none";
export const aToldWorkerIsRecorded = () => pc.worker !== "told" || stored === "worker";
export const noDeathIsToldOverAReport = () => asker !== "saysDied" || (!reportedBeforeAnswer && stored === "none");
