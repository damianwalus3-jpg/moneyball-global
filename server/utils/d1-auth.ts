export interface D1Result {
  success: boolean;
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
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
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

export async function hashPassword(password: string, salt: string): Promise<string> {
  const saltBytes = fromBase64(salt);
  if (saltBytes.byteLength < 16) {
    throw new Error("PASSWORD_HASH_INVALID_SALT");
  }
  const saltBuffer = new ArrayBuffer(saltBytes.byteLength);
  new Uint8Array(saltBuffer).set(saltBytes);

  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"],
    );
  } catch {
    throw new Error("PASSWORD_HASH_IMPORT_FAILED");
  }

  let derived: ArrayBuffer;
  try {
    derived = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: saltBuffer,
        iterations: 210_000,
        hash: { name: "SHA-256" },
      },
      key,
      256,
    );
  } catch {
    throw new Error("PASSWORD_HASH_DERIVE_FAILED");
  }

  return toBase64(new Uint8Array(derived));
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

  await db.prepare(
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
  ).bind(bucketHash, now, isoNow, now - windowMilliseconds, now - windowMilliseconds).run();

  const state = await db.prepare(
    "SELECT attempts FROM moneyball_auth_attempts WHERE bucket_hash = ? LIMIT 1",
  ).bind(bucketHash).first<{ attempts: number }>();

  return Number(state?.attempts ?? maximumAttempts + 1) <= maximumAttempts;
}

export function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return toBase64(bytes).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function randomSalt(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(16)));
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
