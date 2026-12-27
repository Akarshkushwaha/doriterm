import { describe, expect, test } from "bun:test";
import { coreError } from "../src/errors.ts";
import { MAX_REPORT_BYTES } from "../src/task-report-doc.ts";
import { taskMesh, ticketIn } from "./support/task-mesh.ts";

const DONE = { state: "completed", summary: "fixed it", paths: ["/srv/out.md"] } as const;

const handedOut = async (asker: "ay" | "bee" = "ay", on: "local" | "far" = "local") => {
  const mesh = taskMesh();
  const far = asker === "ay" ? "bee" : "ay";
  const workerSide = on === "local" ? asker : far;
  const { task, address } = await mesh
    .client(asker, "t9")
    .handOut("Fix the parser.", { run: ["claude"], ...(on === "local" ? {} : { on: far }) });
  const id = address.slice(address.lastIndexOf("/") + 1);
  return {
    mesh,
    task,
    address,
    id,
    workerSide,
    ticket: ticketIn(mesh.given(workerSide, id)),
  } as const;
};

describe("a report", () => {
  test.each([
    ["ay", "local"],
    ["ay", "far"],
    ["bee", "far"],
  ] as const)(
    "from the worker %s handed a task to (%s) is read after both sides restarted",
    async (asker, on) => {
      const { mesh, task, address, id, workerSide, ticket } = await handedOut(asker, on);

      await mesh.client(workerSide, id).report({ ticket, ...DONE });

      expect(await mesh.client(asker).result(task)).toMatchObject({
        task,
        address,
        state: "completed",
        report: { summary: "fixed it", paths: ["/srv/out.md"], atMs: 1_000, from: id },
      });
    },
  );

  test("is accepted once: the same one again changes nothing, another one is refused", async () => {
    const { mesh, task, id, ticket } = await handedOut();
    const worker = mesh.client("ay", id);

    expect(await worker.report({ ticket, ...DONE })).toMatchObject({ repeated: false });
    const stored = mesh.stored("ay");
    expect(await mesh.client("ay", id).report({ ticket, ...DONE })).toMatchObject({
      repeated: true,
    });
    await expect(worker.report({ ticket, state: "failed", summary: "no" })).rejects.toMatchObject({
      kind: "wrong_state",
      code: "already_reported",
    });

    expect(mesh.stored("ay")).toBe(stored);
    expect(await mesh.client("ay").result(task)).toMatchObject({ state: "completed" });
  });

  test("two at the same moment: one is accepted, the other told so", async () => {
    const { mesh, task, id, ticket } = await handedOut();

    const told = await Promise.allSettled(
      (["completed", "failed"] as const).map((state) =>
        mesh.client("ay", id).report({ ticket, state, summary: state }),
      ),
    );

    expect(told.map((each) => each.status).toSorted()).toEqual(["fulfilled", "rejected"]);
    const won = told[0]?.status === "fulfilled" ? "completed" : "failed";
    expect(await mesh.client("ay").result(task)).toMatchObject({
      state: won,
      report: { summary: won },
    });
  });

  test("from the terminal's next occupant, which has no ticket, is refused", async () => {
    const { mesh, id, ticket } = await handedOut();
    const [taskId = ""] = ticket.split(".");
    mesh.put("ay", id, { pid: 200, argv: ["bash"] });
    const next = mesh.client("ay", id);

    for (const guess of ["", id, taskId, `${taskId}.${"0".repeat(32)}`]) {
      await expect(next.report({ ticket: guess, ...DONE })).rejects.toMatchObject({
        kind: "not_ours",
        code: "wrong_ticket",
      });
    }
  });

  test("names the terminal it came from when that is not the one that got the task", async () => {
    const { mesh, task, id, ticket } = await handedOut();

    await mesh.client("ay", "t77").report({ ticket, ...DONE });

    expect((await mesh.client("ay").result(task)).evidence).toContain(`from t77, not from ${id}`);
  });

  test("that is too long, empty or names a relative path is refused with nothing recorded", async () => {
    const { mesh, id, ticket } = await handedOut();
    const worker = mesh.client("ay", id);
    const stored = mesh.stored("ay");

    await expect(
      worker.report({ ticket, state: "completed", summary: "x".repeat(MAX_REPORT_BYTES) }),
    ).rejects.toMatchObject({ kind: "too_large" });
    await expect(worker.report({ ticket, ...DONE, summary: " " })).rejects.toMatchObject({
      kind: "usage",
    });
    await expect(worker.report({ ticket, ...DONE, paths: ["out.md"] })).rejects.toMatchObject({
      kind: "usage",
    });

    expect(mesh.stored("ay")).toBe(stored);
  });
});

describe("handing out", () => {
  test("puts the ticket in the task's text and only its hash in the document", async () => {
    const { mesh, id, ticket } = await handedOut();
    const text = mesh.given("ay", id);

    expect(text).toStartWith("Fix the parser.");
    expect(text).toContain("/opt/bun '/opt/my skill/cli.ts' agents report --ticket ");
    expect(mesh.stored("ay")).not.toContain(ticket.split(".")[1] ?? "none");
  });

  test("to a machine where no worker could report hands out nothing", async () => {
    const mesh = taskMesh();
    mesh.state.skill = false;

    await expect(mesh.client("ay").handOut("x", { run: ["omo"], on: "bee" })).rejects.toMatchObject(
      {
        kind: "unsupported",
        code: "no_report_command",
      },
    );

    expect(mesh.stored("bee")).toBe("null");
  });

  test("that the core refused leaves no record, and one whose reply was lost is found again", async () => {
    const mesh = taskMesh();
    const asker = mesh.client("ay");
    mesh.state.start = "refuse";
    await expect(asker.handOut("x", { run: ["nosuch"], on: "bee" })).rejects.toMatchObject({
      code: "spawn_failed",
    });
    expect(await asker.tasks({ on: "bee" })).toEqual([]);

    mesh.state.start = "lose reply";
    await expect(asker.handOut("x", { run: ["omo"], on: "bee" })).rejects.toMatchObject({
      code: "handed_unclear",
    });

    const [row] = await mesh.client("ay").tasks({ on: "bee" });
    expect(await mesh.client("ay").result(row?.task ?? "")).toMatchObject({ address: "bee/t1" });
  });

  test("keeps the record of a started worker whose terminal could not be recorded", async () => {
    const mesh = taskMesh();
    mesh.state.failWritesFrom = 2;

    await expect(mesh.client("ay").handOut("x", { run: ["omo"] })).rejects.toMatchObject({
      code: "handed_unclear",
    });
    mesh.state.failWritesFrom = Number.POSITIVE_INFINITY;

    const ticket = ticketIn(mesh.given("ay", "t1"));
    expect(await mesh.client("ay", "t1").report({ ticket, ...DONE })).toMatchObject({
      repeated: false,
    });
  });

  test("to one that runs reaches it between turns only, and never one a person opened", async () => {
    const mesh = taskMesh();
    mesh.put("bee", "t1", { pid: 5, reported: true, turn: 3, status: { state: "idle" } });
    mesh.put("bee", "t2", { pid: 6, reported: true, status: { state: "working" } });
    mesh.put("bee", "t3", { pid: 7, name: "opened-1" });
    const asker = mesh.client("ay");

    const { task } = await asker.handOut("more", { to: "bee/t1" });
    await expect(asker.handOut("more", { to: "bee/t2" })).rejects.toMatchObject({
      code: "worker_busy",
    });
    await expect(asker.handOut("more", { to: "bee/t3" })).rejects.toMatchObject({
      kind: "protected",
    });

    expect((await asker.tasks({ on: "bee" })).map((row) => row.task)).toEqual([task]);
    await mesh.client("bee", "t1").report({ ticket: ticketIn(mesh.given("bee", "t1")), ...DONE });
    expect(await asker.result(task)).toMatchObject({ address: "bee/t1", state: "completed" });
  });
});

test.each(["done", "idle", "error"])(
  "a worker that rests at %s takes another task",
  async (state) => {
    const mesh = taskMesh();
    mesh.put("ay", "t1", { pid: 5, reported: true, turn: 1, status: { state } });

    expect(await mesh.client("ay").handOut("-v is broken", { to: "t1" })).toMatchObject({
      address: "t1",
    });
    expect(mesh.given("ay", "t1")).toStartWith(" -v is broken");
  },
);

describe("a result", () => {
  test("whose report lands while its worker's end is read is that report, not a death", async () => {
    const { mesh, task, id, ticket } = await handedOut();
    mesh.put("ay", id, { state: "finished", exit_code: 0 });
    mesh.state.onGet = async () => {
      mesh.state.onGet = undefined;
      await mesh.client("ay", id).report({ ticket, ...DONE });
    };

    expect(await mesh.client("ay").result(task)).toMatchObject({ state: "completed" });
  });

  test("on a machine that does not answer is unknown, and is there once it is back", async () => {
    const { mesh, task, id, ticket } = await handedOut("ay", "far");
    mesh.state.linked = false;
    await mesh.client("bee", id).report({ ticket, ...DONE });

    const cut = await mesh.client("ay").result(task);
    expect(cut.state).toBe("unknown");
    expect(cut.evidence).toContain("lost the line to bee");

    mesh.state.linked = true;
    expect(await mesh.client("ay").result(task)).toMatchObject({ state: "completed" });
  });

  test("of a task nobody handed out, or a failure that is no silence, is thrown", async () => {
    const mesh = taskMesh();
    await expect(mesh.client("ay").result("bee/r0")).rejects.toMatchObject({ kind: "not_found" });
    await expect(mesh.client("ay").result("nosuch/r0")).rejects.toMatchObject({
      kind: coreError("machine_unknown", "").kind,
    });
  });
});
