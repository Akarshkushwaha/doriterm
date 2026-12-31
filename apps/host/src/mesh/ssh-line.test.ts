import { expect, test } from "bun:test";
import { ownLineOptions } from "./ssh-line.ts";

const PLAIN = "addressfamily any\ncontrolmaster false\nproxyusefdpass no\nhostname box\n";
for (const [what, more] of [
  ["a jump", "proxyjump a@b"],
  ["a command", "proxycommand nc %h %p"],
  ["one shared connection", "controlmaster auto\ncontrolpath /tmp/x"],
  ["one shared by path alone", "controlpath /tmp/x"],
] as const)
  test(`a person's own ssh configuration names ${what}: it is left alone (#5322)`, () => {
    expect(ownLineOptions(`${PLAIN}${more}\n`, "/bin/host", "linux")).toBeNull();
  });

test("any other goes through the host's own program, whatever its path holds (#5322)", () => {
  expect(ownLineOptions(PLAIN, "/a b/50%'s/host", "linux")).toEqual([
    "-o",
    "ProxyCommand='/a b/50%%'\\''s/host' ssh-line %h %p",
  ]);
  expect(ownLineOptions("controlpath none\nproxyjump none\n", "/host", "linux")).not.toBeNull();
});

test("a system that cannot cut a silent line off keeps ssh as it was (#5322)", () => {
  // Windows has such a setting too; that it cuts a silent line off is not shown yet.
  expect(
    ["win32", "linux", "darwin"].map((each) => ownLineOptions(PLAIN, "/host", each as NodeJS.Platform) === null),
  ).toEqual([true, false, false]);
});
