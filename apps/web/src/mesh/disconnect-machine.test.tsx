import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { revokeAnswerOf } from "../desktop/mesh-revoke.ts";
import { RefusedNotice } from "./disconnect-machine.tsx";

const shown = (answer: unknown, through = "laptop"): string => {
  const refusal = revokeAnswerOf(answer);
  if (!("refused" in refusal)) throw new Error("not a refusal");
  return renderToStaticMarkup(<RefusedNotice name="qa-box" through={through} refusal={refusal} />);
};

describe("a refused Disconnect (#5259)", () => {
  test("a computer outside the mesh is sent to the machine this app is connected to", () => {
    expect(shown({ refused: "not-member" })).toContain("in Doriterm on laptop.");
    // The machine leaving is no place to go, whichever one the app is connected through.
    expect(shown({ refused: "not-member" }, "qa-box")).not.toContain("on qa-box");
  });

  test("a host's start-up text is behind Details, never in the open", () => {
    const html = shown({
      refused: "failed",
      reason: "This computer's host did not start.",
      details: "startup-error {}",
    });
    expect(html.indexOf("startup-error")).toBeGreaterThan(html.indexOf("<details"));
    expect(html).not.toContain("in Doriterm on");
  });
});
