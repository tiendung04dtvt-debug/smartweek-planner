import crypto from "node:crypto";

export interface TokenPayload {
  sub: string;
  email: string;
  name: string;
  typ: "access" | "refresh";
  exp: number;
}

function getJwtSecret(): string {
  const secret = (process.env.JWT_SECRET || "").trim();
  if (secret.length >= 16) return secret;
  if (process.env.VERCEL_ENV !== "production" && process.env.NODE_ENV === "development") {
    return "local-dev-only-jwt-secret-not-for-prod";
  }
  throw new Error("SERVER_MISCONFIGURED_JWT_SECRET");
}

function deriveKey(purpose: "access" | "refresh"): Buffer {
  return crypto.createHmac("sha256", getJwtSecret()).update(`smartweek:${purpose}`).digest();
}

function safeEqualHexOrStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * Hashes password using scrypt with a random 16-byte salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

/**
 * Verifies password against scrypt or legacy SHA-256 hash using timingSafeEqual.
 * Returns { ok, needsUpgrade } so legacy hashes can be transparently upgraded on login.
 */
export function verifyPassword(password: string, storedHash: string): { ok: boolean; needsUpgrade: boolean } {
  if (!storedHash) return { ok: false, needsUpgrade: false };
  if (storedHash.startsWith("scrypt:")) {
    const parts = storedHash.split(":");
    if (parts.length !== 3) return { ok: false, needsUpgrade: false };
    const [, salt, expectedHex] = parts;
    const derivedHex = crypto.scryptSync(password, salt, 64).toString("hex");
    return { ok: safeEqualHexOrStr(derivedHex, expectedHex), needsUpgrade: false };
  }
  const legacyHash = crypto.createHash("sha256").update(`sw:${password}`).digest("hex");
  const ok = safeEqualHexOrStr(legacyHash, storedHash);
  return { ok, needsUpgrade: ok };
}

export function signTokenPair(user: { sub: string; email: string; name: string }) {
  const accessToken = signJwt(user, "access", 60 * 60 * 6); // 6 hours
  const refreshToken = signJwt(user, "refresh", 60 * 60 * 24 * 30); // 30 days
  return { accessToken, refreshToken };
}

function signJwt(
  payload: { sub: string; email: string; name: string },
  typ: "access" | "refresh",
  expSec: number
): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({ ...payload, typ, exp: Math.floor(Date.now() / 1000) + expSec })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", deriveKey(typ)).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token: string | null, expectedTyp: "access" | "refresh"): TokenPayload | null {
  if (!token) return null;
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;

  const expectedSig = crypto
    .createHmac("sha256", deriveKey(expectedTyp))
    .update(`${header}.${body}`)
    .digest("base64url");

  let sigValid = safeEqualHexOrStr(sig, expectedSig);
  let isLegacy = false;
  if (!sigValid) {
    const legacySig = crypto
      .createHmac("sha256", getJwtSecret())
      .update(`${header}.${body}`)
      .digest("base64url");
    sigValid = safeEqualHexOrStr(sig, legacySig);
    isLegacy = sigValid;
  }
  if (!sigValid) return null;

  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<TokenPayload>;
    if (!data.sub || !data.email) return null;
    if (!isLegacy && data.typ !== expectedTyp) return null;
    if (data.exp && data.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      sub: data.sub,
      email: data.email,
      name: data.name || data.email.split("@")[0],
      typ: expectedTyp,
      exp: data.exp || 0,
    };
  } catch {
    return null;
  }
}

export function verifyAuthHeader(authHeader: string | null): TokenPayload | null {
  if (!authHeader?.startsWith("Bearer ")) return null;
  return verifyJwt(authHeader.slice(7), "access");
}
