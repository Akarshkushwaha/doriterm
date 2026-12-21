---
name: doriterm
description: "Use Doriterm for persistent terminals, remote machines, files, agents, browser panes, mesh and host operations. Prefer the typed SDK in scripts/sdk.ts for every workflow; it connects directly to the core and host sockets without shelling out."
metadata:
  version: "unreleased"
---

# Doriterm

Use the Doriterm SDK as the default interface. It is typed, JSON-RPC based, and keeps work alive when a caller or app closes. Host installation is the only break-glass operation that may require an external installer; all runtime work belongs in the SDK.

```ts
const { connect } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/sdk.ts`);
await using dt = connect();
const machines = await dt.machines.list();
const box = await dt.machines.get("build");
const result = await box.exec("bun test", { timeoutSeconds: 120 });
```

## Core patterns

| Need                               | SDK                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| Discover machines and terminals    | `dt.machines.list()`, `dt.terminals.list({ on, all, labels })`, `box.terminals.list()`             |
| Run commands and inspect a machine | `box.exec(command, options)`, `box.stats()`                                                        |
| Fan out work                       | `dt.machines.fanout(selector, (box) => box.exec(...))`; inspect `fulfilled`, `rejected`, `skipped` |
| Start persistent work              | `box.spawn(command, { name, labels, cwd })`, then `dt.terminal(address)`                           |
| Read, wait, message and label      | `term.read(lines)`, `term.wait(options)`, `term.send(text, options)`, `term.label(labels)`         |
| Files                              | `box.files.read/write/edit/list/glob/grep/delete`; bytes via `readBytes`                           |
| Browser and ports                  | `dt.browser.*`, `dt.net.forward()`, `dt.net.connect()`                                             |
| Mesh and host                      | `dt.host.status()`, `dt.mesh.status/enroll/invite/join/previewRevoke/revoke/leave/rename()`        |
| Window state                       | `dt.workspace.*`, `dt.panes.*`, `dt.panels.*`, `dt.viewer.*`, `dt.sessions.*`                      |
| Agents and waiting questions       | `dt.agents.tree/children/stop/waiting/answer()`                                                    |

`await using dt = connect()` closes subscriptions when the scope exits; spawned jobs remain alive. A shared client must be closed explicitly with `await dt.close()`. Import from `scripts/sdk.ts`, not from internal `src/` modules.

## Safety

Touch only terminals and jobs you started or were given by name. Subscribe with `dt.events()` before taking state snapshots. Use `term.wait()` instead of sleep loops. Keep invite links and host keys in private files; `dt.mesh.invite(path)` writes a 0600 invite and returns metadata without exposing the link. Preview destructive mesh actions, obtain approval, then call `dt.mesh.revoke(preview)` or `dt.mesh.leave(preview)`.

## Long jobs and agents

Start work with `box.spawn(...)` or `dt.run(...)`, record the returned address, and read it through `dt.terminal(address)`. Use labels to identify ownership and state. Send one message with a stable key and expected occupant when needed:

```ts
const term = await box.spawn("omo", { name: "review", cwd: "~/repo", labels: { task: "review" } });
await dt.terminal(term.address).send("Review src/x.ts and report findings.", { key: "review.1" });
const report = await dt.terminal(term.address).wait({ timeoutSeconds: 300 });
```

For detailed signatures, return values and error kinds, read `references/sdk.md`. Use the focused references for browser, GUI, mesh, host, window, recipes, orchestration, Bunshin and OmO. The installed binaries are implementation details; do not build workflows around raw command-line syntax.
