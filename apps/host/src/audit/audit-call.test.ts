import { describe, expect, test } from "bun:test";
import { ARGV_HEAD, argvHead, auditCallOf, MAX_WORD, mcpCallOf, REDACTED } from "./audit-call.ts";

const SECRET = "s3cr3t-Canary-Value";
const LONG_KEY = "AbCdEf0123456789AbCdEf0123456789xyz";

describe("argvHead keeps the first words of a command and nothing of a secret in them", () => {
  const cases: readonly (readonly [string, readonly string[], readonly string[]])[] = [
    ["a NAME=value assignment", ["env", `API_TOKEN=${SECRET}`, "deploy"], ["env", `API_TOKEN=${REDACTED}`, "deploy"]],
    ["a --flag=value", ["deploy", `--password=${SECRET}`], ["deploy", `--password=${REDACTED}`]],
    ["the word after a secret flag", ["deploy", "--token", SECRET], ["deploy", "--token", REDACTED]],
    ["curl's -u and -H values", ["curl", "-u", `me:${SECRET}`], ["curl", "-u", REDACTED]],
    ["a bearer scheme's credential", ["Bearer", SECRET], ["Bearer", REDACTED]],
    [
      "a URL's user and password",
      ["git", "clone", `https://me:${SECRET}@example.invalid/r.git`],
      ["git", "clone", `https://${REDACTED}@example.invalid/r.git`],
    ],
    ["a long key-shaped token", ["login", LONG_KEY], ["login", REDACTED]],
    ["a well-known token prefix", ["gh", `ghp_${SECRET}`], ["gh", REDACTED]],
    [
      "a whole shell line in one word",
      ["exec", `deploy --token ${SECRET} && TOKEN=${SECRET} run`],
      ["exec", `deploy --token ${REDACTED} && TOKEN=${REDACTED} run`],
    ],
    ["a quoted assignment", ["sh", `-c`, `X="${SECRET} more" go`], ["sh", "-c", `X=${REDACTED} go`]],
    [
      "a credential header",
      ["curl", "-sS", `Authorization: Bearer ${SECRET}`],
      ["curl", "-sS", `Authorization: ${REDACTED}`],
    ],
  ];
  for (const [name, argv, head] of cases) {
    test(name, () => {
      expect(argvHead(argv)).toEqual(head);
      expect(JSON.stringify(argvHead(argv))).not.toContain(SECRET);
    });
  }

  test("words past the head are never read, and each kept word is cut", () => {
    const head = argvHead(["a".repeat(500), "b", "c", SECRET]);
    expect(head).toHaveLength(ARGV_HEAD);
    expect(head[0]).toHaveLength(MAX_WORD);
    expect(JSON.stringify(head)).not.toContain(SECRET);
  });
});

describe("auditCallOf copies only named fields", () => {
  test("an exec keeps its argv head, argc and cwd; env and input never", () => {
    const call = auditCallOf("machine.exec", {
      argv: ["ls", "-la", "/srv", SECRET],
      cwd: "/srv",
      env: { K: SECRET },
      input: SECRET,
    });
    expect(call).toEqual({ op: "exec", argv: ["ls", "-la", "/srv"], argc: 4, cwd: "/srv" });
  });

  test("a shell line is split into words and marked", () => {
    expect(auditCallOf("terminal.run", { line: `PASS=${SECRET} make  build`, on: "studio" })).toEqual({
      op: "spawn",
      argv: [`PASS=${REDACTED}`, "make", "build"],
      argc: 3,
      shell: true,
      on: "studio",
    });
  });

  test("file and input calls keep where, never what", () => {
    expect(auditCallOf("file.write", { path: "/tmp/a", data: SECRET })).toEqual({ op: "file-write", path: "/tmp/a" });
    expect(auditCallOf("terminal.put", { terminal: "t1", data: SECRET, name: "x" })).toEqual({
      op: "input",
      terminal: "t1",
    });
  });

  test("a method the log does not keep is not a call", () => {
    expect(auditCallOf("terminal.list", {})).toBeUndefined();
    expect(auditCallOf(42, {})).toBeUndefined();
  });

  test("an MCP call keeps its first words", () => {
    expect(mcpCallOf(["exec", `curl -H 'Authorization: Bearer ${SECRET}'`])).toEqual({
      op: "mcp",
      argv: ["exec", `curl -H ${REDACTED}`],
      argc: 2,
    });
  });
});
