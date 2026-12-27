### Agent SDK and skill

- `dt.ask.person(question, choices, { key })` puts one question with buttons on the person's devices, and
  `dt.ask.wait(key)` brings the answer, also after a restart. An agent can take a question back with
  `dt.ask.withdraw(key)`. (#5510)
