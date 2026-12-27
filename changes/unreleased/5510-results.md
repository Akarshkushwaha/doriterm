### Agent SDK and skill

- `dt.agents.handOut(task, ...)` gives work to an agent on any machine of the mesh, the agent reports completed, blocked
  or failed with a summary and paths, and `dt.agents.result(task)` reads that also after a restart. Without a report it
  says what is known: the worker ended, never got the task, went quiet, or nobody can tell. (#5510)
