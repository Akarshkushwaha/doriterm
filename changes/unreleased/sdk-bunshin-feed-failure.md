### Reliability

- In the agent SDK, a program that listens to `dt.bunshin.events()` keeps running when a machine stops or has no Bun.
  The failure is printed, or goes to the new `connect({ reportError })`.
