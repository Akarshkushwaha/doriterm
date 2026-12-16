import { type BrowserWindow, nativeTheme } from "electron";
import { release } from "node:os";
import { MATERIAL_CSS, type WindowMaterial, windowMaterial } from "../config/window-material.ts";
import type { DesktopPlatform } from "../shared/bridge.ts";

/** The material this system draws behind a new window, read from the OS and its accessibility settings at creation. */
export const systemMaterial = (platform: DesktopPlatform): WindowMaterial | undefined =>
  windowMaterial({
    platform,
    release: release(),
    reduceTransparency: nativeTheme.prefersReducedTransparency,
    forcedColors: nativeTheme.inForcedColorsMode,
  });

/** Lets the window's material through the workspace sidebar of every document the window loads. */
export function applyWindowMaterial(window: BrowserWindow): void {
  const contents = window.webContents;
  contents.on("dom-ready", () => {
    contents.insertCSS(MATERIAL_CSS).catch((error: unknown) => {
      console.error(`could not let the window material through: ${String(error)}`);
    });
  });
}
