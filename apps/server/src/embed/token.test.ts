import { describe, expect, it } from "vitest";
import { createNonceLedger, signEmbedToken, verifyEmbedToken } from "./token.js";

// Generated test keys only.
const SECRET = "embed-test-secret-0123456789abcdef-0123";
const OTHER_SECRET = "embed-test-secret-fedcba9876543210-9999";
const CANVAS = "0190a000-0000-7000-8000-000000000001";
const OTHER_CANVAS = "0190a000-0000-7000-8000-000000000002";
const USER = "0190c000-0000-7000-8000-0000000000u1";
const NOW = 1_800_000_000_000;

const link = (overrides: { secret?: string; canvasId?: string; ttl?: number; now?: number } = {}) =>
  signEmbedToken(
    "link",
    overrides.secret ?? SECRET,
    { canvasId: overrides.canvasId ?? CANVAS, userId: USER },
    overrides.ttl ?? 120,
    overrides.now ?? NOW,
  );

describe("embed tokens (fork T2)", () => {
  describe("rejection paths", () => {
    it("rejects a missing or malformed token", () => {
      for (const token of [undefined, null, "", "cdl1", "cdl1.abc", "x.y.z", "cdl1..sig"]) {
        expect(verifyEmbedToken("link", SECRET, token, NOW)).toBeNull();
      }
    });

    it("rejects a token signed with another key", () => {
      expect(verifyEmbedToken("link", SECRET, link({ secret: OTHER_SECRET }), NOW)).toBeNull();
    });

    it("never accepts a link token as a session token, nor the reverse", () => {
      const session = signEmbedToken(
        "session",
        SECRET,
        { canvasId: CANVAS, userId: USER },
        1800,
        NOW,
      );
      expect(verifyEmbedToken("session", SECRET, link(), NOW)).toBeNull();
      expect(verifyEmbedToken("link", SECRET, session, NOW)).toBeNull();
      // Swapping the prefix alone does not help: the prefix is signed.
      expect(verifyEmbedToken("session", SECRET, link().replace(/^cdl1/, "cds1"), NOW)).toBeNull();
    });

    it("rejects a tampered payload", () => {
      const [prefix, , sig] = link().split(".");
      const forged = Buffer.from(
        JSON.stringify({ c: OTHER_CANVAS, u: USER, exp: NOW / 1000 + 120, n: "x".repeat(22) }),
      ).toString("base64url");
      expect(verifyEmbedToken("link", SECRET, `${prefix}.${forged}.${sig}`, NOW)).toBeNull();
    });

    it("rejects an expired token, at the second it expires", () => {
      const token = link({ ttl: 120 });
      expect(verifyEmbedToken("link", SECRET, token, NOW + 119_000)).not.toBeNull();
      expect(verifyEmbedToken("link", SECRET, token, NOW + 120_000)).toBeNull();
    });
  });

  describe("happy path", () => {
    it("round-trips page, person, expiry and a 128-bit nonce", () => {
      const claims = verifyEmbedToken("link", SECRET, link(), NOW + 1000);
      expect(claims).toMatchObject({ canvasId: CANVAS, userId: USER, exp: NOW / 1000 + 120 });
      expect(Buffer.from(claims?.nonce ?? "", "base64url")).toHaveLength(16);
    });

    it("draws a fresh nonce for every token", () => {
      const a = verifyEmbedToken("link", SECRET, link(), NOW);
      const b = verifyEmbedToken("link", SECRET, link(), NOW);
      expect(a?.nonce).not.toBe(b?.nonce);
    });

    it("uses the documented prefixes", () => {
      expect(link().startsWith("cdl1.")).toBe(true);
      expect(
        signEmbedToken("session", SECRET, { canvasId: CANVAS, userId: USER }, 1800, NOW),
      ).toMatch(/^cds1\./);
    });
  });
});

describe("nonce ledger (fork T2)", () => {
  it("burns a nonce once", () => {
    const ledger = createNonceLedger(10);
    expect(ledger.burn("n1", NOW / 1000 + 120, NOW)).toBe(true);
    expect(ledger.burn("n1", NOW / 1000 + 120, NOW)).toBe(false);
  });

  it("forgets a nonce once its token expired", () => {
    const ledger = createNonceLedger(1);
    expect(ledger.burn("n1", NOW / 1000 + 120, NOW)).toBe(true);
    expect(ledger.burn("n2", NOW / 1000 + 300, NOW + 121_000)).toBe(true);
  });

  it("refuses new nonces while full of live ones, rather than forgetting a live one", () => {
    const ledger = createNonceLedger(2);
    expect(ledger.burn("n1", NOW / 1000 + 120, NOW)).toBe(true);
    expect(ledger.burn("n2", NOW / 1000 + 120, NOW)).toBe(true);
    expect(ledger.burn("n3", NOW / 1000 + 120, NOW)).toBe(false);
    expect(ledger.burn("n1", NOW / 1000 + 120, NOW)).toBe(false);
  });
});
