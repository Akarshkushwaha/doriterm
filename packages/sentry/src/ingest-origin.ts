/** The origin a DSN's reports go to: https and the DSN's host[:port]. Throws on anything that is not an https DSN. */
export function ingestOrigin(dsn: string): string {
  const url = URL.parse(dsn);
  if (url === null || url.protocol !== "https:" || url.hostname === "")
    throw new Error("a Sentry DSN must be an https URL");
  return `https://${url.host}`;
}
