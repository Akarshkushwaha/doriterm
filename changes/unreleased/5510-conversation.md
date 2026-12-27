### Agent SDK and skill

- `term.conversation()` tells which conversation the agent in a terminal is in, and `term.send` with
  `expect: { conversation }` types nothing once that changed, as after `/new`, `/clear` or `/resume`. It works for
  Claude Code, omo and a Codex that shows its thread id in its title; for others it says that nobody can tell. (#5510)
