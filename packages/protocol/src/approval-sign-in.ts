import { lastIndex, ruleAt, type ScreenPrompt } from "./approval-rows.ts";

/** Codex heads each page of its sign-in with this, and nothing else. */
const CODEX = /^ {2}Welcome to Codex, OpenAI's/;
/** Codex's input line, once it is signed in. */
const CODEX_INPUT = /^›(?: |$)/;
/** Claude Code's sign-in is a dialog of this title under a rule. */
const CLAUDE_TITLE = /^ {2}Login$/;
/** What a page of it asks for: a screen too small for the title shows this alone, its input on the same line or below. */
const CLAUDE_ASKS =
  /^ {0,2}(?:Select login method:|How do you want to sign in\?|Paste code here if prompted|Do you want to use this API key\?)(?:$| *>)/;

/** Whether Claude Code or Codex shows a page of its sign-in: a choice of the way in, a link, or a place for a code or key. */
function signInShown(screen: string): boolean {
  const lines = screen.split("\n").map((line) => line.trimEnd());
  const codex = lines.findLastIndex((line) => CODEX.test(line));
  if (codex !== -1 && !lines.slice(codex).some((line) => CODEX_INPUT.test(line))) return true;
  return lines.some(
    (line, at) => (CLAUDE_TITLE.test(line) && ruleAt(lines[at - 1] ?? "", 0, "▔")) || CLAUDE_ASKS.test(line),
  );
}

const SECRET = String.raw`(?:password|passphrase|passcode|PIN|(?:API|access|auth|authentication) (?:key|token)|(?:login|one-time|verification) code)`;
/** The last line of a program that takes a secret: `[sudo] password for someone:`, `? Paste your authentication token:`. */
const SECRET_ENTRY = new RegExp(String.raw`\b${SECRET}\b[^?]*:\s*[*•]*$`, "i");
const ACCOUNT = /\b(?:which|what|select|choose|pick|switch|use)\b.{0,60}\b(?:account|organi[sz]ation)s?\b/i;
const LIST_CURSOR = /^\s*[❯›>]\s/;

/** Whether the program asks for a secret on the last line, or for an account from a list that ends the screen. */
function entryShown(lines: readonly string[]): boolean {
  const end = lastIndex(lines, (line) => line !== "");
  if (SECRET_ENTRY.test(lines[end] ?? "")) return true;
  const list = lines.slice(lastIndex(lines, (line) => line === "", end) + 1, end + 1);
  const asked = list.findIndex((line) => ACCOUNT.test(line));
  return asked !== -1 && list.slice(asked + 1).some((line) => LIST_CURSOR.test(line));
}

/**
 * Whether what stands on the screen is never an agent's to answer, in any terminal: a sign-in, a password or another
 * secret, or the choice of an account.
 */
export const personOnlyShown = (screen: string): boolean =>
  signInShown(screen) || entryShown(screen.split("\n").map((line) => line.trimEnd()));

const PERSONS_WORDS = [
  ACCOUNT,
  /^(?:log|sign) ?in\b|\b(?:want|like|need) to (?:log|sign) ?in\b/i,
  new RegExp(String.raw`\b(?:enter|paste|type|provide|share|give|use)\b.{0,40}\b${SECRET}\b`, "i"),
  /\b(?:buy|purchase|pay|subscribe)\b.{0,60}(?:[$€£₩]|\b(?:plan|credits?|subscription|licen[cs]e|seats?|now)\b)/i,
  /\bupgrade\b.{0,40}(?:[$€£₩]|\b(?:plan|subscription|tier|Pro|Max|Plus)\b)/i,
  /\b(?:confirm|complete|make|add)\b.{0,20}\b(?:purchase|payment|checkout)\b/i,
  /[$€£₩]\s?\d[\d,.]*\s*(?:\/|per|a)\s*(?:mo|month|year|yr|seat|user)\b/i,
];

/**
 * Whether a prompt an agent drew asks for one of these, or to buy something. Its question and its rows say so; the
 * command, file or plan it is about may hold any words.
 */
export const personOnlyPrompt = ({ question, options }: Pick<ScreenPrompt, "question" | "options">): boolean =>
  [question, ...options.flatMap(({ label, detail }) => [label, detail ?? ""])].some((text) =>
    PERSONS_WORDS.some((words) => words.test(text)),
  );
