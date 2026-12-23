import { expect, test } from "bun:test";
import { type ServiceStart, startedByService } from "./started-by-service.ts";

const start = (platform: NodeJS.Platform, env: ServiceStart["env"], ppid: number, parent = "bash"): ServiceStart => ({
  platform,
  env,
  pid: 4242,
  ppid,
  commandOf: () => parent,
});

test("on Linux only the process systemd started itself, not one that inherited its variables", () => {
  const unit = { INVOCATION_ID: "a1", SYSTEMD_EXEC_PID: "4242" };
  expect(startedByService(start("linux", unit, 900, "systemd"))).toBe(true);
  expect(startedByService(start("linux", { ...unit, SYSTEMD_EXEC_PID: "17" }, 900, "systemd"))).toBe(false);
  expect(startedByService(start("linux", {}, 900, "systemd"))).toBe(false);
});

test("a systemd too old to name the process is recognised as its parent", () => {
  expect(startedByService(start("linux", { INVOCATION_ID: "a1" }, 900, "systemd"))).toBe(true);
  expect(startedByService(start("linux", { INVOCATION_ID: "a1" }, 900, "bash"))).toBe(false);
});

test("on macOS only a job of launchd's own, not a program in a terminal that inherited the variable", () => {
  const job = { XPC_SERVICE_NAME: "com.sisyphuslabs.doriface-host" };
  expect(startedByService(start("darwin", job, 1))).toBe(true);
  expect(startedByService(start("darwin", job, 900))).toBe(false);
  expect(startedByService(start("darwin", {}, 1))).toBe(false);
});
