/**
 * Webhook signature verification for Twilio, Retell and Meta WhatsApp.
 *
 * Rules every handler must follow (Week 2):
 *   1. Read the RAW request body (text), verify, and only then JSON.parse.
 *   2. Reject (401) on any failure; never reveal which check failed.
 *   3. Only after verification may the service-role Supabase client be created
 *      (see `requireVerified` + `createServiceRoleClient`).
 *   4. Resolve the clinic from server-stored provider IDs, never from the payload.
 *
 * All comparisons are constant-time (`crypto.timingSafeEqual`).
 * Server-side only: uses Node's `crypto`.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export type WebhookProvider = "twilio" | "retell" | "whatsapp";

type RawBody = string | Uint8Array;

/** Constant-time string comparison that is also safe for unequal lengths. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) {
    // Still do a comparison so timing does not depend on where lengths differ.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === "string" && value.length > 0;
}

// ---------------------------------------------------------------------------
// Twilio: X-Twilio-Signature = base64( HMAC-SHA1( authToken, url + sorted(key+value) ) )
// ---------------------------------------------------------------------------

export type TwilioParams = Record<string, string | string[] | undefined>;

export function computeTwilioSignature(authToken: string, url: string, params: TwilioParams): string {
  let data = url;
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of [...value].sort()) data += key + v;
    } else {
      data += key + value;
    }
  }
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

export interface TwilioVerifyInput {
  authToken: string;
  /** The EXACT public URL Twilio called (scheme, host, path and query). */
  url: string;
  /** Parsed application/x-www-form-urlencoded body. */
  params: TwilioParams;
  /** Value of the `X-Twilio-Signature` header. */
  signature: string | null | undefined;
}

export function verifyTwilioSignature(input: TwilioVerifyInput): boolean {
  const { authToken, url, params, signature } = input;
  if (!nonEmpty(authToken) || !nonEmpty(signature) || !nonEmpty(url)) return false;
  return safeEqual(computeTwilioSignature(authToken, url, params), signature);
}

// ---------------------------------------------------------------------------
// Retell: x-retell-signature = "v=<unix ms>,d=<hex HMAC-SHA256(apiKey, body + ts)>"
// (format confirmed against retell-sdk's webhook_auth). 5 minute replay window.
// ---------------------------------------------------------------------------

export const RETELL_TOLERANCE_MS = 5 * 60 * 1000;

function bodyToString(body: RawBody): string {
  return typeof body === "string" ? body : Buffer.from(body).toString("utf8");
}

export function computeRetellSignature(apiKey: string, rawBody: RawBody, timestampMs: number): string {
  const digest = createHmac("sha256", apiKey)
    .update(bodyToString(rawBody) + String(timestampMs), "utf8")
    .digest("hex");
  return `v=${timestampMs},d=${digest}`;
}

export interface RetellVerifyInput {
  apiKey: string;
  rawBody: RawBody;
  /** Value of the `x-retell-signature` header. */
  signature: string | null | undefined;
  /** Injectable clock for tests. Defaults to Date.now(). */
  nowMs?: number;
  toleranceMs?: number;
}

export function verifyRetellSignature(input: RetellVerifyInput): boolean {
  const { apiKey, rawBody, signature } = input;
  if (!nonEmpty(apiKey) || !nonEmpty(signature)) return false;

  const match = /^v=(\d+),d=([0-9a-f]{64})$/i.exec(signature.trim());
  if (!match) return false;

  const timestamp = Number(match[1]);
  const now = input.nowMs ?? Date.now();
  const tolerance = input.toleranceMs ?? RETELL_TOLERANCE_MS;
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > tolerance) return false;

  const expected = computeRetellSignature(apiKey, rawBody, timestamp);
  return safeEqual(expected.toLowerCase(), `v=${timestamp},d=${match[2]!.toLowerCase()}`);
}

// ---------------------------------------------------------------------------
// Meta WhatsApp Cloud API: X-Hub-Signature-256 = "sha256=" + hex HMAC-SHA256(appSecret, rawBody)
// ---------------------------------------------------------------------------

export function computeWhatsAppSignature(appSecret: string, rawBody: RawBody): string {
  const hmac = createHmac("sha256", appSecret);
  hmac.update(typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody);
  return `sha256=${hmac.digest("hex")}`;
}

export interface WhatsAppVerifyInput {
  appSecret: string;
  rawBody: RawBody;
  /** Value of the `X-Hub-Signature-256` header. */
  signature: string | null | undefined;
}

export function verifyWhatsAppSignature(input: WhatsAppVerifyInput): boolean {
  const { appSecret, rawBody, signature } = input;
  if (!nonEmpty(appSecret) || !nonEmpty(signature)) return false;
  if (!/^sha256=[0-9a-f]{64}$/i.test(signature.trim())) return false;
  return safeEqual(computeWhatsAppSignature(appSecret, rawBody), signature.trim().toLowerCase());
}

/**
 * Meta's GET verification handshake (hub.mode / hub.verify_token / hub.challenge).
 * Returns the challenge to echo back, or null to respond 403.
 */
export function verifyWhatsAppChallenge(
  query: { mode?: string | null; token?: string | null; challenge?: string | null },
  expectedToken: string,
): string | null {
  if (query.mode !== "subscribe") return null;
  if (!nonEmpty(expectedToken) || !nonEmpty(query.token) || !nonEmpty(query.challenge)) return null;
  return safeEqual(query.token, expectedToken) ? query.challenge : null;
}

// ---------------------------------------------------------------------------
// Proof-of-verification token
// ---------------------------------------------------------------------------

declare const verifiedBrand: unique symbol;

/**
 * A value that can only be obtained from `requireVerified`. The service-role
 * Supabase client factory demands one, so privileged database access is
 * impossible to reach from a route that skipped signature checking.
 */
export interface VerifiedWebhookProof {
  readonly provider: WebhookProvider;
  readonly [verifiedBrand]: true;
}

export class WebhookAuthError extends Error {
  constructor(public readonly provider: WebhookProvider) {
    // Deliberately vague: never tell an attacker which check failed.
    super("Webhook authentication failed");
    this.name = "WebhookAuthError";
  }
}

export function requireVerified(provider: WebhookProvider, ok: boolean): VerifiedWebhookProof {
  if (!ok) throw new WebhookAuthError(provider);
  return { provider } as VerifiedWebhookProof;
}
