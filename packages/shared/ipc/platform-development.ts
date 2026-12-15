/** Host-only development endpoint validation; never accept arbitrary servers. */
export function developmentPlatformOrigin(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error("Invalid development platform origin");
  return url.origin;
}
