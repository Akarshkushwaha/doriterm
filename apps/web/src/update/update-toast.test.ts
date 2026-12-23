import { expect, test } from "bun:test";
import { UPDATE_TOAST_ID, updateToast } from "./update-toast.ts";

test("ready and restarting share one toast, offer Restart now, and the countdown dismisses with its own length", () => {
  const ready = updateToast({ kind: "ready", version: "0.2.0", automatic: true });
  const restarting = updateToast({ kind: "restarting", version: "0.2.0", seconds: 60 });
  expect([ready?.id, ready?.restart, restarting?.id, restarting?.restart]).toEqual([
    UPDATE_TOAST_ID,
    true,
    UPDATE_TOAST_ID,
    true,
  ]);
  expect(restarting?.timeout).toBe(60_000);
});

test("a refused install replaces the update toast and gives the system's reason", () => {
  const refused = updateToast({ kind: "refused", version: "0.2.0", message: "EACCES: permission denied" });
  expect([refused?.id, refused?.type, refused?.restart]).toEqual([UPDATE_TOAST_ID, "warning", false]);
  expect(refused?.description).toStartWith("EACCES: permission denied. Doriterm keeps running");
  const sentence = updateToast({ kind: "refused", version: "0.2.0", message: "The disk is full. " });
  expect(sentence?.description).toStartWith("The disk is full. Doriterm keeps running");
});

test("someone back during the countdown closes the update toast", () => {
  expect(updateToast({ kind: "postponed", version: "0.2.0" })).toBeNull();
});

test("the outcome of an automatic install is a toast of its own with nothing to restart", () => {
  const installed = updateToast({ kind: "installed", version: "0.2.0" });
  const failed = updateToast({ kind: "not-installed", version: "0.2.0" });
  expect([installed?.type, installed?.id, installed?.restart]).toEqual(["success", undefined, false]);
  expect([failed?.type, failed?.id, failed?.restart]).toEqual(["warning", undefined, false]);
});
