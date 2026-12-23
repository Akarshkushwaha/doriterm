### Reliability

- In the agent SDK, `box.stats()` still answers when docker or omo cannot be ended normally, and a stream that timed out
  while opening no longer keeps the script running.
