# Audit log of remote calls

Every host records the calls that another machine or a paired device makes on it, so the owner can see who ran what. The log never leaves the machine.

## Where it lives

`<state dir>/audit/remote-calls.log`. The state dir is `$DORIFACE_HOST_STATE_DIR`, else `$XDG_STATE_HOME/doriface-host`, else `~/.local/state/doriface-host`. Only the owner can read the directory (0700) and the file (0600; an owner-only ACL on Windows). When the file passes 4 MiB it is renamed to `remote-calls.log.1`, and older copies move to `.2` up to `.4`. The oldest is deleted.

`doriface-host audit status [--json]` prints the path and how many records the running host has written. It also prints how many it could not write, with the last error code. A failed write (a full disk, a file that cannot be opened) never fails or delays the call itself.

## What a record holds

One JSON object per line:

| field                                                 | meaning                                                                                                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `at`                                                  | when the call started (ISO 8601)                                                                                                                   |
| `caller`                                              | `{kind, id, name?}`: a mesh `member` or `client` by its hostId and name, or a `device` by the 8-character id `doriface-host devices list` shows    |
| `via`                                                 | `lan`, `relay` or `mcp`                                                                                                                            |
| `op`                                                  | `exec`, `spawn` (a new terminal), `file-read`, `file-write`, `file-edit`, `input` (text or keys sent into a terminal), or `mcp` (an MCP tool call) |
| `argv`, `argc`, `shell`                               | the first three words of the command, each cut to 80 characters; how many words it had; `true` when it was a shell line                            |
| `path`, `cwd`, `on`, `terminal`                       | where the call acted, when it says                                                                                                                 |
| `result`, `exit`, `signal`, `timedOut`, `error`, `ms` | how it ended (`ok`, `error`, or `closed` when the session ended first), an exec's exit code, a JSON-RPC error code, and how long it took           |

## What a record never holds

A record never holds stdin, environment variables, file contents, edits, text sent to a terminal, command output, or any word of a command after the third. Fields are copied into a record by name, so a field that is not listed above can never reach the log. The three words that are kept are redacted:

- the value of any `NAME=value` or `--flag=value`;
- the word after a flag that names a credential (`--token`, `--password`, `-u`, `-H` and the like), or after `Bearer` or `Basic`;
- everything after the colon of a credential header (`Authorization: ...`);
- the user and password of a URL;
- token-shaped strings (well-known key prefixes, JWTs, and runs of 32 or more letters and digits).

Each is replaced by `<redacted>`.

Read the log with any line tool, for example `tail -n 20 <state dir>/audit/remote-calls.log | jq -c '{at, caller, op, argv}'`.
