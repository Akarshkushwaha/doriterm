import { field } from "../rpc-lines.ts";

/**
 * What a remote caller did on this machine, as the audit log keeps it (#2509): which kind of call, the first words of
 * its command, and where. Every field is copied in by name, so a field a call carries is never logged unless it is
 * named here; payloads (stdin, file data, edits, sent text), environments and the rest of a command line never are.
 */
export type AuditOp = "exec" | "file-read" | "file-write" | "file-edit" | "spawn" | "input" | "mcp";

export interface AuditCall {
  readonly op: AuditOp;
  /** The first {@link ARGV_HEAD} words of the command, each redacted and cut to {@link MAX_WORD} characters. */
  readonly argv?: readonly string[];
  /** How many words the command had in all. */
  readonly argc?: number;
  /** The command was a shell line (its words are the line split on whitespace). */
  readonly shell?: true;
  readonly path?: string;
  readonly cwd?: string;
  /** The machine the call was passed on to, when it names one. */
  readonly on?: string;
  readonly terminal?: string;
}

export const ARGV_HEAD = 3;
export const MAX_WORD = 80;
export const MAX_PATH = 240;
export const REDACTED = "<redacted>";

/** The hc methods a remote caller runs or touches something with. Reads of state (list, read, status) are not kept. */
const OPS: ReadonlyMap<string, AuditOp> = new Map([
  ["machine.exec", "exec"],
  ["file.read", "file-read"],
  ["file.write", "file-write"],
  ["file.edit", "file-edit"],
  ["terminal.run", "spawn"],
  ["terminal.send", "input"],
  ["terminal.keys", "input"],
  ["terminal.put", "input"],
]);

/** A flag whose next word is its value: a credential (`--token x`, `-H 'Authorization: ...'`, `-u user:pass`). */
const SECRET_FLAG = /^(?:-[pPuH]|--?[\w-]*(?:pass|secret|token|key|auth|credential|cookie|header|bearer)[\w-]*)$/i;
/** A word that is itself a credential's name, so the word after it is the credential (`Bearer x`, `Basic x`). */
const SECRET_SCHEME = /^(?:bearer|basic|token)$/i;
/** A shell value: quoted, or up to the next space or shell sign. */
const VALUE = String.raw`(?:"[^"]*"?|'[^']*'?|[^\s;&|]*)`;
/** `NAME=value` or `--name=value` anywhere in a word: the value goes whatever the name, as any variable may hold a secret. */
const ASSIGNMENT = new RegExp(String.raw`(^|[\s;&|("'])(-{0,2}[A-Za-z_][\w.-]*)=${VALUE}`, "g");
/** A secret-naming flag and its value inside one word (`deploy --token abc`, `curl -u me:pw`). */
const FLAG_VALUE = new RegExp(
  String.raw`(^|\s)(-[pPuH]|--?[\w-]*(?:pass|secret|token|key|auth|credential|cookie)[\w-]*|bearer|basic)\s+${VALUE}`,
  "gi",
);
/** A header naming a credential, and everything after its colon (`Authorization: Bearer x`). */
const HEADER = /\b(authorization|cookie|[\w-]*(?:token|secret|api-?key|password)[\w-]*)\s*:.*/gi;
/** The `user:password@` of a URL. */
const USERINFO = /([A-Za-z][\w+.-]*:\/\/)[^/\s@]+@/g;
/** Token shapes: well-known prefixes, JWTs, and any long run of letters and digits (a key, a hash, base64). */
const TOKEN =
  /(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|sk-|AKIA|eyJ)[\w.-]{8,}|(?=[\w+-]*\d)(?=[\w+-]*[A-Za-z])[\w+-]{32,}={0,2}/g;

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}\u2026`);

/** One word as it is logged: nothing of a secret it may hold, and at most {@link MAX_WORD} characters. */
function redactWord(word: string, afterSecretFlag: boolean): string {
  if (afterSecretFlag) return REDACTED;
  const redacted = word
    .replace(USERINFO, `$1${REDACTED}@`)
    .replace(HEADER, `$1: ${REDACTED}`)
    .replace(ASSIGNMENT, `$1$2=${REDACTED}`)
    .replace(FLAG_VALUE, `$1$2 ${REDACTED}`)
    .replace(TOKEN, REDACTED);
  return cut(redacted, MAX_WORD);
}

/** The first {@link ARGV_HEAD} words of a command, redacted; the words after them are never read. */
export function argvHead(words: readonly unknown[]): readonly string[] {
  const head: string[] = [];
  let secretNext = false;
  for (const word of words.slice(0, ARGV_HEAD)) {
    const text = typeof word === "string" ? word : String(word);
    head.push(redactWord(text, secretNext));
    secretNext = SECRET_FLAG.test(text) || SECRET_SCHEME.test(text);
  }
  return head;
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value !== "" ? cut(value.replace(USERINFO, `$1${REDACTED}@`), max) : undefined;

/** The command of an exec or a run: its argv, or its shell line split on whitespace. */
function command(params: unknown): Pick<AuditCall, "argv" | "argc" | "shell"> {
  const argv = field(params, "argv");
  if (Array.isArray(argv) && argv.length > 0) return { argv: argvHead(argv), argc: argv.length };
  const line = field(params, "line");
  if (typeof line !== "string" || line.trim() === "") return {};
  const words = line.trim().split(/\s+/);
  return { argv: argvHead(words), argc: words.length, shell: true };
}

/** The call one hc request makes, or undefined for a method the audit log does not keep. */
export function auditCallOf(method: unknown, params: unknown): AuditCall | undefined {
  const op = typeof method === "string" ? OPS.get(method) : undefined;
  if (op === undefined) return undefined;
  const where = {
    ...optional("path", text(field(params, "path"), MAX_PATH)),
    ...optional("cwd", text(field(params, "cwd"), MAX_PATH)),
    ...optional("on", text(field(params, "on"), MAX_WORD)),
    ...optional("terminal", text(field(params, "terminal"), MAX_WORD)),
  };
  return op === "exec" || op === "spawn" ? { op, ...command(params), ...where } : { op, ...where };
}

/** An MCP tool call: its arguments are an hc command line (`["exec", "uname -a"]`), kept as its first words. */
export function mcpCallOf(args: readonly string[]): AuditCall {
  return { op: "mcp", argv: argvHead(args), argc: args.length };
}

function optional<K extends string>(key: K, value: string | undefined): { [P in K]?: string } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: string };
}
