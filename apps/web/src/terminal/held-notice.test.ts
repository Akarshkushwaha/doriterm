import type { MachineView } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { unknownNotice } from "./held-notice.tsx";

// #5322: a machine added by hand over ssh or with a command still runs typed input once its line is back; a mesh member
// and this page's own computer may have lost it.

/** A machine as `machine.list` reports it, reached over ssh unless the test reaches it another way. */
const view = (name: string, target: string, via?: true): MachineView => ({
  host: name,
  id: `${name}-id`,
  name,
  state: "connected",
  target,
  ...(via ? { via: true } : {}),
  version: "0.1.29",
});

/** A computer that joined the mesh and runs our host: the pinned `connect --mesh` line (mesh/groups.ts). */
const memberLine = `exec '/opt/doriface/bin/doriface-host' connect --mesh --state-dir '/var/lib/doriface' ${"a".repeat(25)}q`;
/** A machine another computer added by hand, listed here through that member's `connect --attached` line (#2997). */
const attachedLine = `exec '/opt/doriface/bin/doriface-host' connect --attached --state-dir '/var/lib/doriface' ${"a".repeat(25)}q box`;

const ADDED_BY_HAND = {
  title: "Typed input may still run later",
  hint: "Check the terminal before you type again.",
};
const MAY_NOT_HAVE_ARRIVED = {
  title: "Typed input may not have arrived",
  hint: "Check the terminal before you type on.",
};

test("a hand-added machine on the computer the page is connected to says the input may still run later", () => {
  expect(unknownNotice("box/t1", [view("box", "build@box.local")])).toEqual(ADDED_BY_HAND);
});

test("a hand-added machine added with a command says the input may still run later", () => {
  const command = view("build-box", "sh -c 'exec env bun machine-connect.ts' sh", true);
  expect(unknownNotice("build-box/t7", [command])).toEqual(ADDED_BY_HAND);
});

test("a hand-added machine on another computer of the mesh says the input may still run later", () => {
  expect(unknownNotice("box/t1", [view("box", attachedLine, true)])).toEqual(ADDED_BY_HAND);
});

test("a mesh member keeps saying the input may not have arrived", () => {
  expect(unknownNotice("build/t1", [view("build", memberLine, true)])).toEqual(MAY_NOT_HAVE_ARRIVED);
});

test("this page's own computer keeps saying the input may not have arrived", () => {
  expect(unknownNotice("t7", [view("box", "build@box.local")])).toEqual(MAY_NOT_HAVE_ARRIVED);
});

test("until machine.list has answered, a machine that is not this page's own uses the words for one added by hand", () => {
  expect(unknownNotice("box/t1", [])).toEqual(ADDED_BY_HAND);
});
