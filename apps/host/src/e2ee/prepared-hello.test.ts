import type { SecureLink } from "@doriface/crypto";
import { describe, expect, test } from "bun:test";
import type { DataHandler, Link } from "../link.ts";
import type { KillableLink } from "../mesh/hc-machines.ts";
import { comparedHello, PreparedHello } from "./prepared-hello.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HELLO = '{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n';
const lineOf = (generation: number): string =>
  `{"id":0,"jsonrpc":"2.0","result":{"framed":true,"generation":${generation}}}\n`;
const A = lineOf(1);
const B = lineOf(2);

/** The host's own connection to its core. */
function connection() {
  const data = new Set<(bytes: Uint8Array) => void>();
  const closes = new Set<(error: Error | undefined) => void>();
  const link: KillableLink = {
    send: () => undefined,
    onData: (listener) => (data.add(listener), () => data.delete(listener)),
    onClose: (listener) => (closes.add(listener), () => closes.delete(listener)),
    close: () => undefined,
  };
  return {
    link,
    says: (text: string) => data.forEach((listener) => listener(encoder.encode(text))),
    ends: () => closes.forEach((listener) => listener(undefined)),
  };
}

/** A session that has not confirmed its keys: only `send` is ever called on it. */
function session(send: (text: string) => void = () => undefined) {
  const sent: string[] = [];
  const take = (bytes: Uint8Array): void => {
    send(decoder.decode(bytes));
    sent.push(decoder.decode(bytes));
  };
  return { link: { send: take } as unknown as SecureLink, sent };
}

function answered(prepared: PreparedHello): readonly string[] {
  const { link, sent } = session();
  prepared.answer(link);
  return sent;
}

describe("the host's own answer to a client's hello (#1271)", () => {
  test("is the first line of its connection to the core, whole, and nothing behind it", () => {
    const prepared = new PreparedHello();
    const core = connection();
    prepared.watch(core.link);
    core.says(A.slice(0, 20));
    expect(answered(prepared)).toEqual([]);
    core.says(`${A.slice(20)}frames\nmore`);
    core.says("and more\n");
    expect(answered(prepared)).toEqual([A]);
  });

  test("ends with that connection, and the next one brings the next core's", () => {
    const prepared = new PreparedHello();
    const [old, next] = [connection(), connection()];
    prepared.watch(old.link);
    old.says(A);
    old.ends();
    expect(answered(prepared)).toEqual([]);
    prepared.watch(next.link);
    next.says(B);
    expect(answered(prepared)).toEqual([B]);
  });

  test("is not taken away by the end of an older connection that is noticed late", () => {
    const prepared = new PreparedHello();
    const [old, next] = [connection(), connection()];
    prepared.watch(old.link);
    old.says(A);
    prepared.watch(next.link);
    next.says(B);
    old.ends();
    expect(answered(prepared)).toEqual([B]);
  });

  for (const line of ['{"id":0,"jsonrpc":"2.0","error":{"code":-32000,"message":"no"}}\n', "not JSON\n", "null\n"])
    test(`a refusal or something else is no answer: ${line.trim()}`, () => {
      const prepared = new PreparedHello();
      const core = connection();
      prepared.watch(core.link);
      core.says(line);
      expect(answered(prepared)).toEqual([]);
    });

  test("one that was wrong goes to nobody any more; a newer one stays", () => {
    const prepared = new PreparedHello();
    const [old, next] = [connection(), connection()];
    prepared.watch(old.link);
    old.says(A);
    const first = session();
    prepared.answer(first.link);
    const sent = prepared.taken(first.link);
    expect(decoder.decode(sent)).toBe(A);
    expect(prepared.taken(first.link)).toBeUndefined();
    if (sent !== undefined) prepared.wrong(sent);
    expect(answered(prepared)).toEqual([]);
    prepared.watch(next.link);
    next.says(B);
    if (sent !== undefined) prepared.wrong(sent);
    expect(answered(prepared)).toEqual([B]);
  });

  test("a session that is gone is not taken for answered", () => {
    const prepared = new PreparedHello();
    const core = connection();
    prepared.watch(core.link);
    core.says(A);
    const gone = session(() => {
      throw new Error("closed");
    });
    prepared.answer(gone.link);
    expect(prepared.taken(gone.link)).toBeUndefined();
  });
});

/** An admitted client that was sent `A`, with the core behind it. */
function admitted() {
  const client: string[] = [];
  const core: string[] = [];
  const closes: (() => void)[] = [];
  let fromClient: DataHandler | undefined;
  let stale = 0;
  const link: Link = {
    send: async (bytes) => void client.push(decoder.decode(bytes)),
    onData: (handler) => (fromClient = handler),
    onClose: (handler) => void closes.push(handler),
    close: () => undefined,
  };
  const compared = comparedHello(link, encoder.encode(A), () => (stale += 1));
  compared.onData(async (bytes) => void core.push(decoder.decode(bytes)));
  return {
    client,
    core,
    stale: () => stale,
    clientSends: (text: string) => Promise.resolve(fromClient?.(encoder.encode(text))),
    coreSends: (text: string) => compared.send(encoder.encode(text)),
    ends: () => closes.forEach((close) => close()),
  };
}

describe("the comparison with the session's own answer (#1271)", () => {
  test("what the client sent behind its hello waits for it, in one piece with the hello or later", async () => {
    const it = admitted();
    void it.clientSends(`${HELLO}call-1`);
    const second = it.clientSends("call-2");
    await Bun.sleep(0);
    expect(it.core).toEqual([HELLO]);
    await it.coreSends(A.slice(0, 9));
    expect(it.core).toEqual([HELLO]);
    await it.coreSends(`${A.slice(9)}frame`);
    await second;
    expect(it.core.toSorted()).toEqual(["call-1", "call-2", HELLO].toSorted());
    expect(it.client).toEqual(["frame"]);
    await it.coreSends("next");
    expect([it.client, it.stale()]).toEqual([["frame", "next"], 0]);
  });

  test("another answer ends the session, and the core never gets what was behind the hello", async () => {
    const it = admitted();
    await it.clientSends(HELLO);
    const call = it.clientSends("call");
    await it.coreSends(`${B}frame`);
    await call;
    await it.clientSends("more");
    await it.coreSends("frame");
    expect([it.core, it.client, it.stale()]).toEqual([[HELLO], [], 1]);
  });

  test("a client that goes before the core has answered leaves nothing for the core", async () => {
    const it = admitted();
    await it.clientSends(HELLO);
    const call = it.clientSends("call");
    it.ends();
    await call;
    await it.coreSends(A);
    expect([it.core, it.client, it.stale()]).toEqual([[HELLO], [], 0]);
  });
});
