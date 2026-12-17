### Workspace

- A terminal that keeps printing now sends far fewer acknowledgments through the relay: automatic acknowledgments wait for 64 KiB of output or one quiet second instead of going out every 100 ms. Output still arrives immediately. (#2398)
