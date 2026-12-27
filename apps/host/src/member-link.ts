import { encodeFrame, FrameKind, HEADER_BYTES, type HcMethod, RPC_CHANNEL } from "@doriface/protocol";
import { basename } from "node:path";
import { FrameCutter } from "./late-input/frame-cutter.ts";
import type { DataHandler, Link } from "./link.ts";
import { FILE_SCRIPTS } from "./mcp/file-tools.ts";
import { isWithin, leadsTo, type Place } from "./mcp/private-paths.ts";
import { PERSON_ONLY } from "./person-only.ts";
import { field, isFramedHello, isFramedReply, joined, type Mode, type Rpc, rpcOf, scanLines } from "./rpc-lines.ts";

/** What this host keeps to itself: its own active state folder first, then its core's. */
export interface OwnState {
  readonly dirs: readonly string[];
  readonly place: Place;
}

/** What a line from another machine is held to. */
export interface MemberRules {
  /** What this host keeps to itself; without it (another machine's core) nothing is. */
  readonly own?: OwnState | undefined;
  /** Whether what stands in a terminal of this core is for a person to answer; one that cannot be looked at throws. */
  readonly asksPerson: (terminal: string) => Promise<boolean>;
}

/** Each of the core's calls, with whether it types into a terminal that is there: a new one does not compile unjudged. */
const TYPES: Readonly<Record<HcMethod, boolean>> = {
  hello: false,
  "server.status": false,
  "server.stop": false,
  "server.restart": false,
  "terminal.run": false,
  "templates.list": false,
  "terminal.list": false,
  "terminal.get": false,
  "terminal.kill": false,
  "terminal.rm": false,
  "terminal.keep": false,
  "terminal.label": false,
  "terminal.read": false,
  // The person's own keyboard: what is typed into an open terminal is not a call.
  "terminal.attach": false,
  "terminal.send": true,
  "terminal.wait": false,
  "terminal.keys": true,
  // The program's stop key, no other.
  "terminal.interrupt": false,
  "terminal.put": false,
  "machine.exec": false,
  "file.read": false,
  "file.write": false,
  "file.edit": false,
  "doc.get": false,
  "doc.set": false,
  "events.subscribe": false,
  "machine.add": false,
  "machine.list": false,
  "machine.connect": false,
  "machine.rename": false,
  "machine.rm": false,
  "rpc.discover": false,
};

/**
 * The terminal a call would type into: a core newer than this host may have a call it does not know, which counts as
 * typing when it names a terminal. A core refuses a call whose `terminal` is no text, so such a one passes.
 */
export function typedBy({ method, params }: Rpc): string | undefined {
  const terminal = field(params, "terminal");
  const known = typeof method === "string" && Object.hasOwn(TYPES, method) ? TYPES[method as HcMethod] : undefined;
  return typeof terminal === "string" && (known ?? method !== undefined) ? terminal : undefined;
}

/** A terminal started here under a parent the call names starts with no notes into it; one that names none keeps its own. */
export function withoutNotes(call: Rpc): Rpc | undefined {
  const { method, params } = call;
  if (method !== "terminal.run" || typeof field(params, "parent") !== "string") return undefined;
  return { ...call, params: { ...Object(params), no_notify: true } };
}

const FILE_CALLS: ReadonlySet<unknown> = new Set(["file.read", "file.write", "file.edit"]);
const EMPTY = new Uint8Array(0);
const encoder = new TextEncoder();
const PRIVATE = { code: -32000, message: "that path is the host's private state", data: { kind: "refused" } };
const FOR_A_PERSON = { code: -32000, message: PERSON_ONLY.message, data: { kind: PERSON_ONLY.kind } };

const frame = (value: object): Uint8Array =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, encoder.encode(JSON.stringify(value)));

/** The words of a file tool's script call (`sh -c <script> sh <path> ...`), or undefined for any other command. */
function scriptWords(argv: unknown): readonly string[] | undefined {
  if (!Array.isArray(argv) || !argv.every((word) => typeof word === "string")) return undefined;
  const [shell, flag, script = "", name] = argv;
  return shell === "sh" && flag === "-c" && name === "sh" && FILE_SCRIPTS.has(script) ? argv : undefined;
}

/**
 * What becomes of a call another machine makes here: `refused` for a file command whose path is in this host's own state,
 * by its real path; the call to pass on in its place, for a search that starts above it; undefined to pass it as it came.
 * A call that names a machine is judged as well: a core answers one that names itself.
 */
export function judgeCall(call: Rpc, { dirs, place }: OwnState): "refused" | Rpc | undefined {
  const { method, params } = call;
  const words = method === "machine.exec" ? scriptWords(field(params, "argv")) : undefined;
  const path = words === undefined ? (FILE_CALLS.has(method) ? field(params, "path") : undefined) : words[4];
  if (typeof path !== "string") return undefined;
  const cwd = field(params, "cwd");
  const at = { ...place, cwd: typeof cwd === "string" ? cwd : place.home };
  if (isWithin(path, dirs, at)) return "refused";
  if (words === undefined || words[2] !== FILE_SCRIPTS.grep) return undefined;
  const from = leadsTo(path, at);
  const below = dirs.filter((dir) => from === undefined || isWithin(dir, [from], at)).map((dir) => basename(dir));
  const [first] = below;
  if (first === undefined) return undefined;
  // The two names a search leaves out are for this machine's folders, which the caller cannot know.
  const argv = [...words.slice(0, 7), first, below[1] ?? first];
  return { ...call, params: { ...Object(params), argv } };
}

/**
 * Wraps another machine's link to a core: a file command for this host's own state, and keys or text for a terminal that
 * waits for a person, are answered here, and the core never sees them. A person's app
 * types into the terminal it has open instead. Everything else passes as it came, in the order it came.
 */
export function memberLink(core: Link, { own, asksPerson }: MemberRules, log: (line: string) => void): Link {
  let up: Mode = "lines";
  let down: Mode = "lines";
  let upLines: Uint8Array = EMPTY;
  let downLines: Uint8Array = EMPTY;
  let deliver: DataHandler | undefined;
  const answers: Uint8Array[] = [];
  /** The frames that would type, each held until its terminal was looked at. */
  const looks = new Map<Uint8Array, { readonly id: unknown; readonly terminal: string }>();
  /** Settles once all given to `send` so far went out: what follows a held call never overtakes it. */
  let behind: Promise<void> | undefined;
  /** Passes one part on, unless it would type into what waits for a person. */
  const passOn = async (part: Uint8Array): Promise<void> => {
    const look = looks.get(part);
    looks.delete(part);
    if (look !== undefined) {
      const refused = await asksPerson(look.terminal).catch((error: unknown) => {
        log(`could not look at ${look.terminal} for a call from another machine: ${String(error)}`);
        return true;
      });
      if (refused) {
        log(`refused keys from another machine: ${look.terminal} waits for a person`);
        answers.push(frame({ jsonrpc: "2.0", id: look.id, error: FOR_A_PERSON }));
        return speak();
      }
    }
    await core.send(part);
  };
  const toCore = new FrameCutter(
    ({ channel, kind }) => (channel === RPC_CHANNEL && kind === FrameKind.Data ? "whole" : "pass"),
    (_, bytes) => {
      const call = rpcOf(bytes.subarray(HEADER_BYTES));
      const judged = call === undefined || own === undefined ? undefined : judgeCall(call, own);
      const terminal = call === undefined ? undefined : typedBy(call);
      if (terminal !== undefined) looks.set(bytes, { id: call?.id ?? null, terminal });
      const quiet = call === undefined ? undefined : withoutNotes(call);
      if (quiet !== undefined) return frame(quiet);
      if (judged === undefined) return bytes;
      if (judged !== "refused") return frame(judged);
      log("refused a file command from another machine: the path is in this host's state");
      answers.push(frame({ jsonrpc: "2.0", id: call?.id ?? null, error: PRIVATE }));
      return EMPTY;
    },
  );
  const fromCore = new FrameCutter(
    () => "pass",
    (_, bytes) => bytes,
    () => answers.splice(0),
  );
  /** Gives the answers out between two frames of the core; else they go before its next one. */
  const speak = (): void => {
    if (down === "frames" && fromCore.betweenFrames) for (const bytes of answers.splice(0)) void deliver?.(bytes);
  };

  const received = (bytes: Uint8Array): Uint8Array => {
    if (down === "off") return bytes;
    if (down === "frames") return fromCore.push(bytes).reduce(joined, EMPTY);
    const before = downLines.byteLength;
    const scan = scanLines(joined(downLines, bytes), isFramedReply);
    down = scan.mode;
    downLines = scan.rest;
    if (scan.framedAt === undefined) return bytes;
    const plain = scan.framedAt - before;
    return fromCore.push(bytes.subarray(plain)).reduce(joined, bytes.subarray(0, plain));
  };

  return {
    onClose: (handler) => core.onClose(handler),
    close: () => core.close(),
    async send(bytes) {
      let parts: readonly Uint8Array[] = [bytes];
      if (up === "frames") parts = toCore.push(bytes);
      else if (up === "lines") {
        const before = upLines.byteLength;
        const lines = joined(upLines, bytes);
        const scan = scanLines(lines, isFramedHello);
        up = scan.mode;
        upLines = scan.rest;
        const end = scan.framedAt ?? lines.lastIndexOf(LF) + 1;
        // A core asks for frames before it makes a call: a file command on a plain line is no core's.
        const isJudged = (call: Rpc): boolean =>
          typedBy(call) !== undefined || (own !== undefined && judgeCall(call, own) !== undefined);
        if (plainCalls(lines.subarray(0, end)).some(isJudged)) return core.close();
        if (scan.framedAt !== undefined)
          parts = [bytes.subarray(0, end - before), ...toCore.push(bytes.subarray(end - before))];
      }
      if (behind === undefined && looks.size === 0) {
        await Promise.all(parts.map((part) => core.send(part)));
        return speak();
      }
      const held = parts.map((part) => (looks.has(part) ? part : part.slice()));
      const before = behind;
      const step = (async () => {
        await before;
        // oxlint-disable-next-line no-await-in-loop -- each part goes out after the one before it
        for (const part of held) await passOn(part);
        speak();
      })();
      const settled = step.catch(() => undefined);
      behind = settled;
      await step.finally(() => {
        if (behind === settled) behind = undefined;
      });
    },
    onData(handler) {
      deliver = handler;
      core.onData((bytes) => {
        const out = received(bytes);
        const taken = out.byteLength === 0 ? undefined : handler(out);
        speak();
        return taken;
      });
    },
  };
}

const LF = 0x0a;

/** The calls on whole plain lines. */
const plainCalls = (bytes: Uint8Array): readonly Rpc[] =>
  new TextDecoder()
    .decode(bytes)
    .split("\n")
    .flatMap((line) => rpcOf(encoder.encode(line)) ?? []);
