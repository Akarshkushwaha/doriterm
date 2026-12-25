import { afterEach, describe, expect, test } from "bun:test";
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { inMeshAlready } from "../../../host/src/mesh/join-dial.ts";
import { admitMembers, ownOf, removeSides, side } from "../../../host/src/testing/join-harness.ts";
import { joinShown } from "../workspace/join-command.ts";
import type { PairingOffer } from "./fragment.ts";
import { JoinThisComputer, JoinThisComputerView, type JoinPhase } from "./join-this-computer.tsx";

const OFFER: PairingOffer = {
  hostId: "hostid",
  noiseStaticPub: new Uint8Array(32).fill(1),
  signPub: new Uint8Array(32).fill(2),
  secret: { mode: "link", linkSecret: new Uint8Array(32).fill(7) },
  relayUrl: "wss://relay.invalid",
  fingerprint: "ABCD EF01",
  target: "mesh",
};

const render = (offer: PairingOffer): string => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <JoinThisComputer offer={offer} join={async () => ({ joined: { meshId: "m" } })} />
    </RouterContextProvider>,
  );
};

const view = (phase: JoinPhase): string =>
  renderToStaticMarkup(<JoinThisComputerView offer={OFFER} phase={phase} onJoin={() => {}} />);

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

describe("Join this computer (#3416)", () => {
  test("names the inviting host and its key before the person joins", () => {
    const html = render(OFFER);
    expect(html).toContain("Add this computer to the mesh");
    expect(html).toContain("hostid");
    expect(html).toContain("ABCD EF01");
    expect(html).toContain("Join this computer");
  });

  test("a typed code carries no link secret, so it offers no machine join", () => {
    expect(render({ ...OFFER, secret: { mode: "code", code: "ABCDEFGH" } })).toBe("");
  });

  test("the screen says the join installs herdr-core when it is missing", () => {
    expect(view({ step: "ready" })).toContain(
      "Doriterm adds it beside your other machines, and installs herdr-core, which runs your terminals, if it is missing.",
    );
  });

  test("a multi-line error with a colon and no leave shows no copy button", () => {
    const html = view({
      step: "done",
      answer: { refused: "failed", reason: "hc could not start: exit code 1\n<stderr>" },
    });
    expect(html).toMatch(/hc could not start: exit code 1<br\s*\/?>&lt;stderr&gt;/);
    expect(html).not.toContain("data-copy-state");
    expect(html).not.toContain("<code");
    expect(html).not.toContain("Copy the command");
  });

  test("a real refusal from the host with its leave command shows the command on its own line", () => {
    const { message, leave } = hostRefusal();
    const html = view({ step: "done", answer: { refused: "failed", reason: message, leave } });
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
    const html = view({ step: "done", answer: { refused: "failed", reason: message, leave } });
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
    const html = view({ step: "done", answer: { refused: "failed", reason: message } });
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
    const html = view({
      step: "done",
      answer: { joined: { meshId: "m1" }, already: true, leave: "doriface-host mesh leave --state-dir '/x'" },
    });
    expect(html).toContain("This computer is in this mesh already; nothing changed.");
    expect(html).toContain("If it was disconnected from the mesh, leave it here first, then add it again.");
    expect(html).not.toContain("This computer joined the mesh");
    expect(textOf(html)).toContain("doriface-host mesh leave --state-dir '/x'");
    expect(html).toContain("data-copy-state");
  });

  test("an older host's already answer has no command to show", () => {
    const html = view({ step: "done", answer: { joined: { meshId: "m1" }, already: true } });
    expect(html).toContain("This computer is in this mesh already; nothing changed.");
    expect(html).not.toContain("This computer joined the mesh");
    expect(html).not.toContain("<code");
  });

  test("a gesture refusal names the button this screen really has", () => {
    const html = view({ step: "done", answer: { refused: "gesture" } });
    expect(html).toContain("Click Join this computer again.");
  });
});

describe("the Computer tab's system choice", () => {
  const offer = {
    command: "curl -fsSL https://get.doriterm.com | DORIFACE_JOIN='l' sh",
    link: "doriface://pair#l&m=1",
  };

  test("macOS or Linux is handed the install line", () => {
    expect(joinShown("unix", offer)).toMatchObject({ label: "Join command", text: offer.command });
  });

  test("Windows is handed the invite its Doriterm app opens, never the sh line", () => {
    const shown = joinShown("windows", offer);
    expect(shown).toMatchObject({ label: "Join invite", text: offer.link });
    expect(shown.where).toContain("Join this computer");
  });
});
