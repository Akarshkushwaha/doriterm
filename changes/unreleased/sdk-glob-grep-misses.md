### Reliability

- In the agent SDK, `files.glob` finds every file beside a large subfolder and enters a linked folder. `files.grep` keeps
  its matches when something cannot be read, lists that under `unread`, and stops reading at its limit.
