// Newer than the baseline, and asked for before use (kitty-commands.ts), or only there in Node and Bun (telemetry).
interface Uint8ArrayConstructor {
  fromBase64?(text: string): Uint8Array<ArrayBuffer>;
}
interface Number {
  unref?(): void;
}
