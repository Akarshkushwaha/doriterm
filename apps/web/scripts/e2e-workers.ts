/** Each worker runs Chromium, an e2e host and a core; leave CPU capacity for those processes. */
export function ciWorkers(cores: number): number {
  return Math.max(2, Math.floor(cores / 2));
}
