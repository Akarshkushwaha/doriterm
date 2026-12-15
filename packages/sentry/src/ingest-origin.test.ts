import { expect, test } from "bun:test";
import { ingestOrigin } from "./ingest-origin.ts";

test("a DSN's reports go to its own ingest origin", () => {
  expect(ingestOrigin("https://k@o1.ingest.us.sentry.io/4")).toBe("https://o1.ingest.us.sentry.io");
  expect(ingestOrigin("https://k@o2.ingest.de.sentry.io/7")).toBe("https://o2.ingest.de.sentry.io");
  expect(ingestOrigin("https://k@sentry.example.com:9000/1")).toBe("https://sentry.example.com:9000");
});

test("anything but an https DSN names no origin", () => {
  for (const dsn of ["http://k@o1.ingest.us.sentry.io/4", "garbage", ""]) expect(() => ingestOrigin(dsn)).toThrow();
});
