### Reliability

- In the agent SDK, `dt.host.status()` now reports a stuck host as running and not answering (`answering: false`),
  with its state dir and relay state. It used to throw.
