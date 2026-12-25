import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { inMeshAlready, meshLeaveCommand } from "../../../host/src/mesh/join-dial.ts";
import { admitMembers, ownOf, removeSides, side } from "../../../host/src/testing/join-harness.ts";
import { AddThisComputerView } from "./add-this-computer.tsx";

const shown = (props: Partial<Parameters<typeof AddThisComputerView>[0]>): string =>
  renderToStaticMarkup(<AddThisComputerView step={{ kind: "ready" }} ready onAdd={() => {}} {...props} />);

afterEach(removeSides);

const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, "")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/** The refusal the host really writes for a join into a mesh it is in (#5263), from the host's own wording. */
function refusal(others = false): { readonly text: string; readonly command: string } {
  const member = side("member");
  member.mesh.found(member.m.identity, ownOf(member));
  if (others) admitMembers(member, ["other"]);
  return { text: inMeshAlready("m1", member.mesh.authorizeIndex(), member.dir), command: meshLeaveCommand(member.dir) };
}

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

  test("a refused join shows the host's leave command on its own line, with its copy button", () => {
    const { text, command } = refusal();
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: text } } });
    expect(html).toContain("data-copy-state");
    expect(textOf(html)).toContain(command);
    const prose = html.indexOf("then join again:");
    const code = html.indexOf("<code");
    const rest = html.indexOf("Phones and browsers of its own mesh");
    expect(prose).toBeGreaterThan(-1);
    expect(code).toBeGreaterThan(prose);
    expect(rest).toBeGreaterThan(code);
  });

  test("a refusal without that line structure is shown whole, its line breaks kept", () => {
    const { text } = refusal(true);
    const plain = shown({ step: { kind: "done", answer: { refused: "failed", reason: text } } });
    expect(textOf(plain)).toContain(text);
    expect(plain).not.toContain("<code");
    const lines = shown({ step: { kind: "done", answer: { refused: "failed", reason: "first line\nsecond line" } } });
    expect(lines).toMatch(/first line<br\s*\/?>second line/);
    expect(lines).not.toContain("<code");
  });

  test("an already-member answer says nothing changed and shows the leave command the host sent", () => {
    const html = shown({
      step: {
        kind: "done",
        answer: { joined: { meshId: "m1" }, already: true, leave: "doriface-host mesh leave --state-dir '/x'" },
      },
    });
    expect(html).toContain("This computer is in this mesh already; nothing changed.");
    expect(html).toContain("If it was disconnected from the mesh, leave it here first, then add it again.");
    expect(html).not.toContain("This computer was added");
    expect(textOf(html)).toContain("doriface-host mesh leave --state-dir '/x'");
    expect(html).toContain("data-copy-state");
  });

  test("an older host's already answer has no command to show", () => {
    const html = shown({ step: { kind: "done", answer: { joined: { meshId: "m1" }, already: true } } });
    expect(html).toContain("This computer is in this mesh already; nothing changed.");
    expect(html).not.toContain("This computer was added");
    expect(html).not.toContain("<code");
  });

  test("a gesture refusal names the button this card really has", () => {
    const html = shown({ step: { kind: "done", answer: { refused: "gesture" } } });
    expect(html).toContain("Click Add this computer again.");
    expect(html).not.toContain("Click Join this computer again.");
  });
});
