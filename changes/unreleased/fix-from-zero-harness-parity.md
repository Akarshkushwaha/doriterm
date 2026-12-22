### Terminal

- The terminal cell width probe now snaps sub-layout-unit (`2^-16 px`) rounding noise to the 1/64 px layout grid before storing `--term-cell-width`, keeping DOM preedit overlays aligned with the native WebGL atlas cell width.

### CI

- `From zero` and `CI` now share the same core-bounded Playwright worker budget (`e2eWorkers`), `From zero` shards its clean-room contributor Web e2e suite across four parallel runners, and `direct-path.test.ts` decouples its direct-routing check from the 300 ms wall clock.
