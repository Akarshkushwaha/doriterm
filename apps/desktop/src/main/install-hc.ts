import { HcInstallError, type HcInstalled } from "@doriface/host/hc-install";
import { Channel, type HcInstallAnswer } from "../shared/bridge.ts";

interface Page {
  send(channel: string, ...args: unknown[]): void;
}

/**
 * Installs herdr-core for the page that asks: sends it each phase, then null, and answers the installed hc or why there
 * is none. One install runs at a time: a page that asks while one runs, as after a reload, joins it. It is sent the
 * phase that install is in, then the rest, and gets the same answer (#4768).
 */
export function hcInstaller(
  install: (onPhase: (phase: string) => void) => Promise<HcInstalled>,
): (page: Page) => Promise<HcInstallAnswer> {
  const pages = new Set<Page>();
  let phase: string | undefined;
  let running: Promise<HcInstallAnswer> | undefined;
  const run = async (): Promise<HcInstallAnswer> => {
    try {
      const installed = await install((next) => {
        phase = next;
        for (const page of pages) page.send(Channel.hcInstallPhase, next);
      });
      return { installed: { version: installed.version, path: installed.path } };
    } catch (error) {
      if (error instanceof HcInstallError) return { failed: { phase: error.phase, message: error.message } };
      throw error;
    } finally {
      const told = [...pages];
      pages.clear();
      phase = undefined;
      running = undefined;
      for (const page of told) page.send(Channel.hcInstallPhase, null);
    }
  };
  return (page) => {
    pages.add(page);
    if (phase !== undefined) page.send(Channel.hcInstallPhase, phase);
    running ??= run();
    return running;
  };
}
