### Agent SDK and skill

- `dt.agents.wait({ for: "any" })` waits for news of any of an agent's children and `for: "all"` until all are done, on
  every machine. It says for each child what happened and what to do next. A wait that was cut off misses nothing when
  it is run again with the cursor of the last answer. (#5510)
- `dt.agents.start("claude", task)` starts Claude Code, Codex, omo or a template with its first task and tells whether
  the agent was seen at work on it. (#5510)
