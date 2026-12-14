import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Fork (snotra) T2: the signed tokens of the embed link.
 *
 * Two kinds, same shape `<prefix>.<base64url(payload)>.<base64url(hmac)>`:
 *  - a LINK token (`cdl1`), carried once in the entry URL, valid two minutes, single use;
 *  - a SESSION token (`cds1`), held in the partitioned frame cookie, valid thirty minutes.
 *
 * The HMAC-SHA256 covers the prefix and the payload, with `CANVAS_DROP_EMBED_SECRET`
 * (distinct from the session secret). A token carries no right of its own: it only names
 * a person and a page, and every request still runs the usual access decision.
 *
 * Payload: `{ c: canvasId, u: userId, exp: unix seconds, n: 128-bit nonce }`. The page is
 * named by id, not slug, so a rename keeps the link and a reused slug never inherits it.
 */

/** Prefixes keep a link token from ever being accepted as a session token, and back. */
const LINK_TOKEN_PREFIX = "cdl1";
const SESSION_TOKEN_PREFIX = "cds1";

/** Nonce size: 128 random bits. */
const NONCE_BYTES = 16;

export type EmbedTokenKind = "link" | "session";

export interface EmbedClaims {
  canvasId: string;
  userId: string;
  /** Absolute expiry, unix seconds. */
  exp: number;
  /** base64url of 128 random bits; burned on first use for a link token. */
  nonce: string;
}

const prefixOf = (kind: EmbedTokenKind) =>
  kind === "link" ? LINK_TOKEN_PREFIX : SESSION_TOKEN_PREFIX;

function sign(secret: string, prefix: string, payloadB64: string): string {
  return createHmac("sha256", secret).update(`${prefix}.${payloadB64}`).digest("base64url");
}

/** Mint a token of `kind` for one person on one page, valid `ttlSec` seconds from `now`. */
export function signEmbedToken(
  kind: EmbedTokenKind,
  secret: string,
  subject: { canvasId: string; userId: string },
  ttlSec: number,
  now: number = Date.now(),
): string {
  const prefix = prefixOf(kind);
  const payload = {
    c: subject.canvasId,
    u: subject.userId,
    exp: Math.floor(now / 1000) + ttlSec,
    n: randomBytes(NONCE_BYTES).toString("base64url"),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${prefix}.${payloadB64}.${sign(secret, prefix, payloadB64)}`;
}

/**
 * Verify a token of `kind`: prefix, signature (constant time), payload shape and expiry.
 * Returns the claims, or null on ANY failure. The caller still checks that the page is
 * the one requested and, for a link token, burns the nonce.
 */
export function verifyEmbedToken(
  kind: EmbedTokenKind,
  secret: string,
  token: string | undefined | null,
  now: number = Date.now(),
): EmbedClaims | null {
  if (!token) return null;
  const [prefix, payloadB64, sig, ...rest] = token.split(".");
  if (rest.length > 0 || prefix !== prefixOf(kind) || !payloadB64 || !sig) return null;

  const given = Buffer.from(sig, "base64url");
  const expected = Buffer.from(sign(secret, prefix, payloadB64), "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!isPayload(parsed)) return null;
  if (parsed.exp * 1000 <= now) return null;
  return { canvasId: parsed.c, userId: parsed.u, exp: parsed.exp, nonce: parsed.n };
}

function isPayload(value: unknown): value is { c: string; u: string; exp: number; n: string } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.c === "string" &&
    v.c.length > 0 &&
    typeof v.u === "string" &&
    v.u.length > 0 &&
    typeof v.exp === "number" &&
    Number.isFinite(v.exp) &&
    typeof v.n === "string" &&
    v.n.length > 0
  );
}

/** Most burned link nonces kept in memory at once (each lives two minutes at most). */
export const EMBED_LINK_NONCE_CAP = 10_000;

export interface NonceLedger {
  /** Burn `nonce` until `expSec`. False when it was already burned, or when the ledger is
   *  full of live nonces: the link is then refused rather than a live nonce forgotten. */
  burn(nonce: string, expSec: number, now?: number): boolean;
}

/**
 * In-memory ledger of burned link nonces. A restart forgets it, so a link younger than
 * its two minutes could serve once more after a restart: accepted (spec, risks).
 */
export function createNonceLedger(cap: number = EMBED_LINK_NONCE_CAP): NonceLedger {
  const burned = new Map<string, number>();
  const prune = (nowSec: number) => {
    for (const [nonce, exp] of burned) if (exp <= nowSec) burned.delete(nonce);
  };
  return {
    burn(nonce, expSec, now = Date.now()) {
      const nowSec = Math.floor(now / 1000);
      const known = burned.get(nonce);
      if (known !== undefined && known > nowSec) return false;
      if (burned.size >= cap) prune(nowSec);
      if (burned.size >= cap) return false;
      burned.set(nonce, expSec);
      return true;
    },
  };
}
