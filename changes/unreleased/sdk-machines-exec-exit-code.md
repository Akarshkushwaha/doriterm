### Reliability

- In the agent SDK, `machines exec` on the command line now exits 1 when a machine was rejected or skipped, or the
  command failed on one. It used to exit 0, so a script went on. The whole result is still printed.
