### Notifications

- A desktop notification no longer shows when you turn notifications off, or bring its pane into view, while its
  terminal is still being looked up. (#1929)
- A slow host no longer delays a notification: the host waits at most 1.5 s to name the terminal, then sends it with
  the machine name alone, and it reads the terminal once for a permission or a question. (#1929)
- Invisible characters such as soft hyphens and zero-width spaces are removed from notification text, and a name made
  only of them is left out. Emoji joined into one picture keep their joiner. (#1929)
