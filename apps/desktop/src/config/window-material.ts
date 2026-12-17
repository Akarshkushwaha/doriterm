import type { DesktopPlatform } from "../shared/bridge.ts";

/**
 * The system material drawn behind the window (#3459 U7): macOS's sidebar vibrancy, or Windows 11's Mica. It shows only
 * where the page is see-through, which MATERIAL_CSS makes the workspace sidebar.
 */
export type WindowMaterial = { readonly vibrancy: "sidebar" } | { readonly backgroundMaterial: "mica" };

/** Windows 11 22H2: the first build whose window manager draws a system backdrop (Mica) behind a window. */
export const MICA_MIN_BUILD = 22621;

export interface MaterialEnvironment {
  readonly platform: DesktopPlatform;
  /** `os.release()`: on Windows `10.0.<build>`. */
  readonly release: string;
  /** The system's Reduce transparency (macOS) or Transparency effects off (Windows). */
  readonly reduceTransparency: boolean;
  /** Windows high contrast. */
  readonly forcedColors: boolean;
}

const windowsBuild = (release: string): number | undefined => {
  const build = /^10\.0\.(\d+)/.exec(release)?.[1];
  return build === undefined ? undefined : Number(build);
};

/** The material this system draws behind the window, or none: Linux, Windows 10, and anyone who asked for solid surfaces. */
export function windowMaterial(env: MaterialEnvironment): WindowMaterial | undefined {
  if (env.reduceTransparency || env.forcedColors) return undefined;
  if (env.platform === "darwin") return { vibrancy: "sidebar" };
  if (env.platform !== "win32") return undefined;
  const build = windowsBuild(env.release);
  return build !== undefined && build >= MICA_MIN_BUILD ? { backgroundMaterial: "mica" } : undefined;
}

/** A window with a material paints nothing of its own: the material is its background until the page paints. */
export const TRANSPARENT_BACKGROUND = "#00000000";

/** How much of the sidebar's own colour stays over the material: enough to keep its text contrast in either theme. */
const SIDEBAR_TINT = 72;

/**
 * Lets the material through the workspace sidebar only. The shell's backdrop (desktop-shell.tsx, data-window-backdrop)
 * and the canvas under it turn see-through; the content column keeps its own opaque background, and the sidebar
 * (data-window-material) is a tint of --sidebar. Pages without the shell (Settings, sign-in) are untouched.
 */
export const MATERIAL_CSS = [
  "html:has([data-window-backdrop]) { background: transparent; }",
  "[data-window-backdrop] { background-color: transparent; }",
  `[data-window-material] { background-color: color-mix(in srgb, var(--sidebar) ${SIDEBAR_TINT}%, transparent); }`,
].join(" ");
