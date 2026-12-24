// WakeProbe, ActedCheck and HeldInput (apps/web/src/connection/wake-probe.ts, acted-check.ts, terminal/held-input.ts) over
// one line: a wake or a person's act leads to a question, and a question without a sign of life to a redial.
// Left out: lengths of time, and how a carried session resends its records once (record-resume). Taken as given: a line
// that is up gives credit for an upload, or answers the question, before the wait for it ends.
let session = true; // the line's session can be carried on over a new socket; else a redial opens a new connection
let line: "up" | "stalled" | "dead" = "up";
let phase: "idle" | "watching" | "asked" | "redial" = "idle";
let upload: "none" | "out" | "whole" | "lost" = "none";
let input: "none" | "held" | "sent" | "arrived" | "lost" = "none";
let arrivals = 0;
let unheard = false; // a person acted and nothing was heard since
let typedAsked = false;
let lostOnLiveLine = false;
let changes = 0;

// Credit shows only while an upload goes out over a line that carries it.
const credit = () => line === "up" && upload === "out";

export const withoutSession = () => {
  if (phase === "idle" && input === "none" && upload === "none" && changes === 0) session = false;
};
export const change = (to: "up" | "stalled" | "dead") => {
  if (changes === 2 || line === "dead" || phase === "redial" || to === line) return;
  line = to;
  changes += 1;
};
export const drop = () => {
  if (upload === "none" && phase !== "redial") upload = "out";
};
export const uploaded = () => {
  if (!credit()) return;
  upload = "whole";
  unheard = false;
};
// A key, or a terminal asked for. Held while a question is out or the session is being carried on.
export const act = () => {
  if (input !== "none") return;
  if (phase === "asked" || phase === "redial") {
    typedAsked = true;
    input = "held";
    return;
  }
  input = "sent";
  unheard = true;
  if (phase === "idle" && session) phase = "watching";
};
// What was sent waits behind the upload. A program that hides what is typed sends nothing back.
export const arrives = (echoes: boolean) => {
  if (input !== "sent" || line !== "up" || upload === "out") return;
  input = "arrived";
  arrivals += 1;
  if (echoes) unheard = false;
};
export const wake = () => {
  if (phase === "idle" || phase === "watching") phase = "asked";
};
export const quietEnds = () => {
  if (phase !== "watching") return;
  if (credit()) unheard = false;
  phase = unheard ? "asked" : "idle";
};
// The line has answered, or is a new one: what waited goes out, as anything typed from now on does.
const release = () => {
  typedAsked = false;
  if (input === "held") input = "sent";
};
export const answered = () => {
  if (phase !== "asked" || line !== "up" || upload === "out") return;
  phase = "idle";
  unheard = false;
  release();
};
const lose = () => {
  phase = "redial";
  unheard = false;
  if (upload === "out") {
    upload = "lost";
    if (line === "up") lostOnLiveLine = true;
  }
  if (!session && input === "sent") input = "lost";
};
export const waitEnds = () => {
  if (phase !== "asked" || credit()) return;
  if (line !== "up" || upload === "out") lose();
};
export const heartbeatsMissed = () => {
  if (line === "dead" && phase !== "redial") lose();
};
export const redialed = () => {
  if (phase !== "redial") return;
  line = "up";
  phase = "idle";
  release();
};

export const aLiveUploadIsNeverLost = () => !lostOnLiveLine;
export const nothingArrivesTwice = () => arrivals <= 1;
// Typed while the line was being asked: it waits, so a redial cannot take it along.
export const inputTypedWhileAskedIsKept = () => !(typedAsked && input === "lost");
export const everyUnansweredActIsWatched = () => !(unheard && session && phase === "idle");
