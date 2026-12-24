import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AddThisComputerView } from "./add-this-computer.tsx";

const shown = (props: Partial<Parameters<typeof AddThisComputerView>[0]>): string =>
  renderToStaticMarkup(<AddThisComputerView step={{ kind: "ready" }} ready onAdd={() => {}} {...props} />);

describe("adding this computer from an app paired with another one (#5262)", () => {
  test("the button waits for the invite it joins with", () => {
    expect(shown({ ready: false })).toContain('disabled=""');
    expect(shown({})).not.toContain('disabled=""');
  });

  test("a refusal keeps the button and says why; a join ends in what happened", () => {
    const refused = shown({ step: { kind: "done", answer: { refused: "failed", reason: "in another mesh" } } });
    expect(refused).toContain("in another mesh");
    expect(refused).toContain("<button");
    expect(shown({ step: { kind: "done", answer: { joined: { meshId: "m1" } } } })).not.toContain("<button");
  });
});
