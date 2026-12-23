### Reliability

- In the agent SDK, a message with a `key` that was refused because the program was still starting is typed when it is
  sent again. It used to be answered as a `duplicate` and never typed. The error is now `busy` / `still_starting`, not
  `unreachable`. (#5104)
