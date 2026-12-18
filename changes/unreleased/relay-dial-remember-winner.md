### Connections

- Reconnecting to the relay opens one connection instead of three: the app reuses the route that answered fastest last
  time on the same network, and races all three again when that route fails or the network changes. (#0000)
