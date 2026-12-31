import { existsSync } from "node:fs";
import { connect } from "node:net";
import { INPUT_LATE_MS } from "@doriface/protocol";

/** The host's own command that ssh reaches a machine through (its ProxyCommand). */
export const SSH_LINE = "ssh-line";
/** Names a file that the host writes once the machine's core has answered: a login may take longer than input may. */
export const LINE_UP_VAR = "DORIFACE_LINE_UP";
/** What is heard this soon after a write can have been on its way before it, and says nothing of it. */
const CROSSED_MS = 1_000;

/**
 * Tells when a line has left something written on it without a sign for {@link INPUT_LATE_MS} (#5322). ssh asks the other
 * side every few seconds, so a line that works is never that quiet.
 */
export class LineSilence {
  readonly #silent: () => void;
  /** When what has had no sign yet was written, oldest first; no two closer than CROSSED_MS / 10. */
  #writes: number[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(silent: () => void) {
    this.#silent = silent;
  }

  wrote(): void {
    const now = performance.now();
    if (now - (this.#writes.at(-1) ?? Number.NEGATIVE_INFINITY) < CROSSED_MS / 10) return;
    this.#writes.push(now);
    if (this.#timer === undefined) this.#book();
  }

  heard(): void {
    const since = performance.now() - CROSSED_MS;
    if ((this.#writes[0] ?? Number.POSITIVE_INFINITY) > since) return;
    this.#writes = this.#writes.filter((at) => at > since);
    this.#book();
  }

  end(): void {
    this.#writes = [];
    this.#book();
  }

  #book(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const [oldest] = this.#writes;
    if (oldest !== undefined)
      this.#timer = setTimeout(this.#silent, Math.max(0, oldest + INPUT_LATE_MS - performance.now()));
  }
}

/**
 * `ssh-line <host> <port>`: standard input and output over a TCP connection, for ssh. One that falls silent is reset: the
 * system would go on sending what ssh had already handed to it, long after ssh is gone, and it would be typed then.
 */
export async function sshLineCommand(args: readonly string[]): Promise<number> {
  const [host, port] = args;
  if (host === undefined || port === undefined) return 2;
  const up = process.env[LINE_UP_VAR];
  const socket = connect({ host, port: Number(port), noDelay: true });
  const done = Promise.withResolvers<number>();
  const silence = new LineSilence(() => {
    // Not in use yet: ssh ends a login that takes too long.
    if (up !== undefined && !existsSync(up)) return silence.end();
    process.stderr.write("the line to the machine fell silent\n");
    socket.resetAndDestroy();
    done.resolve(1);
  });
  process.stdin.on("data", (bytes: Buffer) => {
    silence.wrote();
    if (!socket.write(bytes)) process.stdin.pause();
  });
  process.stdin.on("end", () => socket.end());
  socket.on("drain", () => process.stdin.resume());
  socket.on("data", (bytes) => {
    silence.heard();
    if (!process.stdout.write(bytes)) {
      socket.pause();
      process.stdout.once("drain", () => socket.resume());
    }
  });
  socket.on("error", (error) => {
    process.stderr.write(`${error.message}\n`);
    done.resolve(1);
  });
  socket.on("close", () => done.resolve(0));
  const code = await done.promise;
  silence.end();
  process.stdin.pause();
  return code;
}
