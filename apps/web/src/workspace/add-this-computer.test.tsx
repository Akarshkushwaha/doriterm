import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { inMeshAlready } from "../../../host/src/mesh/join-dial.ts";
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

// The refusal the host really writes for a join into a mesh it is in, with the leave command it sends beside it.
function hostRefusal(others = false): { readonly message: string; readonly leave: string } {
  const member = side("member");
  member.mesh.found(member.m.identity, ownOf(member));
  if (others) admitMembers(member, ["other"]);
  return inMeshAlready("m1", member.mesh.authorizeIndex(), member.dir);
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

  test("a multi-line error with a colon and no leave shows no copy button", () => {
    const html = shown({
      step: { kind: "done", answer: { refused: "failed", reason: "hc could not start: exit code 1\n<stderr>" } },
    });
    expect(html).toMatch(/hc could not start: exit code 1<br\s*\/?>&lt;stderr&gt;/);
    expect(html).not.toContain("data-copy-state");
    expect(html).not.toContain("<code");
    expect(html).not.toContain("Copy the command");
  });

  test("a real refusal from the host with its leave command shows the command on its own line", () => {
    const { message, leave } = hostRefusal();
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: message, leave } } });
    expect(html).toContain("data-copy-state");
    expect(textOf(html)).toContain(leave);
    const prose = html.indexOf("then join again:");
    const code = html.indexOf("<code");
    const rest = html.indexOf("Phones and browsers of its own mesh");
    expect(prose).toBeGreaterThan(-1);
    expect(code).toBeGreaterThan(prose);
    expect(rest).toBeGreaterThan(code);
  });

  test("a real refusal whose text lacks the command shows the text whole, then the host's leave command", () => {
    const { message, leave } = hostRefusal(true);
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: message, leave } } });
    expect(html).toContain(message);
    const prose = html.indexOf("this host is in mesh m1 already");
    const code = html.indexOf("<code");
    expect(prose).toBeGreaterThan(-1);
    expect(code).toBeGreaterThan(prose);
    expect(textOf(html)).toContain(leave);
    expect(html).toContain("data-copy-state");
  });

  test("an older host's refusal text without leave is shown whole, its line breaks kept and no copy button", () => {
    const { message } = hostRefusal();
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: message } } });
    const [first, second] = message.split("\n");
    expect(textOf(html)).toContain(first ?? "");
    expect(textOf(html)).toContain(second ?? "");
    const prose = html.indexOf("then join again:");
    const lineBreak = html.indexOf("<br");
    const rest = html.indexOf("Phones and browsers");
    expect(prose).toBeGreaterThan(-1);
    expect(lineBreak).toBeGreaterThan(prose);
    expect(rest).toBeGreaterThan(lineBreak);
    expect(html).not.toContain("data-copy-state");
    expect(html).not.toContain("<code");
    expect(html).not.toContain("Copy the command");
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
