const encoder = new TextEncoder();
const CAN = 0x18;

/**
 * What the core this page is connected to writes into a viewer the moment its line to the terminal's machine breaks
 * (herdr-core 0.1.23), whole and byte for byte. A program can print the same: see {@link LineLostReader}.
 */
const sentenceOf = (machine: string): Uint8Array =>
  encoder.encode(`\u0018\r\u001b[0m\u001b[2K[line to ${machine} lost; reconnecting...]`);

function indexIn(bytes: Uint8Array, sentence: Uint8Array): number {
  for (let at = bytes.lastIndexOf(CAN); at !== -1; at = at === 0 ? -1 : bytes.lastIndexOf(CAN, at - 1))
    if (sentence.every((byte, i) => bytes[at + i] === byte)) return at;
  return -1;
}

/**
 * Finds that sentence in a terminal's output. The core sends it in a frame of its own, but the host may bundle that with
 * others, so it can stand anywhere in what arrives, or come in two parts. Nothing else marks it as the core's: whoever
 * reads it must do no harm when a program has printed it.
 */
export class LineLostReader {
  /** The end of what was read so far, when the sentence can have begun in it. */
  #tail = new Uint8Array(0);

  /** `"last"`: the output ends with it. `"earlier"`: the terminal has gone on since, as with the repaint over a new line. */
  read(output: Uint8Array, machine: string): "last" | "earlier" | null {
    if (this.#tail.byteLength === 0 && !output.includes(CAN)) return null;
    const sentence = sentenceOf(machine);
    const bytes = new Uint8Array(this.#tail.byteLength + output.byteLength);
    bytes.set(this.#tail);
    bytes.set(output, this.#tail.byteLength);
    const at = indexIn(bytes, sentence);
    const rest = bytes.subarray(
      at === -1 ? Math.max(0, bytes.byteLength - sentence.byteLength + 1) : at + sentence.byteLength,
    );
    const begun = rest.lastIndexOf(CAN);
    this.#tail = begun === -1 ? new Uint8Array(0) : rest.slice(begun);
    if (at === -1) return null;
    return at + sentence.byteLength === bytes.byteLength ? "last" : "earlier";
  }
}
