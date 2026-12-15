### Terminal

- A tab whose shell you close with Ctrl+D or `exit` now goes as soon as the shell ends, even in its first five
  seconds. Only a program that fails at launch (a non-zero exit or a signal) keeps its pane for those seconds, so its
  error stays readable. (#3844)
