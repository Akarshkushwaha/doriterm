import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { useEffect, type RefObject } from "react";
import type { RendererOptions } from "../ghostty/render-options.ts";
import { isBrowsing } from "./browse-mode.ts";
import { pasteInto } from "./terminal-port.ts";
import { copiedText } from "./copied-text.ts";
import { copySelectionText, pulseCopy } from "./copy-pulse.ts";
import { heldSelection } from "./held-selection.ts";
import { choosePaste, filesOf } from "./paste-files.ts";

export interface PendingPaste {
  readonly text: string;
}

function listenOn(element: HTMLElement, signal: AbortSignal) {
  return <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    capture = false,
  ) => element.addEventListener(type, listener, { signal, capture });
}

/**
 * copy-on-select, mouse-hide-while-typing and clipboard-paste-protection on one terminal element, and files: a pasted
 * image or copied files, or files dropped on it, go to `onFiles` instead of reaching the terminal as text (#701).
 */
export function useBehaviors(
  wt: WTerm | null,
  stream: RefObject<TerminalStream | null>,
  options: RendererOptions,
  onUnsafePaste: (paste: PendingPaste) => void,
  onFiles: (files: readonly File[]) => void,
): void {
  const { copyOnSelect, hideMouseWhileTyping, pasteProtection, trimCopy } = options;
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const abort = new AbortController();
    const on = listenOn(element, abort.signal);

    // Listened for before clipboard-paste-protection, so copied files' names never ask to be pasted as lines.
    on(
      "paste",
      (event) => {
        const text = event.clipboardData?.getData("text/plain") ?? "";
        const choice = choosePaste(text, filesOf(event.clipboardData));
        if (choice.kind === "text") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        onFiles(choice.files);
      },
      true,
    );
    on("dragover", (event) => {
      const types = event.dataTransfer?.types;
      if (!event.dataTransfer || (!types?.includes("Files") && !types?.includes("text/plain"))) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = isBrowsing(element) ? "none" : "copy";
    });
    on("drop", (event) => {
      const files = filesOf(event.dataTransfer);
      const text = event.dataTransfer?.getData("text/plain") ?? "";
      if (files.length === 0 && text === "") return;
      event.preventDefault();
      if (isBrowsing(element)) return;
      if (files.length > 0) onFiles(files);
      else pasteInto(element, text);
    });
    if (copyOnSelect) {
      // Register after Shift-drag's capture handler so it commits the release cell first, even outside the pane.
      const cancel = () => window.removeEventListener("mouseup", finish);
      const finish = (event: MouseEvent) => {
        if (event.button !== 0) return;
        cancel();
        copySelectionText(element, wt.getSelectionText() ?? heldSelection(element)?.text ?? "", trimCopy);
      };
      on("mousedown", (event) => {
        if (event.button === 0) window.addEventListener("mouseup", finish, { signal: abort.signal });
      });
      window.addEventListener("blur", cancel, { signal: abort.signal });
    }
    if (trimCopy) {
      // The browser's own Copy (Ctrl/Cmd+C on a selection) puts the same trimmed text there as the Copy action.
      on(
        "copy",
        (event) => {
          const text = wt.getSelectionText();
          if (text === null || text === "" || event.clipboardData === null) return;
          event.clipboardData.setData("text/plain", copiedText(text, true));
          event.preventDefault();
          event.stopImmediatePropagation();
          pulseCopy(element);
        },
        true,
      );
    }
    if (hideMouseWhileTyping) {
      on("keydown", () => element.classList.add("cursor-none"));
      on("mousemove", () => element.classList.remove("cursor-none"));
    }
    if (pasteProtection) {
      on(
        "paste",
        (event) => {
          const text = event.clipboardData?.getData("text/plain") ?? "";
          const bracketed = wt.bridge?.bracketedPaste() ?? false;
          if (bracketed || !/[\r\n]/.test(text)) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          onUnsafePaste({ text });
        },
        true,
      );
    }
    return () => {
      abort.abort();
      element.classList.remove("cursor-none");
    };
  }, [wt, stream, copyOnSelect, hideMouseWhileTyping, pasteProtection, trimCopy, onUnsafePaste, onFiles]);
}
