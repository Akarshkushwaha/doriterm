import type { WTerm } from "@wterm/react";
import type { WaitNotices } from "./clipboard-waits.ts";
import { heldSelection } from "./held-selection.ts";

// Codex sends at most 100,000 bytes as base64. Never answer a query or clear the local clipboard.
const LIMIT = 100_000;
const PREFIX = "\x1b]52;";
const MAX_FRAME = PREFIX.length + 2 + 4 * Math.ceil(LIMIT / 3) + 1;

function decode(frame: string): string | null {
  const payload = frame.slice(PREFIX.length);
  const separator = payload.startsWith("c;") ? 2 : payload.startsWith(";") ? 1 : 0;
  if (!separator) return null;
  const encoded = payload.slice(separator);
  if (!encoded || /[^A-Za-z0-9+/=]/u.test(encoded)) return null;
  try {
    const text = atob(encoded);
    if (text.length > LIMIT) return null;
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(text, (c) => c.charCodeAt(0)),
    );
  } catch {
    return null;
  }
}

/** One short-lived invitation on one live stream. A key never authorizes an earlier partial frame. */
export class RemoteCopy {
  private frame = "";
  private until = 0;
  private direct = false;

  request(direct: boolean): void {
    this.frame = "";
    this.direct = direct;
    this.until = performance.now() + 2500;
  }

  cancel(): void {
    this.frame = "";
    this.until = 0;
  }

  read(bytes: Uint8Array): { text: string; direct: boolean } | null {
    if (!this.until) return null;
    if (performance.now() >= this.until) {
      this.cancel();
      return null;
    }
    for (const byte of bytes) {
      if (byte === 7 || (byte === 92 && this.frame.endsWith("\x1b"))) {
        const text = decode(byte === 7 ? this.frame : this.frame.slice(0, -1));
        this.frame = "";
        if (text !== null) {
          this.cancel();
          return { text, direct: this.direct };
        }
      } else if (byte === 27) {
        this.frame = this.frame.length >= PREFIX.length ? this.frame + "\x1b" : "\x1b";
      } else if (this.frame) {
        if (this.frame.endsWith("\x1b")) this.frame = "\x1b";
        this.frame += String.fromCharCode(byte);
        if (this.frame.length > MAX_FRAME || (this.frame.length < PREFIX.length + 1 && !PREFIX.startsWith(this.frame)))
          this.frame = "";
      }
    }
    return null;
  }
}

/** Observe, never consume, the same gesture the renderer forwards to the application. */
export function remoteCopy(wt: WTerm, active: () => boolean, notices: WaitNotices) {
  const copy = new RemoteCopy();
  const element = wt.element;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const here = () => active() && document.hasFocus() && element.contains(document.activeElement);
  let anchor: MouseEvent | null = null;
  const cancel = (): void => {
    anchor = null;
    copy.cancel();
  };
  window.addEventListener("blur", cancel, options);
  element.addEventListener("focusout", cancel, options);
  element.addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted || event.repeat || event.isComposing || !here()) return;
      cancel();
      if (event.altKey || wt.getSelectionText() || heldSelection(element)) return;
      const chord = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c";
      if (chord || (event.ctrlKey && event.key === "Insert")) copy.request(true);
      // `/copy` and similar commands are not proof of copy intent. Ask before writing.
      else if (event.key === "Enter") copy.request(false);
    },
    options,
  );
  element.addEventListener(
    "mousedown",
    (event) => {
      cancel();
      if (event.isTrusted && event.button === 0 && !event.shiftKey && !event.altKey && wt.bridge?.mouseTracking?.())
        anchor = event;
    },
    options,
  );
  window.addEventListener(
    "mouseup",
    (event) => {
      if (!anchor || event.button !== 0 || !event.isTrusted) return;
      const moved = anchor.clientX !== event.clientX || anchor.clientY !== event.clientY;
      anchor = null;
      if (here() && (moved || event.detail >= 2)) copy.request(true);
    },
    options,
  );

  return {
    close: () => controller.abort(),
    read(bytes: Uint8Array): void {
      const result = copy.read(bytes);
      if (!result || !here() || controller.signal.aborted) return;
      const write = async (): Promise<void> => navigator.clipboard.writeText(result.text);
      const offer = (): void => {
        if (!here() || controller.signal.aborted) return;
        const id = notices.add({
          title: "Copy terminal text to this device?",
          actionProps: {
            children: "Copy",
            onClick: () => {
              notices.close(id);
              void write().catch(() => notices.add({ type: "warning", title: "Clipboard access denied" }));
            },
          },
        });
      };
      if (result.direct) void write().catch(offer);
      else offer();
    },
  };
}
