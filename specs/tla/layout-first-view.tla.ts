// apps/web/src/workspace: two new terminals asked for in a row while their runs have not answered, and a view opened
// meanwhile (panels/use-panels.ts openPanel, use-tab-opening.ts addTab, use-machine-runs.ts start + placed,
// use-type-ahead.ts left). The layout starts empty; the feed may list a terminal before its run answers, and it is then
// shown in a tab no document holds, which is not a view the person picked. Writes go one at a time, in the order they
// were asked, each decided on the document it lands on. `left`: the person opening the panel (picks) or a newer start's
// terminal in front sends a start behind; a terminal an older start placed is the app moving the view, not the person.
// Left out: refused writes, other devices, and picks of an existing tab.
type Space = 0 | 1 | 2 | 3 | 4; // none, or the write that made it: start 1's, start 2's, the panel's, the adoption's
type View = "nothing" | "terminal1" | "terminal2" | "panel";
let asked1 = false;
let asked2 = false;
let askedPicks1 = 0;
let askedPicks2 = 0;
let held1: View = "nothing"; // the view when each hold was taken
let held2: View = "nothing";
let listed1 = false;
let listed2 = false;
let alone: 0 | 1 | 2 = 0; // the terminal the feed shows alone in a tab no document holds
let answered1 = false;
let answered2 = false;
let placed1 = false; // its answer put terminal 1 in view
let placed2 = false;
let adopting = false;
let terminalSpace1: Space = 0;
let terminalSpace2: Space = 0;
let panelSpace: Space = 0;
let view: View = "nothing";
let opened = false; // the person opened the panel
let picks = 0; // the person opened another view (openPanel): the view moves to it
let kept = 0; // the terminal shown alone when the panel opened: its tab is saved with the panel
let panelWaits = false; // its write is queued
let place1Waits = false;
let place2Waits = false;
let adoptWaits = false;

export const ask1 = () => {
  if (asked1) return;
  asked1 = true;
  askedPicks1 = picks;
  held1 = view;
};
export const ask2 = () => {
  if (!asked1 || asked2) return;
  asked2 = true;
  askedPicks2 = picks;
  held2 = view;
};
// The feed lists each terminal: the first live one is shown alone until a document holds a tab.
export const list1 = () => {
  if (!asked1 || listed1) return;
  listed1 = true;
  if (alone === 0 && terminalSpace1 === 0 && terminalSpace2 === 0 && panelSpace === 0) alone = 1;
};
export const list2 = () => {
  if (!asked2 || listed2) return;
  listed2 = true;
  if (alone === 0 && terminalSpace1 === 0 && terminalSpace2 === 0 && panelSpace === 0) alone = 2;
};
export const openPanel = () => {
  if (opened) return;
  opened = true;
  kept = alone;
  panelWaits = true;
  view = "panel";
  picks++;
};
// use-type-ahead.ts left: the person opened a view, or a newer start's terminal is in front. The view moving to a
// terminal an older start placed is the app's doing, so this (newer) start still comes to the front.
const behind = (which: 1 | 2): boolean => {
  if (which === 1) {
    if (picks !== askedPicks1) return true;
    if (placed2) return true;
    if (view === held1 || view === "terminal1") return false;
    return true;
  }
  if (picks !== askedPicks2) return true;
  if (view === held2 || view === "terminal2") return false;
  if (view === "terminal1" && placed1) return false;
  return true;
};
// The run answers and the terminal is placed: in view, or behind once the person went elsewhere or a newer start is in.
export const answer1 = () => {
  if (!asked1 || answered1) return;
  answered1 = true;
  place1Waits = true;
  if (!behind(1)) {
    view = "terminal1";
    placed1 = true;
  }
};
export const answer2 = () => {
  if (!asked2 || answered2) return;
  answered2 = true;
  place2Waits = true;
  if (!behind(2)) {
    view = "terminal2";
    placed2 = true;
  }
};
// Adoption of a listed terminal no tab shows (use-adopt-loose.ts); on its first look at once, else after a grace.
export const adopt = () => {
  if (!listed1 || adopting) return;
  adopting = true;
  adoptWaits = true;
};
// newTabWrite: a terminal already shown is not written again, and a shown-alone tab is saved with the write.
export const place1Lands = () => {
  if (!place1Waits) return;
  place1Waits = false;
  if (terminalSpace1 === 0) terminalSpace1 = panelSpace !== 0 ? panelSpace : terminalSpace2 !== 0 ? terminalSpace2 : 1;
  if (terminalSpace2 === 0 && (alone === 2 || kept === 2)) terminalSpace2 = terminalSpace1;
  alone = 0;
};
export const place2Lands = () => {
  if (!place2Waits) return;
  place2Waits = false;
  if (terminalSpace2 === 0) terminalSpace2 = panelSpace !== 0 ? panelSpace : terminalSpace1 !== 0 ? terminalSpace1 : 2;
  if (terminalSpace1 === 0 && (alone === 1 || kept === 1)) terminalSpace1 = terminalSpace2;
  alone = 0;
};
export const adoptLands = () => {
  if (!adoptWaits) return;
  adoptWaits = false;
  if (terminalSpace1 === 0) terminalSpace1 = panelSpace !== 0 ? panelSpace : terminalSpace2 !== 0 ? terminalSpace2 : 4;
  alone = 0;
};
// The panel joins the terminal's space, or is saved with the terminal shown alone in one.
export const panelLands = () => {
  if (!panelWaits) return;
  panelWaits = false;
  const home = terminalSpace1 !== 0 ? terminalSpace1 : terminalSpace2 !== 0 ? terminalSpace2 : 0;
  panelSpace = home === 0 ? 3 : home;
  if (kept === 1 && terminalSpace1 === 0) terminalSpace1 = panelSpace;
  if (kept === 2 && terminalSpace2 === 0) terminalSpace2 = panelSpace;
  alone = 0;
};

const sameSpace = (a: Space, b: Space): boolean => a === 0 || b === 0 || a === b;
export const oneSpace = () =>
  sameSpace(terminalSpace1, terminalSpace2) &&
  sameSpace(terminalSpace1, panelSpace) &&
  sameSpace(terminalSpace2, panelSpace);
export const openedStaysInView = () =>
  !opened ||
  view === "panel" ||
  (view === "terminal1" && askedPicks1 === picks) ||
  (view === "terminal2" && askedPicks2 === picks);
export const newestShown = () => !answered2 || picks !== askedPicks2 || view === "terminal2";
export const waitedForIsShown = () =>
  (!answered1 || picks !== askedPicks1 || view === "terminal1" || (view === "terminal2" && asked2)) &&
  (!answered2 || picks !== askedPicks2 || view === "terminal2");
