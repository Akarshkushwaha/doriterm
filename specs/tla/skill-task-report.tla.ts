// A handed-out task's report: agents.report() (task-report-send.ts) and agents.result() (task-report.ts). The
// report lies in a document of the worker's core, written by compare-and-set, and any program that reaches the core may
// write that document at any moment: `writer`. The ticket is in a private file on the worker's machine and in the
// asker's own file; a record made with it is `first` or `second` (two sends with different words), any other `foreign`.
// The asker keeps its file over a restart and forgets a half-read answer.
// Left out: a program of the worker's user that opens the ticket's file, whose report nothing tells from the worker's; a
// foreign record that copies a report made with the ticket, which is that report; and the 200 records a document keeps.
type Who = "first" | "second";
type Pc = "idle" | "read" | "told" | "refused";
type Doc = "none" | "foreign" | Who;
type Asker = "idle" | "readTerminal" | "sawTerminal" | "saysReport" | "saysDied" | "saysUnknown" | "saysExpired";

let doc: Doc = "none";
let version = 0;
let writes = 0;
let ticket = true;
let expired = false;
let pc: Record<Who, Pc> = { first: "idle", second: "idle" };
let seenVersion: Record<Who, number> = { first: 0, second: 0 };
let seenDoc: Record<Who, Doc> = { first: "none", second: "none" };
let keptOut = false;
let overwroteReport = false;
let workerRuns = true;
let coreUp = true;
let restarts = 0;
let asker: Asker = "idle";
let sawDead = false;
let saidWords: Doc = "none";
let saidLate = false;
let diedOverReport = false;

const other = (id: Who): Who => (id === "first" ? "second" : "first");
const verifies = (record: Doc) => record === "first" || record === "second";

// report(): the ticket's file, then doc.get.
export function read(id: Who) {
  if (!coreUp || !workerRuns || pc[id] !== "idle") return;
  if (!ticket || expired) {
    pc[id] = doc === id ? "told" : "refused";
    return;
  }
  seenVersion[id] = version;
  seenDoc[id] = doc;
  pc[id] = "read";
}

// The seal of what stood there decides; then doc.set at the version read. A lost reply leaves the ticket there.
export function write(id: Who, reply: "arrives" | "is lost") {
  if (!coreUp || !workerRuns || pc[id] !== "read") return;
  if (verifies(seenDoc[id])) {
    pc[id] = seenDoc[id] === id ? "told" : "refused";
    if (pc[id] === "told") ticket = false;
    return;
  }
  if (seenVersion[id] !== version) {
    pc[id] = "idle";
    return;
  }
  if (doc === other(id)) overwroteReport = true;
  doc = id;
  version++;
  pc[id] = reply === "arrives" ? "told" : "idle";
  if (reply === "arrives") ticket = false;
}

// A worker that was refused although the ticket was good and no report of this task stood there.
export function lookAtRefusal(id: Who) {
  if (pc[id] === "refused" && ticket && !expired && seenDoc[id] === "foreign") keptOut = true;
}

export function writer(what: "a record" | "nothing") {
  if (!coreUp || writes === 2) return;
  writes++;
  version++;
  doc = what === "a record" ? "foreign" : "none";
}

export function thirtyDaysPass() {
  expired = true;
}

export function workerEnds() {
  workerRuns = false;
}

export function workerCoreStops() {
  if (!coreUp || restarts === 1) return;
  coreUp = false;
  restarts++;
  for (const id of ["first", "second"] as const) if (pc[id] === "read") pc[id] = "idle";
  if (asker === "readTerminal" || asker === "sawTerminal") asker = "saysUnknown";
}

export function workerCoreStarts() {
  coreUp = true;
}

export function askerRestarts() {
  asker = "idle";
  sawDead = false;
  saidWords = "none";
  saidLate = false;
}

// look(): the asker's own file and its time, then the record and its seal.
const look = (whenNone: Asker) => {
  if (expired) {
    asker = "saysExpired";
    return;
  }
  if (doc === "none") {
    asker = whenNone;
    return;
  }
  if (!verifies(doc)) {
    asker = "saysUnknown";
    return;
  }
  asker = "saysReport";
  saidWords = doc;
  saidLate = expired;
};

export function askReport() {
  if (coreUp && asker === "idle") look("readTerminal");
}

export function askTerminal() {
  if (!coreUp || asker !== "readTerminal") return;
  sawDead = !workerRuns;
  asker = "sawTerminal";
}

// The record once more, after the terminal.
export function answer() {
  if (!coreUp || asker !== "sawTerminal") return;
  look(sawDead ? "saysDied" : "idle");
  if (asker === "saysDied" && doc !== "none") diedOverReport = true;
}

export const onlyWordsMadeWithTheTicket = () => asker !== "saysReport" || verifies(saidWords);
export const nothingIsToldPastItsTime = () => !saidLate;
export const aForeignRecordKeepsNoWorkerOut = () => !keptOut;
export const theFirstReportStands = () => !overwroteReport;
export const noDeathIsToldOverARecord = () => !diedOverReport;
