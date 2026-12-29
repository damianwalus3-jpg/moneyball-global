import { classifyD1ApiFootballCooldownReadError } from "./d1-api-football-circuit-breaker";

export const OWNER_KEY_AUTH_MARKER = "MONEYBALL_OWNER_KEY_AUTH_V1";

export interface D1Result {
  success: boolean;
  error?: string;
  meta?: {
    changes?: number;
    last_row_id?: number;
    duration?: number;
  };
  results?: Record<string, unknown>[];
}

export interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<D1Result>;
}

export interface D1DatabaseBinding {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<D1Result[]>;
}

export interface D1WorkerEnv {
  DB?: D1DatabaseBinding;
  PREDICTIONS_A?: D1DatabaseBinding;
  PREDICTIONS_B?: D1DatabaseBinding;
  ODDS?: D1DatabaseBinding;
  MONEYBALL_OWNER_SETUP_CODE?: string;
  APP_ENV?: string;
  PREVIEW_IMPORT_TOKEN?: string;
  OPENFOOTBALL_ARCHIVE_ENABLED?: string;
  API_FOOTBALL_KEY?: string;
  API_FOOTBALL_API_KEY?: string;
  API_FOOTBALL_PROXY_URL?: string;
  API_FOOTBALL_PROXY_TOKEN?: string;
  ODDSPAPI_API_KEY?: string;
  ODDSRELAY_API_KEY?: string;
  PROPLINE_API_KEY?: string;
  HIGHLIGHTLY_API_KEY?: string;
  FOOTBALL_DATA_ORG_TOKEN?: string;
}

interface CloudflareRuntimeRequest extends Request {
  runtime?: {
    cloudflare?: {
      env?: D1WorkerEnv;
    };
  };
}

export function getD1Environment(request: Request): D1WorkerEnv | null {
  const runtime = request as CloudflareRuntimeRequest;
  return runtime.runtime?.cloudflare?.env ?? null;
}

export function jsonResponse(
  data: Record<string, unknown>,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

export function validOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function readCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        // Treat malformed percent-encoding as an invalid/missing cookie.
        // Never let an untrusted Cookie header throw through authentication.
        return null;
      }
    }
  }
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary);
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toBase64(new Uint8Array(digest));
}

export async function allowAuthAttempt(
  db: D1DatabaseBinding,
  request: Request,
  identity: string,
  maximumAttempts: number,
  windowMilliseconds = 10 * 60 * 1000,
): Promise<boolean> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const bucketHash = await sha256(`moneyball-auth|${ip}|${identity.toLowerCase()}`);
  const now = Date.now();
  const isoNow = new Date(now).toISOString();

  // Cloudflare D1 batch runs sequentially in one transaction. If a batch
  // returns the documented 7429 overloaded error, D1 rolls back the full
  // transaction, so retrying that specific failure cannot double-increment.
  // Never retry generic timeouts or unknown errors because a write may have
  // committed before a transport failure.
  const statements = [
    db.prepare(
      `INSERT INTO moneyball_auth_attempts (bucket_hash, attempts, window_started_at, updated_at)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(bucket_hash) DO UPDATE SET
         attempts = CASE
           WHEN moneyball_auth_attempts.window_started_at <= ? THEN 1
           ELSE moneyball_auth_attempts.attempts + 1
         END,
         window_started_at = CASE
           WHEN moneyball_auth_attempts.window_started_at <= ? THEN excluded.window_started_at
           ELSE moneyball_auth_attempts.window_started_at
         END,
         updated_at = excluded.updated_at`,
    ).bind(bucketHash, now, isoNow, now - windowMilliseconds, now - windowMilliseconds),
    db.prepare(
      "SELECT attempts FROM moneyball_auth_attempts WHERE bucket_hash = ? LIMIT 1",
    ).bind(bucketHash),
  ];

  let results: D1Result[] | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const current = await db.batch(statements);
      const failed = current.find(result => result?.success !== true);
      if (failed) {
        const error = new Error(String(failed.error ?? "AUTH_RATE_LIMIT_BATCH_FAILED"));
        if (
          classifyD1ApiFootballCooldownReadError(error) !== "D1_OVERLOADED" ||
          attempt === 2
        ) {
          throw error;
        }
      } else {
        results = current;
        break;
      }
    } catch (error) {
      if (
        classifyD1ApiFootballCooldownReadError(error) !== "D1_OVERLOADED" ||
        attempt === 2
      ) {
        throw error;
      }
    }

    const delayMs = 100 * (2 ** attempt) + Math.floor(Math.random() * 50);
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }

  if (!results) throw new Error("AUTH_RATE_LIMIT_BATCH_FAILED");
  const [writeResult, stateResult] = results;
  if (writeResult?.success !== true || stateResult?.success !== true) {
    throw new Error("AUTH_RATE_LIMIT_BATCH_FAILED");
  }
  const attempts = Number(stateResult.results?.[0]?.["attempts"]);
  if (!Number.isFinite(attempts) || attempts < 1) {
    throw new Error("AUTH_RATE_LIMIT_STATE_UNAVAILABLE");
  }
  return attempts <= maximumAttempts;
}

export function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return toBase64(bytes).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** Generate an unbiased eight-digit, human-enterable device-pairing code. */
export function randomDevicePairingCode(): string {
  const range = 100_000_000;
  const acceptedUpperBound = Math.floor(0x1_0000_0000 / range) * range;
  const bytes = new Uint32Array(1);
  let value = acceptedUpperBound;
  while (value >= acceptedUpperBound) {
    crypto.getRandomValues(bytes);
    value = bytes[0] ?? acceptedUpperBound;
  }
  return String(value % range).padStart(8, "0");
}

/** Hash a pairing code in an owner-specific namespace before persisting it. */
export async function hashDevicePairingCode(userId: string, code: string): Promise<string> {
  const validDigits = code.length === 8 && [...code].every((character) => character >= "0" && character <= "9");
  if (!userId || !validDigits) {
    throw new Error("Invalid device pairing identity or code.");
  }
  return sha256("moneyball-device-pair|" + userId + "|" + code);
}

// Cloudflare Workers' WebCrypto PBKDF2 implementation rejects counts above 100,000.
 // Keep this compatibility ceiling explicit; production deploy E2E must verify the
 // actual Worker can derive and verify hashes with this value.
 export const PASSWORD_HASH_ITERATIONS = 100_000;

function randomSaltHex(byteLength = 16): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(byteLength)))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function decodeSaltHex(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2}){16,32}$/i.test(value)) {
    throw new Error("Invalid password salt.");
  }
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function derivePasswordHash(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const saltBytes = decodeSaltHex(salt);
  const saltBuffer = new ArrayBuffer(saltBytes.byteLength);
  new Uint8Array(saltBuffer).set(saltBytes);
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBuffer,
      iterations: PASSWORD_HASH_ITERATIONS,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return toBase64(new Uint8Array(derived));
}

export async function hashPassword(
  password: string,
  salt = randomSaltHex(),
): Promise<{ password_hash: string; password_salt: string }> {
  if (password.length < 12 || password.length > 128) {
    throw new Error("Password must contain 12–128 characters.");
  }
  return {
    password_hash: await derivePasswordHash(password, salt),
    password_salt: salt,
  };
}

export async function verifyPassword(
  password: string,
  storedHash: string,
  storedSalt: string,
): Promise<boolean> {
  if (!password || !storedHash || !storedSalt ||
      storedHash === OWNER_KEY_AUTH_MARKER || storedSalt === OWNER_KEY_AUTH_MARKER) {
    return false;
  }
  try {
    const actualHash = await derivePasswordHash(password, storedSalt);
    return constantTimeEqual(actualHash, storedHash);
  } catch {
    return false;
  }
}


export async function parseJson<T extends Record<string, unknown>>(request: Request): Promise<T | null> {
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as T;
  } catch {
    return null;
  }
}

export async function createSession(
  db: D1DatabaseBinding,
  userId: string,
): Promise<{ cookie: string; expiresAt: string }> {
  const token = randomToken();
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare(
    "INSERT INTO app_sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), userId, tokenHash, expiresAt, new Date().toISOString(), new Date().toISOString()).run();

  return {
    cookie: `moneyball_d1_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`,
    expiresAt,
  };
}

export async function getSessionUser(
  db: D1DatabaseBinding,
  request: Request,
): Promise<{ id: string; email: string } | null> {
  const token = readCookie(request, "moneyball_d1_session");
  if (!token || token.length < 32 || token.length > 200) return null;
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    "SELECT u.id, u.email FROM app_sessions s JOIN app_users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0 LIMIT 1",
  ).bind(tokenHash, new Date().toISOString()).first<{ id: string; email: string }>();

  return row ?? null;
}
