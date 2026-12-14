/**
 * Fork (snotra): validation helpers for the page policy and the signed embed link.
 * Kept out of env.ts so a rebase onto upstream only meets a few declaration lines there;
 * env.ts stays the single reader of `process.env`.
 */

/** Seconds a link may wait before the frame opens it. Single use. */
export const EMBED_LINK_TTL_SECONDS = 120;

/** Seconds a frame session lives once the link was exchanged. */
export const EMBED_SESSION_TTL_SECONDS = 1800;

/** Shortest embed secret accepted, like the session secret: 32 characters. */
export const EMBED_SECRET_MIN_LENGTH = 32;

/**
 * Split `CANVAS_DROP_EMBED_FRAME_ANCESTORS` into exact origins. Each entry must be an
 * `https://host[:port]` origin with nothing else: no path, query, credentials, keyword or
 * wildcard, because each one becomes a `frame-ancestors` source that lets a site frame a
 * private page. Returns the origins, or the first offending entry.
 */
export function parseEmbedFrameAncestors(
  raw: string | undefined,
): { origins: string[] } | { invalid: string } {
  const entries = (raw ?? "").split(/\s+/).filter(Boolean);
  const origins: string[] = [];
  for (const entry of entries) {
    if (entry.includes("*") || !URL.canParse(entry)) return { invalid: entry };
    const url = new URL(entry);
    if (url.protocol !== "https:" || url.username || url.password) return { invalid: entry };
    // `origin` drops the trailing slash; anything else that differs is a path/query/hash.
    if (entry !== url.origin && entry !== `${url.origin}/`) return { invalid: entry };
    origins.push(url.origin);
  }
  return { origins };
}
