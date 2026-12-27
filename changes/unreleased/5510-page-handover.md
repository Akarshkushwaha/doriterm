### Agent SDK and skill

- `dt.browser.handOver(pane, reason)` gives a browser pane to the person, for a sign-in or a last press that pays or
  publishes, and `dt.browser.waitForReturn(pane)` tells when they gave it back. Meanwhile no agent can act on the page,
  read it or take it back. (#5510)
