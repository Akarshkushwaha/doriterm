# Host operations through the SDK

Use `connect()` and the host/mesh handles instead of command-line host syntax. `dt.host.status()` reports the host socket and relay; `dt.host.devices()` lists paired devices. Host installation or updates are external bootstrap work and may be performed by the person or an explicitly requested installer; runtime inspection and mesh changes stay in the SDK.

## Inspect

```ts
const { connect } = await import(`${process.env.HOME}/.agents/skills/doriterm/scripts/sdk.ts`);
await using dt = connect();
const host = await dt.host.status();
const devices = await dt.host.devices();
const mesh = await dt.mesh.status();
```

## Enroll and invite

```ts
await dt.mesh.enroll("user@box", { dryRun: true });
const enrolled = await dt.mesh.enroll("user@box");
await dt.mesh.invite(`${process.env.HOME}/doriterm-invite`);
await dt.mesh.join(`${process.env.HOME}/doriterm-invite`);
```

Keep invite paths private. `enroll` uses the SDK's machine transport and waits for the resulting member; inspect its result and then `dt.mesh.status()`.

## Destructive changes

Resolve the exact member, show the preview, obtain approval, then pass the unchanged preview:

```ts
const preview = await dt.mesh.previewRevoke("old-box");
await dt.mesh.revoke(preview);
const leave = await dt.mesh.previewLeave();
await dt.mesh.leave(leave);
await dt.mesh.rename("old-box", "new-box");
```

A revoke or leave is permanent and requires re-enrollment to recover. Never print join links or host keys.
