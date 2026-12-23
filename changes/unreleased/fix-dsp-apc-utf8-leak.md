### Terminal

- An unrecognized APC command (private message, status report, or application APC) carrying UTF-8 text no longer
  leaks fragments of its payload onto the grid as literal characters. A continuation byte in the C1 range (0x80-0x97,
  common in multibyte text such as Korean) ended the APC string early, and everything after it until the real
  terminator printed as plain text; the native omo surface's own DSP protocol hit this whenever a reply carried
  non-ASCII content. Thanks to @rhdtl78.
