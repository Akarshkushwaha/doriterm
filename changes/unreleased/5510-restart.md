### Agent SDK and skill

- A read, and a write that is safe to repeat, now waits up to 10 seconds for a core or host that restarts and is sent
  again. Any other write is never sent twice: its error says that nothing was sent, or which read shows what happened.
  `connect({ restartWaitSeconds: 0 })` turns the wait off. (#5510)
- A core whose socket this process may not open is no longer reported as stopped: the error says so and does not ask you
  to start it. (#5510)
- A keyed send that never reached the core leaves its key free, so the retry is typed. (#5510)
